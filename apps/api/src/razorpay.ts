import { createCipheriv, randomBytes, scryptSync } from 'node:crypto';

import { type Checkout, code, type Command, planTiming } from '@mba/contracts';
import type { createDatabase } from '@mba/db';
import type { RawBodyRequest } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { FastifyRequest } from 'fastify';
import { v7 } from 'uuid';
import { z } from 'zod';

import { AccountProblem } from './errors';
import { accessUntil, verifyEvent } from './plans';
import {
  audit,
  available,
  conflict,
  type Context,
  planRows,
  platformId,
  quote,
} from './shop';
const providerId = z.string().regex(/^[a-zA-Z0-9_]{1,128}$/);
const reply = z.object({
  id: providerId,
  short_url: z.url({ protocol: /^https$/ }).optional(),
  status: z.string().optional(),
  plan_id: providerId.optional(),
});
type Reply = z.infer<typeof reply> & { plan?: string };
export interface Remote {
  send: () => Promise<Reply>;
  complete: (c: Context, r: Reply) => Promise<{ ok: true; url?: string }>;
}
function unavailable(): never {
  throw new AccountProblem(503, 'RAZORPAY_UNAVAILABLE');
}
// https://github.com/razorpay/razorpay-node/tree/master/documents
// https://razorpay.com/docs/api/payments/subscriptions/
// https://razorpay.com/docs/api/payments/payment-links/
/** Razorpay's REST API with Newvora's keys; refuses when the keys are not set. */
export function razorpayClient() {
  const config = z
    .object({
      RAZORPAY_KEY_ID: z.string().min(1),
      RAZORPAY_KEY_SECRET: z.string().min(1),
      RAZORPAY_WEBHOOK_SECRET: z.string().min(1),
      RAZORPAY_TOTAL_COUNT: z.coerce.number().int().positive(),
    })
    .safeParse(process.env);
  if (!config.success) unavailable();
  const env = config.data;
  async function call(path: string, body: object, method = 'POST') {
    try {
      const token = Buffer.from(
        env.RAZORPAY_KEY_ID + ':' + env.RAZORPAY_KEY_SECRET,
      ).toString('base64');
      const response = await fetch('https://api.razorpay.com/v1/' + path, {
        method,
        headers: {
          authorization: 'Basic ' + token,
          'content-type': 'application/json',
        },
        body: JSON.stringify(body),
        redirect: 'error',
        signal: AbortSignal.timeout(4000),
      });
      if (!response.ok) unavailable();
      return reply.parse(await response.json());
    } catch {
      unavailable();
    }
  }
  return { call, env };
}
export async function prepare(
  c: Context,
  x: Checkout | Extract<Command, { action: 'pause' | 'change' }>,
): Promise<Remote> {
  const { call, env } = razorpayClient();
  async function monthly(name: string, amount: number) {
    return (
      await call('plans', {
        period: 'monthly',
        interval: 1,
        item: { name: 'Newvora ' + name, amount, currency: 'INR' },
      })
    ).id;
  }
  if ('action' in x) {
    const row = (
      await c.tx.execute(
        sql`select provider_id,code,period_end,access_end from subscription where id=${x.id} and shop_id=${x.shop} and version=${x.version} and method='razorpay' and status in ('activated','charged','active') and period_end>now() and next_code is null for update`,
      )
    ).rows[0];
    if (!row) conflict();
    const old = code.parse(row.code),
      provider = providerId.parse(row.provider_id);
    const price =
      x.action === 'change' ? await quote(c, x.code, x.priceVersion) : null;
    // Replacing a module (e.g. stock with ERP-only) removes access. Keep
    // the old grant until the renewal is validated, even if the new fee is higher.
    const timing = price ? planTiming(old, price.code) : undefined;
    if (price && !timing) conflict();
    const immediate = timing === 'now';
    await c.tx.execute(
      sql`update subscription set version=version+1,updated_by=${c.user},updated_at=now(),status='changing' where id=${x.id}`,
    );
    await audit(c, 'console.' + x.action, x.id, {
      before: old,
      after: price?.code ?? 'paused',
    });
    return {
      async send() {
        const path = 'subscriptions/' + provider;
        if (!price) return call(path + '/pause', { pause_at: 'now' });
        const plan = await monthly(price.code, price.amount);
        return {
          ...(await call(
            path,
            {
              plan_id: plan,
              schedule_change_at: immediate ? 'now' : 'cycle_end',
            },
            'PATCH',
          )),
          plan,
        };
      },
      async complete(ctx, r) {
        if (r.id !== provider) conflict();
        if (!price) {
          if (r.status !== 'paused') conflict();
          const end = z.coerce.date().parse(row.period_end);
          if (
            !(
              await ctx.tx.execute(
                sql`update subscription set status='paused',access_end=period_end,updated_at=now(),version=version+1 where id=${x.id} and status='changing'`,
              )
            ).rowCount
          )
            conflict();
          await planRows(ctx, x.shop, x.id, old, end);
        } else {
          if (immediate && (r.plan_id !== r.plan || r.status !== 'active'))
            conflict();
          if (
            !(
              await ctx.tx.execute(
                immediate
                  ? sql`update subscription set status='active',code=${price.code},provider_plan_id=${r.plan},amount=${price.amount},updated_at=now(),version=version+1 where id=${x.id} and status='changing'`
                  : sql`update subscription set status='active',next_code=${price.code},next_provider_id=${r.plan},next_amount=${price.amount},updated_at=now(),version=version+1 where id=${x.id} and status='changing'`,
              )
            ).rowCount
          )
            conflict();
        }
        if (immediate && price)
          await planRows(
            ctx,
            x.shop,
            x.id,
            price.code,
            z.coerce.date().parse(row.access_end),
          );
        await audit(ctx, 'subscription.changed', x.id, { immediate });
        return { ok: true };
      },
    };
  }
  await available(c, x.shop, x.code);
  const p = await quote(c, x.code, x.version);
  const id = v7();
  await c.tx.execute(
    sql`insert into subscription(id,org_id,shop_id,code,amount,created_by)values(${id},${c.platform},${x.shop},${x.code},${p.amount},${c.user})`,
  );
  await audit(c, 'checkout.start', id, { shop: x.shop, price: p });
  return {
    async send() {
      if (x.code === 'build')
        return call('payment_links', {
          amount: p.amount,
          currency: 'INR',
          reference_id: id,
          accept_partial: false,
          description: 'Newvora website build',
        });
      const plan = await monthly(x.code, p.amount);
      return {
        ...(await call('subscriptions', {
          plan_id: plan,
          total_count: env.RAZORPAY_TOTAL_COUNT,
          quantity: 1,
          customer_notify: 0,
          notes: { reference: id },
        })),
        plan,
      };
    },
    async complete(ctx, r) {
      if (!r.short_url) unavailable();
      await ctx.tx.execute(
        sql`update subscription set provider_id=${r.id},provider_plan_id=${r.plan ?? null},status='created',updated_at=now(),version=version+1 where id=${id}`,
      );
      await audit(ctx, 'checkout.created', id, { code: x.code });
      return { ok: true, url: r.short_url };
    },
  };
}
const payment = z.object({
  currency: z.literal('INR'),
  amount: z.int().positive(),
  invoice_id: z.string().nullish(),
});
const eventSchema = z.object({
  event: z.enum([
    'subscription.activated',
    'subscription.charged',
    'subscription.pending',
    'subscription.halted',
    'subscription.cancelled',
    'subscription.completed',
    'subscription.paused',
    'subscription.resumed',
    'payment_link.paid',
  ]),
  created_at: z.int().positive(),
  payload: z.object({
    subscription: z
      .object({
        entity: z.object({
          id: providerId,
          plan_id: providerId,
          current_end: z.int().positive().nullish(),
        }),
      })
      .optional(),
    payment: z.object({ entity: payment }).optional(),
    payment_link: z
      .object({
        entity: payment.extend({
          status: z.literal('paid'),
          id: providerId,
          amount_paid: z.int(),
        }),
      })
      .optional(),
  }),
});
/** A paid link for a one-time setup order: recorded once, only for the full amount. */
async function setupPaid(
  c: Context,
  provider: string,
  eventId: string,
  raw: Buffer,
  secret: string,
  link: { amount: number; amount_paid: number } | undefined,
) {
  const order = (
    await c.tx.execute(
      sql`select id,shop_id,amount,status from setup_order where provider_id=${provider} for update`,
    )
  ).rows[0];
  if (!order) conflict();
  const id = z.uuid().parse(order.id);
  const inserted = await c.tx.execute(
    sql`insert into razorpay_event(id,org_id,event_id,kind,raw,setup_order_id)values(${v7()},${c.platform},${eventId},'payment_link.paid',${encrypted(raw, secret)},${id})on conflict do nothing`,
  );
  if (!inserted.rowCount || order.status === 'paid') return { ok: true };
  if (
    link?.amount_paid !== Number(order.amount) ||
    link.amount !== link.amount_paid
  )
    conflict();
  await c.tx.execute(
    sql`update setup_order set status='paid',updated_at=now(),version=version+1 where id=${id}`,
  );
  await audit(
    c,
    'setup.paid',
    id,
    { shop: String(order.shop_id), amount: Number(order.amount) },
    c.platform,
    true,
  );
  return { ok: true };
}
function encrypted(raw: Buffer, secret: string) {
  const iv = randomBytes(12),
    salt = randomBytes(16);
  const cipher = createCipheriv(
    'aes-256-gcm',
    scryptSync(secret, salt, 32),
    iv,
  );
  return Buffer.concat([
    salt,
    iv,
    cipher.update(raw),
    cipher.final(),
    cipher.getAuthTag(),
  ]);
}
// https://razorpay.com/docs/webhooks/validate-test/ and https://razorpay.com/docs/webhooks/subscriptions/
export async function receive(
  db: ReturnType<typeof createDatabase>,
  req: RawBodyRequest<FastifyRequest>,
) {
  const secret = process.env.RAZORPAY_WEBHOOK_SECRET,
    raw = req.rawBody,
    signature = req.headers['x-razorpay-signature'];
  if (!secret) unavailable();
  if (
    !raw ||
    typeof signature !== 'string' ||
    !verifyEvent(raw, signature, secret)
  )
    throw new AccountProblem(401, 'BAD_SIGNATURE');
  const parsed = eventSchema.safeParse(req.body),
    key = providerId.safeParse(req.headers['x-razorpay-event-id']);
  if (!parsed.success || !key.success)
    throw new AccountProblem(400, 'INVALID_EVENT');
  const { event, created_at: at, payload } = parsed.data;
  const build = event === 'payment_link.paid',
    sub = payload.subscription?.entity,
    link = payload.payment_link?.entity;
  const provider = build ? link?.id : sub?.id;
  if (!provider || at > Date.now() / 1000 + 300) conflict();
  const platform = platformId();
  return db.withTenant({ orgId: platform, userId: platform }, async (tx) => {
    const c = { platform, tx, user: platform, request: req.id };
    const row = (
      await tx.execute(
        sql`select * from subscription where provider_id=${provider} for update`,
      )
    ).rows[0];
    if (!row && build)
      return setupPaid(c, provider, key.data, raw, secret, link);
    if (!row) conflict();
    const id = z.uuid().parse(row.id),
      shop = z.uuid().parse(row.shop_id);
    const inserted = await tx.execute(
      sql`insert into razorpay_event(id,org_id,event_id,kind,raw,subscription_id)values(${v7()},${platform},${key.data},${event},${encrypted(raw, secret)},${id})on conflict do nothing`,
    );
    if (!inserted.rowCount) return { ok: true };
    const received = event.split('.')[1] ?? conflict();
    // A resumed subscription is an ordinary active one again.
    const status = received === 'resumed' ? 'active' : received;
    await audit(
      c,
      'razorpay.' + event,
      id,
      { before: row.status, received },
      platform,
      true,
    );
    if (build) {
      if (
        row.code !== 'build' ||
        link?.amount_paid !== Number(row.amount) ||
        link.amount !== link.amount_paid
      )
        conflict();
      await tx.execute(
        sql`update subscription set status='paid',updated_at=now(),version=version+1 where id=${id}`,
      );
      return { ok: true };
    }
    if (!sub || row.code === 'build') conflict();
    if (
      at < Number(row.event_at) ||
      ['cancelled', 'completed'].includes(String(row.status))
    )
      return { ok: true };
    if (
      at === Number(row.event_at) &&
      row.status === 'charged' &&
      status === 'activated'
    )
      return { ok: true };
    const changing = sub.plan_id === row.next_provider_id;
    if (!changing && sub.plan_id !== row.provider_plan_id) conflict();
    const tier = code.parse(changing ? row.next_code : row.code);
    const amount = Number(changing ? row.next_amount : row.amount);
    const charge = payload.payment?.entity;
    const proratedUpgrade = !changing && row.status === 'active';
    if (
      status === 'charged' &&
      !(
        charge &&
        (charge.amount === amount ||
          (proratedUpgrade && charge.amount > 0 && charge.amount <= amount))
      )
    )
      conflict();
    const prior = row.period_end
      ? z.coerce.date().parse(row.period_end).getTime() / 1000
      : 0;
    const period = ['activated', 'charged'].includes(status)
      ? (sub.current_end ?? conflict())
      : prior;
    if (period < prior) conflict();
    const access = row.access_end
      ? z.coerce.date().parse(row.access_end).getTime() / 1000
      : 0;
    const until =
      status === 'pending' || (status === 'halted' && row.status === 'halted')
        ? access
        : accessUntil(status, period, at);
    const end = new Date(until * 1000);
    await tx.execute(
      sql`update subscription set status=${status},event_at=${at},period_end=case when ${period > 0} then to_timestamp(${period}) else period_end end,access_end=${end},invoice_id=coalesce(${charge?.invoice_id ?? null},invoice_id),updated_at=now(),version=version+1 where id=${id}`,
    );
    if (changing)
      await tx.execute(
        sql`update subscription set code=next_code,provider_plan_id=next_provider_id,amount=next_amount,next_code=null,next_provider_id=null,next_amount=null where id=${id}`,
      );
    await planRows(c, shop, id, tier, end, true);
    return { ok: true };
  });
}
