import type { RackStock } from '@mba/billing';
import { matchesQuery } from '@mba/pricing';
import { expect, it } from 'vitest';

import { itemMatches } from '../components/billing/suggestions';
import {
  checkRow,
  empty,
  fromRead,
  repeatedSerials,
  summary,
  supplierItems,
} from '../components/labels/model';
import { matchingRolls } from '../components/labels/sticker-reference';
import {
  compareOrder,
  invoiceRows,
  matchListing,
  payoutChecks,
  productionCheck,
} from '../lib/trade-review';

it('separates the printed merchandise control from money, pieces and labels', () => {
  const draft = fromRead(
    {
      bill: '0002',
      supplier: 'Test',
      date: '2026-12-01',
      total: 676200,
      printedQuantities: { piece: 37, packet: 3, box: null },
      lines: [
        {
          name: 'Bangle',
          unit: 'piece',
          article: '0705',
          quantity: 23,
          cost: 25200,
          amount: 579600,
        },
        {
          name: 'Ring',
          unit: 'piece',
          article: 'S-12',
          quantity: 12,
          cost: 5300,
          amount: 63600,
        },
        {
          name: 'Ring',
          unit: 'piece',
          article: 'S-14',
          quantity: 2,
          cost: 7500,
          amount: 15000,
        },
        {
          name: 'Clips',
          unit: 'packet',
          article: 'C-06',
          pack: 6,
          quantity: 3,
          cost: 6000,
          amount: 18000,
        },
      ],
    },
    undefined,
    'A1',
  );
  const result = summary(draft, 30);
  expect(result).toMatchObject({
    mismatch: false,
    stickers: 40,
    payable: 676200,
  });
  expect(result?.lines.reduce((sum, l) => sum + l.pieces, 0)).toBe(55);
  expect(result?.input).toBeDefined();
  expect(result?.input).not.toHaveProperty('printedQuantities');
  const second = draft.lines[1];
  if (!second) throw new Error('Missing test row');
  second.quantity = '४';
  second.cost = '१५९';
  expect(summary(draft, 30)).toMatchObject({
    mismatch: true,
    payable: 676200,
    differences: [{ unit: 'piece', printed: 37, actual: 29 }],
  });
  second.quantity = '१२';
  expect(checkRow(second, 30).hints).toEqual({ quantity: '4', cost: '53.00' });
});
it('limits matches to the supplier and colour and preserves real repetitions', () => {
  const known = {
    sku: 'R-01',
    name: 'Ring',
    supplier: 'Main',
    article: '0705',
    colour: 'blue',
    pack: 3,
    rack: 'A',
    pieces: 6,
  };
  const stock = [
    known,
    { ...known, rack: 'B' },
    { ...known, sku: 'R-02', supplier: 'Other' },
    { ...known, sku: 'R-03', colour: 'red' },
  ];
  const line = { ...empty, article: '0705', colour: 'Blue', sr: '०१' };
  expect(supplierItems(stock, ' MAIN ', line)).toEqual([known]);
  expect(supplierItems(stock, 'MAIN', { ...line, article: '705' })).toEqual([]);
  expect(supplierItems(stock, '', line)).toEqual([]);
  expect(repeatedSerials([line, { ...line, sr: '1' }, empty, empty])).toEqual([
    '1',
  ]);
});
it('allows only an exact measured roll size and column count', () => {
  const presets = matchingRolls('33', '15', '3');
  expect(presets.length).toBeGreaterThan(0);
  expect(presets.every((p) => p.cfg.mode === 'roll' && p.cfg.cols === 3)).toBe(
    true,
  );
  expect(matchingRolls('33.1', '15', '3')).toEqual([]);
  expect(matchingRolls('33', '15', '-1')).toEqual([]);
});
it('checks SKU, open quantity, ambiguity and unit price using exact paise', () => {
  const order = { sku: 'A-07', received: 2000, qty: 4000, rate: 1234 };
  const rows = invoiceRows('A-07\t२.०००\t१२.३४');
  expect(rows).toEqual([{ sku: 'A-07', qty: 2000, rate: 1234 }]);
  for (const bad of [
    'A,1,9.001',
    'A,1.0009,3',
    'A,1,5\na,2,5',
    'A,0,2',
    'A,1e3,4',
    'A,2,-1',
    'A,,4',
  ])
    expect(invoiceRows(bad)).toEqual([]);
  const check = (lines: (typeof order)[]) =>
    compareOrder(lines, rows)[0]?.issue;
  expect(check([order])).toBe('ok');
  expect(check([order, order])).toBe('ambiguous');
  expect(check([{ ...order, sku: 'A-7' }])).toBe('missing');
  expect(check([{ ...order, rate: 1235 }])).toBe('price');
  expect(check([{ ...order, received: 2001 }])).toBe('excess');
});
it('shares Hindi and Hinglish terms across the POS and website, keeping exact scans first', () => {
  const p = {
    name: 'Silver Ring',
    colour: 'Red',
    article: '01',
    sku: 'A1',
  } as RackStock;
  for (const query of [
    'चांदी अंगूठी',
    'laal anguthi dikhao',
    'silver अंगूठी',
    'ring red',
  ]) {
    expect(itemMatches([p], query)).toEqual([p]);
    expect(matchesQuery(p, query)).toBe(true);
  }
  expect(itemMatches([p], 'anguthi', false)).toEqual([]);
  const direct = { ...p, sku: 'anguthi' };
  expect(itemMatches([p, direct], 'anguthi')[0]).toBe(direct);
  expect(matchesQuery({ ...p, name: 'Earrings' }, 'अंगूठी')).toBe(false);
});
it('never silently maps two punctuation variants or ignores leading zeroes', () => {
  const variants = [{ sku: '07-A' }, { sku: '07.A' }];
  expect(matchListing('07-A', variants)).toEqual({
    exact: true,
    items: [variants[0]],
  });
  expect(matchListing('07 A', variants)).toEqual({
    exact: false,
    items: variants,
  });
  expect(matchListing('7A', variants).items).toHaveLength(0);
});
it('separates overdue UPI from pending credits and ignores cancelled payments', () => {
  const payment = {
    provider: 'Bank',
    reference: 'A',
    bankMatched: false,
    cancelledAt: null,
    net: 97,
    fee: 2,
    feeGst: 1,
    gross: 100,
  };
  const res = payoutChecks(
    ['short', 'over', 'waiting', 'not_settled', 'matched'].map((status, i) => ({
      mode: 'upi',
      status,
      date: '2026-12-02',
      difference: 100 * i,
    })),
    [
      payment,
      { ...payment, bankMatched: true },
      { ...payment, cancelledAt: '2026-12-31' },
      { ...payment, reference: 'B', net: 100 },
    ],
  );
  expect(res.exceptions.map((e) => e.status)).toEqual([
    'not_settled',
    'over',
    'short',
  ]);
  expect(res.checks.map((p) => p.issue)).toEqual(['bank', 'reference', 'net']);
});
it('estimates delay only with observed progress and excludes cancellations', () => {
  const job = {
    date: '2026-12-01',
    qty: 10000,
    cancelled: 1000,
    received: 3000,
  };
  expect(productionCheck(job, '2026-12-04', '2026-12-09')).toMatchObject({
    eta: 6,
    late: true,
    remaining: 6000,
  });
  expect(
    productionCheck({ ...job, received: 0 }, '2026-12-04', '2026-12-09')?.eta,
  ).toBeNull();
  expect(productionCheck(job, '2026-12-04', '')).toBeUndefined();
});

import { photoInvoice } from '../components/erp-invoice-photo';
it('uses only supplier-matched, reconciled piece quantities from a photo for PO suggestions', () => {
  const line = {
    name: 'Clips',
    article: 'C-06',
    sr: '०४',
    quantity: 3,
    pack: 6,
    cost: 6000,
    amount: 18000,
    unit: 'packet',
  };
  const bill = {
    bill: '001',
    supplier: 'Demo',
    lineCount: 1,
    total: 18500,
    tax: 500,
    lines: [line],
    printedQuantities: { packet: 3 },
  };
  expect(photoInvoice(bill, 'Demo')).toMatchObject({
    code: 'ok',
    text: 'C-06\t18\t10.00',
  });
  expect(photoInvoice(bill, 'Other').code).toBe('supplier');
  expect(photoInvoice({ ...bill, lineCount: 2 }, 'Demo').code).toBe('rows');
  expect(photoInvoice({ ...bill, total: 18000 }, 'Demo').code).toBe('amount');
  expect(
    photoInvoice({ ...bill, lines: [{ ...line, pack: null }] }, 'Demo').code,
  ).toBe('units');
  expect(
    photoInvoice({ ...bill, printedQuantities: { packet: 4 } }, 'Demo').code,
  ).toBe('units');
  expect(
    photoInvoice({ ...bill, lines: [{ ...line, pack: 7 }] }, 'Demo').code,
  ).toBe('amount');
});
