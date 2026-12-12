import { createHmac, randomBytes } from 'node:crypto';

import { describe, expect, it } from 'vitest';

import {
  accessUntil,
  assertFeature,
  features,
  gross,
  verifyEvent,
} from '../src/plans';
describe('shop access', () => {
  it.each([
    ['none', '000'],
    ['labels', '100'],
    ['labels_billing', '110'],
    ['combo', '111'],
    ['website', '000'],
  ] as const)('%s endpoint and action matrix', (code, bits) => {
    const rows =
      code === 'none'
        ? []
        : features[code].map((feature) => ({
            feature,
            starts: 100,
            ends: 200,
          }));
    for (const [i, f] of features.combo.entries()) {
      const check = () => assertFeature(rows, f, 150);
      if (bits[i] === '1') expect(check).not.toThrow();
      else
        expect(check).toThrow(
          expect.objectContaining({
            status: 402,
            problemCode: 'feature_locked',
            details: { plan: ['labels', 'labels_billing', 'combo'][i] },
          }),
        );
      expect(() => assertFeature(rows, f, 200)).toThrow();
      expect(() => assertFeature(rows, f, 99)).toThrow();
    }
  });
  it('keeps overlapping grants independent', () =>
    expect(() =>
      assertFeature(
        [
          { feature: 'billing', starts: 0, ends: 1 },
          { feature: 'billing', starts: 0, ends: 3 },
        ],
        'billing',
        2,
      ),
    ).not.toThrow());
  it.each([
    [200000, 236000],
    [500000, 590000],
    [800000, 944000],
    [1500000, 1770000],
  ])('adds GST to %i paise', (net, total) => expect(gross(net)).toBe(total));
  it('uses paid periods and fixed grace deadlines', () => {
    const day = 86400;
    expect(accessUntil('charged', day, 0)).toBe(4 * day);
    expect(accessUntil('halted', day, day)).toBe(8 * day);
    for (const status of ['completed', 'cancelled', 'paused'])
      expect(accessUntil(status, day, 0)).toBe(day);
  });
  it('checks exact bytes before parsing', () => {
    const secret = randomBytes(32).toString('hex'),
      body = Buffer.from('{"event":"subscription.charged"}');
    const sig = createHmac('sha256', secret).update(body).digest('hex');
    expect(verifyEvent(body, sig, secret)).toBe(true);
    expect(
      verifyEvent(Buffer.concat([body, Buffer.from(' ')]), sig, secret),
    ).toBe(false);
    expect(verifyEvent(body, 'bad', secret)).toBe(false);
  });
});
