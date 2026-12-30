import { listPrices } from '@mba/contracts';
import { expect, it } from 'vitest';

import { bestPlan, valueOfTime } from '../lib/plan-fit';

it('quotes the least expensive eligible bundle, without treating ERP as shop POS', () => {
  expect(bestPlan([], listPrices)).toBeUndefined();
  expect(bestPlan(['ai_labels'], listPrices)?.base).toBe('labels');
  expect(bestPlan(['billing'], listPrices)?.base).toBe('labels_billing');
  expect(bestPlan(['catalogue_stock', 'billing'], listPrices)?.base).toBe(
    'combo',
  );
  expect(bestPlan(['erp'], listPrices)?.base).toBe('erp');
  expect(bestPlan(['erp', 'ai_labels'], listPrices)?.base).toBe('erp_suite');
  expect(bestPlan(['billing', 'erp', 'website_retail'], listPrices)).toEqual({
    base: 'erp_suite',
    site: true,
    monthly: 1500000,
  });
  expect(bestPlan(['website_retail'], listPrices)).toEqual({
    base: undefined,
    site: true,
    monthly: 300000,
  });
  expect(
    bestPlan(['billing', 'website_retail'], { combo: 1000 }),
  ).toBeUndefined();
  expect(bestPlan(['erp'], { erp: NaN })).toBeUndefined();
  expect(bestPlan(['billing'], { labels_billing: 500, combo: 450 })?.base).toBe(
    'combo',
  );
});

it('calculates break-even from measured minutes and workdays, including negative outcomes', () => {
  expect(valueOfTime(300000, 30, 26, 300)).toEqual({
    monthlyMinutes: 780,
    value: 390000,
    net: 90000,
    minutesToCover: 24,
  });
  expect(valueOfTime(300000, 0, 26, 300)?.net).toBe(-300000);
  expect(valueOfTime(300000, 30, 32, 300)).toBeUndefined();
  expect(valueOfTime(300000, 30, 26, 0)).toBeUndefined();
  expect(valueOfTime(300000, NaN, 26, 300)).toBeUndefined();
});
