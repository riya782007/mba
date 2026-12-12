import { createHmac, timingSafeEqual } from 'node:crypto';

import type { Feature } from '@mba/contracts';
import { add, percentOf } from '@mba/money';

import { AccountProblem } from './errors';
export const features = {
  labels: ['ai_labels'],
  labels_billing: ['ai_labels', 'billing'],
  combo: ['ai_labels', 'billing', 'catalogue_stock'],
  website: ['website_retail', 'website_trade'],
  build: [],
} as const;
export function gross(net: number) {
  const base = { amountMinor: BigInt(net), currency: 'INR' as const };
  return Number(add(base, percentOf(base, 18n)).amountMinor);
}
export function assertFeature(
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
