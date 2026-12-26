import { createHmac, timingSafeEqual } from 'node:crypto';

import type { Feature } from '@mba/contracts';
import type { ScopedTransaction } from '@mba/db';
import { add, percentOf } from '@mba/money';
import { sql } from 'drizzle-orm';

import { AccountProblem } from './errors';
export const features = {
  labels: ['ai_labels'],
  labels_billing: ['ai_labels', 'billing'],
  combo: ['ai_labels', 'billing', 'catalogue_stock'],
  website: ['website_retail', 'website_trade'],
  build: [],
  erp: ['erp'],
  erp_suite: ['ai_labels', 'billing', 'catalogue_stock', 'erp'],
} as const;
const GSTIN = /^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;
/** Newvora adds GST only once it is registered and its GSTIN is set. */
export function gstRegistered(raw = process.env.NEWVORA_GSTIN) {
  return GSTIN.test((raw ?? '').trim().toUpperCase());
}
export function gross(net: number, registered = gstRegistered()) {
  if (!registered) return net;
  const base = { amountMinor: BigInt(net), currency: 'INR' as const };
  return Number(add(base, percentOf(base, 18n)).amountMinor);
}
export function checkWindow(
  rows: readonly { feature: Feature; starts: number; ends: number }[],
  feature: Feature,
  now = Date.now(),
) {
  if (
    !rows.some((r) => r.feature === feature && r.starts <= now && now < r.ends)
  ) {
    const plan = Object.entries(features).find(([, list]) =>
      list.some((f) => f === feature),
    )?.[0];
    throw new AccountProblem(402, 'feature_locked', { plan });
  }
}
export function accessUntil(status: string, period: number, event: number) {
  if (status === 'halted') return event + 7 * 86400;
  return status === 'charged' ? period + 3 * 86400 : period;
}
// https://razorpay.com/docs/webhooks/validate-test/
export function verifyEvent(raw: Buffer, signature: string, secret: string) {
  return (
    !!secret &&
    /^[a-f0-9]{64}$/i.test(signature) &&
    timingSafeEqual(
      createHmac('sha256', secret).update(raw).digest(),
      Buffer.from(signature, 'hex'),
    )
  );
}

// Run in the same tenant transaction as the protected operation, after its role check.
export async function assertFeature(tx: ScopedTransaction, feature: Feature) {
  const shop = await tx.execute<{ suspended: boolean }>(
    sql`select suspended_at is not null suspended from organization where id=nullif(current_setting('app.org_id',true),'')::uuid`,
  );
  if (shop.rows[0]?.suspended === true)
    throw new AccountProblem(403, 'SHOP_SUSPENDED');
  const enabled = await tx.execute(
    sql`select 1 from shop_entitlement where feature=${feature} and starts_at<=now() and ends_at>now() and revoked_at is null limit 1`,
  );
  if (!enabled.rowCount) checkWindow([], feature);
}
