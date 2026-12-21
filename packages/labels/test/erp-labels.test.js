import { expect, it } from 'vitest';
import { erpLabelJobs } from '../src/erp-labels';
import { labelPayloadText } from '../src/label-artwork';
import { DEFAULT_CFG, validateLabelPrint } from '../src/layout';
import { parseLabel } from '@mba/scan';

const item = (over = {}) => ({
  id: 'i1',
  sku: 'TEE101-M-BLACK',
  barcode: null,
  style: 'Crew Neck Tee',
  styleCode: 'TEE101',
  size: 'M',
  colour: 'Black',
  uom: 'PCS',
  rsp: 89900,
  mrp: 99900,
  copies: 3,
  ...over,
});

it('labels each ERP item with its barcode, or its SKU when it has none', () => {
  const jobs = erpLabelJobs([
    item(),
    item({ id: 'i2', barcode: '8901234500017', copies: 2 }),
    item({ id: 'i3', copies: 0 }),
  ]);
  expect(jobs).toHaveLength(2);
  expect(jobs[0]).toMatchObject({
    p: {
      id: 'i1',
      code: 'TEE101-M-BLACK',
      item: 'Crew Neck Tee',
      style: 'TEE101',
      color: 'Black',
      size: 'M',
      rate: 89900,
      mrp: 99900,
      pack: 1,
    },
    qtyOnLabel: 1,
    copies: 3,
    line: 1,
  });
  expect(jobs[1].p.code).toBe('8901234500017');
  expect(() => validateLabelPrint(DEFAULT_CFG, jobs)).not.toThrow();
});

it('prints a code the counters read back', () => {
  const [a, b] = erpLabelJobs([
    item(),
    item({ id: 'i2', barcode: '8901234500017' }),
  ]);
  for (const [job, code] of [
    [a, 'TEE101-M-BLACK'],
    [b, '8901234500017'],
  ])
    expect(
      parseLabel(labelPayloadText({ payloadMode: 'shop' }, job.p)).code,
    ).toBe(code);
});

it('refuses an empty or oversized batch', () => {
  expect(() => erpLabelJobs([item({ copies: 0 })])).toThrow(/at least one/);
  expect(() => erpLabelJobs([item({ copies: 5001 })])).toThrow(/copies/);
  expect(() =>
    erpLabelJobs([item({ copies: 3000 }), item({ id: 'i2', copies: 2001 })]),
  ).toThrow(/5,000/);
  expect(() => erpLabelJobs([item({ copies: 1.5 })])).toThrow(/copies/);
});
