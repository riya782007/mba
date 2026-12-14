import {
  type CheckoutRequest,
  merchant,
  type SiteSettings,
  type StorefrontCommand,
} from '@mba/contracts';
import type { createDatabase } from '@mba/db';
import { sql } from 'drizzle-orm';
import { v7 } from 'uuid';
import { z } from 'zod';

import { fail } from './billing-book';
import { verifyEvent } from './plans';
import { first, lock, type Tx } from './website-catalogue';
import { hash, seal, sign, unseal } from './website-core';
import { retailQuote } from './website-orders';
type Merchant = z.infer<typeof merchant>;
type Db = ReturnType<typeof createDatabase>;
const providerId = z.string().regex(/^[a-zA-Z0-9_]{5,100}$/);
const payment = z.object({
  id: providerId,
  order_id: providerId,
  amount: z.int().positive(),
  currency: z.literal('INR'),
  status: z.literal('captured'),
});
const refund = z.object({
  id: providerId,
  payment_id: providerId,
  amount: z.int().positive(),
  currency: z.literal('INR'),
  status: z.literal('processed'),
});
const event = z.discriminatedUnion('event', [
  z.object({
    event: z.literal('payment.captured'),
    payload: z.object({ payment: z.object({ entity: payment }) }),
  }),
  z.object({
    event: z.literal('refund.processed'),
    payload: z.object({ refund: z.object({ entity: refund }) }),
  }),
]);
// https://razorpay.com/docs/api/orders/create/
// https://razorpay.com/docs/api/payments/fetch-with-id/
async function provider(m: Merchant, path: string, body?: unknown) {
  try {
    const r = await fetch('https://api.razorpay.com/v1/' + path, {
      method: body ? 'POST' : 'GET',
      headers: {
        authorization:
          'Basic ' +
          Buffer.from(m.keyId + ':' + m.keySecret).toString('base64'),
        'content-type': 'application/json',
      },
      body: body ? JSON.stringify(body) : undefined,
      redirect: 'error',
      signal: AbortSignal.timeout(8000),
    });
    if (r.ok) return (await r.json()) as unknown;
  } catch {
    /* Never include upstream responses or credentials in errors. */
  }
  return fail('RAZORPAY_UNAVAILABLE', 503);
}
export async function credentials(tx: Tx, org: string, id?: string) {
  const row = await first<{ id: string; encrypted_credentials: Buffer }>(
    tx,
    sql`select id,encrypted_credentials from website_key where ${id ? sql`id=${id}` : sql`retired_at is null`}`,
  );
  if (!row) return fail('MERCHANT_UNAVAILABLE', 503);
  return {
    id: row.id,
    m: merchant.parse(
      JSON.parse(unseal(row.encrypted_credentials, org + row.id)),
    ),
  };
}
const tracking = (org: string, id: string) => sign('track:' + org + ':' + id);
export async function prepareCheckout(
  tx: Tx,
  org: string,
  s: SiteSettings,
  x: CheckoutRequest,
) {
  const digest = hash(JSON.stringify(x));
  const pending = await first<{
    id: string;
    request_hash: Buffer;
    provider_order: string | null;
    key_id: string;
    state: string;
    expired: boolean;
  }>(
    tx,
    sql`select id,request_hash,provider_order,key_id,state,expires_at<=now() expired from website_order where request_key=${x.key}`,
  );
  if (pending) {
    if (!pending.request_hash.equals(digest))
      return fail('IDEMPOTENCY_CONFLICT');
    if (
      !pending.provider_order ||
      pending.expired ||
      pending.state !== 'unpaid'
    )
      return fail('RECONCILIATION_REQUIRED', 409);
    const { m } = await credentials(tx, org, pending.key_id);
    return {
      order: pending.id,
      provider: pending.provider_order,
      amount: x.amount,
      keyId: m.keyId,
      token: tracking(org, pending.id),
    };
  }
  const snapshot = await retailQuote(tx, s, x);
  if (snapshot.totals.grand !== x.amount) return fail('PRICE_CHANGED', 409);
  const key = await credentials(tx, org);
  const id = v7(),
    token = tracking(org, id);
  await tx.execute(sql`insert into website_order(id,org_id,request_key,request_hash,tracking_hash,key_id,amount_paise,currency,snapshot,destination,expires_at,state)
 values(${id},${org},${x.key},${digest},${hash(token)},${key.id},${x.amount},'INR',${JSON.stringify(snapshot)}::jsonb,${seal(JSON.stringify(x.buyer), org + id)},now()+interval '30 minutes','creating')`);
  for (const line of x.lines) {
    const rate = snapshot.lines.find((l) => l.variant === line.variant)?.rate;
    await tx.execute(
      sql`insert into website_line(id,org_id,order_id,variant_id,pieces,unit_paise) values(${v7()},${org},${id},${line.variant},${line.pieces},${rate})`,
    );
  }
  // Reserve the intent before leaving the transaction. Never blindly resend a timed-out creation.
  return async (db: Db) => {
    const r = z
      .object({
        id: providerId,
        amount: z.literal(x.amount),
        currency: z.literal('INR'),
        status: z.literal('created'),
      })
      .safeParse(
        await provider(key.m, 'orders', {
          amount: x.amount,
          currency: 'INR',
          receipt: id,
        }),
      );
    if (!r.success) return fail('RAZORPAY_UNAVAILABLE', 503);
    await db.withTenant({ orgId: org, userId: org }, async (t) => {
      const result = await t.execute(
        sql`update website_order set provider_order=${r.data.id},state='unpaid' where id=${id} and state='creating'`,
      );
      if (!result.rowCount) return fail('RECONCILIATION_REQUIRED', 409);
    });
    return {
      order: id,
      provider: r.data.id,
      amount: x.amount,
      keyId: key.m.keyId,
      token,
    };
  };
}
type RecordRow = {
  id: string;
  amount: number;
  state: string;
  expired: boolean;
  key_id: string;
};
export function nextOrderState(input: {
  currentState: string;
  orderAmount: number;
  expired: boolean;
  kind: 'captured' | 'refunded';
  eventAmount: number;
  totalRefundedAfter: number;
}): { state: string; reconciliation: boolean } {
  const {
    currentState,
    orderAmount,
    expired,
    kind,
    eventAmount,
    totalRefundedAfter,
  } = input;
  if (kind === 'captured') {
    if (currentState === 'unpaid' && !expired && eventAmount === orderAmount) {
      return { state: 'paid', reconciliation: false };
    }
    if (currentState === 'unpaid' || currentState === 'creating') {
      return { state: 'review', reconciliation: true };
    }
    // Never overwrite paid, shortage, accepted, refund_due or refunded with review.
    return { state: currentState, reconciliation: true };
  }
  if (currentState === 'refund_due') {
    if (totalRefundedAfter === orderAmount) {
      return { state: 'refunded', reconciliation: false };
    }
    return { state: 'refund_due', reconciliation: true };
  }
  return { state: currentState, reconciliation: true };
}
async function record(
  tx: Tx,
  org: string,
  key: string,
  evt: z.infer<typeof event>,
) {
  await lock(tx, org);
  const capture =
    evt.event === 'payment.captured' ? evt.payload.payment.entity : null;
  const entity =
    capture ??
    (evt.event === 'refund.processed' ? evt.payload.refund.entity : null);
  if (!entity) return fail('INVALID_EVENT', 400);
  const ref = entity.id,
    kind = capture ? 'captured' : 'refunded',
    eventKey = kind + ':' + ref;
  const order = await first<RecordRow>(
    tx,
    sql`select id,state,key_id,amount_paise::float8 amount,expires_at<now() expired from website_order where key_id=${key} and ${'order_id' in entity ? sql`provider_order=${entity.order_id}` : sql`id=(select order_id from website_event where kind='captured' and provider_ref=${entity.payment_id})`} for update`,
  );
  if (!order) return fail('ORDER_NOT_FOUND', 409);
  const digest = hash(JSON.stringify(entity));
  const previous = await first<{ digest: Buffer }>(
    tx,
    sql`select digest from website_event where event_key=${eventKey}`,
  );
  if (previous) {
    if (!previous.digest.equals(digest)) return fail('EVENT_CONFLICT', 409);
    return { state: order.state };
  }
  await tx.execute(
    sql`insert into website_event(id,org_id,order_id,event_key,provider_ref,amount_paise,kind,digest) values(${v7()},${org},${order.id},${eventKey},${ref},${entity.amount},${kind},${digest})`,
  );
  const refundedRow = capture
    ? null
    : await first<{ total: number }>(
        tx,
        sql`select coalesce(sum(amount_paise),0)::float8 total from website_event where order_id=${order.id} and kind='refunded'`,
      );
  const next = nextOrderState({
    currentState: order.state,
    orderAmount: order.amount,
    expired: order.expired,
    kind,
    eventAmount: entity.amount,
    totalRefundedAfter: refundedRow?.total ?? 0,
  });
  if (next.state !== order.state) {
    await tx.execute(
      sql`update website_order set state=${next.state},updated_at=now(),version=version+1 where id=${order.id}`,
    );
  }
  return { state: next.state, reconciliation: next.reconciliation };
}
// https://razorpay.com/docs/payments/payment-gateway/web-integration/standard/integration-steps/
// https://razorpay.com/docs/webhooks/validate-test/
// https://razorpay.com/docs/webhooks/payloads/refunds/
export async function webhook(
  db: Db,
  org: string,
  key: string,
  raw: Buffer | undefined,
  signature: unknown,
) {
  return db.withTenant({ orgId: org, userId: org }, async (tx) => {
    const { m } = await credentials(tx, org, key);
    if (
      !raw ||
      typeof signature !== 'string' ||
      !verifyEvent(raw, signature, m.webhookSecret)
    )
      return fail('INVALID_SIGNATURE', 401);
    let rawJson: unknown;
    try {
      rawJson = JSON.parse(raw.toString());
    } catch {
      return fail('INVALID_EVENT', 400);
    }
    const parsed = event.safeParse(rawJson);
    if (!parsed.success) return fail('INVALID_EVENT', 400);
    await record(tx, org, key, parsed.data);
    return { ok: true };
  });
}
export async function track(
  tx: Tx,
  org: string,
  x: Extract<StorefrontCommand, { action: 'track' | 'confirm' }>,
) {
  const order = await first<RecordRow & { provider_order: string }>(
    tx,
    sql`select id,key_id,provider_order,state,amount_paise::float8 amount from website_order where id=${x.order} and tracking_hash=${hash(x.token)}`,
  );
  if (!order) return fail('NOT_FOUND', 404);
  if (x.action === 'track') return { state: order.state, amount: order.amount };
  if (!order.provider_order) return fail('INVALID_STATE', 409);
  const { m } = await credentials(tx, org, order.key_id);
  if (
    !verifyEvent(
      Buffer.from(order.provider_order + '|' + x.payment),
      x.signature,
      m.keySecret,
    )
  )
    return fail('INVALID_SIGNATURE', 401);
  return async (db: Db) => {
    const response = payment.safeParse(
      await provider(m, 'payments/' + x.payment),
    );
    if (
      !response.success ||
      response.data.id !== x.payment ||
      response.data.order_id !== order.provider_order
    )
      return fail('CAPTURE_PENDING', 409);
    return db.withTenant({ orgId: org, userId: org }, (t) =>
      record(t, org, order.key_id, {
        event: 'payment.captured',
        payload: { payment: { entity: response.data } },
      }),
    );
  };
}
