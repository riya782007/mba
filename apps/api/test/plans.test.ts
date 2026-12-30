import { createHmac, randomBytes } from 'node:crypto';

import { listPrices, planTiming } from '@mba/contracts';
import { describe, expect, it } from 'vitest';

import {
  accessUntil,
  checkWindow,
  features,
  gross,
  gstRegistered,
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
      const check = () => checkWindow(rows, f, 150);
      if (bits[i] === '1') expect(check).not.toThrow();
      else
        expect(check).toThrow(
          expect.objectContaining({
            status: 402,
            problemCode: 'feature_locked',
            details: { plan: ['labels', 'labels_billing', 'combo'][i] },
          }),
        );
      expect(() => checkWindow(rows, f, 200)).toThrow();
      expect(() => checkWindow(rows, f, 99)).toThrow();
    }
  });
  it('keeps overlapping grants independent', () =>
    expect(() =>
      checkWindow(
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
  ])('adds GST to %i paise once registered', (net, total) =>
    expect(gross(net, true)).toBe(total),
  );
  it('charges the plain price while Newvora is not GST registered', () => {
    expect(gross(500000, false)).toBe(500000);
    expect(gstRegistered('')).toBe(false);
    expect(gstRegistered('not-a-gstin')).toBe(false);
    expect(gstRegistered('07AABCU9603R1ZX')).toBe(true);
  });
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

it.each([
  ['labels', '100000'],
  ['labels_billing', '110000'],
  ['combo', '111000'],
  ['website', '000110'],
  ['build', '000000'],
  ['erp', '000001'],
  ['erp_suite', '111001'],
] as const)('checks the full feature set and expiry for %s', (code, bits) => {
  const rows = features[code].map((feature) => ({
    feature,
    starts: 10,
    ends: 20,
  }));
  const all = [
    'ai_labels',
    'billing',
    'catalogue_stock',
    'website_retail',
    'website_trade',
    'erp',
  ] as const;
  for (const [i, f] of all.entries()) {
    const check = (at: number) => () => checkWindow(rows, f, at);
    if (bits[i] === '1') expect(check(10)).not.toThrow();
    else expect(check(10)).toThrow();
    expect(check(20)).toThrow();
  }
});

describe('Published subscriptions', () => {
  it('covers each recurring base plan and keeps the store add-on independent', () => {
    expect(listPrices.labels).toBe(300000);
    expect(listPrices.erp_suite + listPrices.website).toBe(1500000);
    expect(features.erp_suite).toEqual([...features.combo, 'erp']);
    expect(features.website).toEqual(['website_retail', 'website_trade']);
    expect(features.build).toEqual([]);
  });
  it('never loses a paid feature before renewal', () => {
    expect(planTiming('combo', 'erp')).toBe('cycle_end');
    expect(planTiming('erp', 'combo')).toBe('cycle_end');
    expect(planTiming('erp_suite', 'combo')).toBe('cycle_end');
    expect(planTiming('erp', 'erp_suite')).toBe('now');
    expect(planTiming('labels', 'erp_suite')).toBe('now');
    expect(planTiming('erp_suite', 'website')).toBeUndefined();
    expect(planTiming('website', 'combo')).toBeUndefined();
    expect(planTiming('labels', 'labels')).toBeUndefined();
  });
});
