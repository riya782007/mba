import { describe, expect, it } from 'vitest';

import {
  labAvailable,
  labBuyer,
  labOrder,
  labQuote,
  simulateProvider as run,
  startLab,
} from '../src/integration-lab';

const order = {
  type: 'order',
  shop: labOrder.shop,
  id: labOrder.id,
  sku: labOrder.sku,
  quantity: 24,
  destination: '29',
} as const;
const invoice = { type: 'invoice', buyerGstin: labBuyer('29') } as const;
const waybill = { type: 'waybill', generatedOn: labOrder.date } as const;
const card = { type: 'terminal', mode: 'card', outcome: 'approved' } as const;
const reserved = run(startLab(), order).state;
const billed = run(reserved, invoice).state;
const paid = run(billed, card).state;

describe('synthetic shop', () => {
  it('rejects unknown mappings and unavailable stock without reserving anything', () => {
    const fresh = startLab();
    for (const changed of [
      { shop: 'OTHER' },
      { sku: 'OTHER' },
      { id: 'OTHER' },
    ])
      expect(run(fresh, { ...order, ...changed })).toEqual({
        state: fresh,
        code: 'unmapped',
      });
    for (const quantity of [0, -1, 0.1, 37, NaN])
      expect(run(fresh, { ...order, quantity }).code).toBe('stock');
    expect(labAvailable(fresh)).toBe(36);
    expect(run(fresh, invoice).code).toBe('inactive');
  });
  it('reserves once and never resurrects a cancelled order', () => {
    expect(labAvailable(reserved)).toBe(12);
    expect(run(reserved, order)).toEqual({
      code: 'duplicate',
      state: reserved,
    });
    expect(run(reserved, { ...order, quantity: 1 }).code).toBe('conflict');
    const released = run(reserved, { type: 'cancel' }).state;
    expect(labAvailable(released)).toBe(36);
    expect(run(released, order).state).toBe(released);
    expect(run(released, { type: 'cancel' }).code).toBe('inactive');
    expect(run(billed, { type: 'cancel' }).code).toBe('locked');
  });
  it('checks buyer checksum and state, freezes invoice, guards transport date', () => {
    expect(labQuote(order)).toMatchObject({
      gross: 5418000,
      tax: { igst: 258000, cgst: 0, sgst: 0 },
      needsWaybill: true,
    });
    for (const buyerGstin of ['invalid', labBuyer('27')])
      expect(run(reserved, { ...invoice, buyerGstin }).code).toBe('buyer');
    expect(run(reserved, waybill).code).toBe('invoiceFirst');
    expect(billed.irn).toMatch(/^TEST-IRN-/);
    expect(run(billed, invoice).state).toBe(billed);
    expect(run(billed, { ...waybill, generatedOn: '2027-06-21' }).code).toBe(
      'age',
    );
    const issued = run(billed, waybill).state;
    expect(issued.waybill?.until).toBe('2026-12-26');
    expect(run(issued, waybill).state).toBe(issued);
  });
  it('splits local GST and skips transport below the sample threshold', () => {
    const local = { ...order, destination: '27', quantity: 22 } as const;
    expect(labQuote(local)).toMatchObject({
      tax: { cgst: 118250, sgst: 118250, igst: 0 },
      needsWaybill: false,
    });
    const state = run(run(startLab(), local).state, {
      ...invoice,
      buyerGstin: labBuyer('27'),
    }).state;
    expect(run(state, waybill).code).toBe('below');
  });
  it('settles once in paise with fee and tax on fee', () => {
    expect(run(reserved, card).code).toBe('invoiceFirst');
    expect(paid.paid?.totals).toMatchObject({
      gross: 5418000,
      fee: 94815,
      feeGst: 17067,
      net: 5306118,
    });
    expect(run(paid, card).state).toBe(paid);
  });
  it('locks out repeat charges while unknown and ignores mismatched and stale replies', () => {
    const declined = run(billed, { ...card, outcome: 'declined' }).state;
    const unknown = run(declined, {
      ...card,
      mode: 'upi',
      outcome: 'timeout',
    }).state;
    expect(run(unknown, card).code).toBe('check');
    const status = {
      type: 'status',
      amount: 5418000,
      reference: 'TEST-PAY-2',
      approved: true,
    } as const;
    expect(run(unknown, { ...status, reference: 'TEST-PAY-1' }).code).toBe(
      'mismatch',
    );
    expect(run(unknown, { ...status, amount: 5418001 }).code).toBe('mismatch');
    const cleared = run(unknown, { ...status, approved: false }).state;
    expect(cleared.pending).toBeUndefined();
    expect(run(cleared, status).code).toBe('mismatch');
    const approved = run(unknown, status).state;
    expect(approved.paid?.totals.net).toBe(5418000);
    expect(run(approved, status).code).toBe('duplicate');
  });
  it('checks consent at queue and delivery and suppresses old messages after re-consent', () => {
    const queue = { type: 'queue' } as const;
    const dispatch = { type: 'dispatch' } as const;
    const consent = { type: 'consent', granted: true } as const;
    expect(run(billed, queue).code).toBe('payFirst');
    expect(run(paid, queue).code).toBe('blocked');
    const yes = run(paid, consent).state;
    expect(run(yes, dispatch).code).toBe('noQueue');
    const queued = run(yes, queue).state;
    expect(run(queued, queue).code).toBe('duplicate');
    const revoked = run(queued, { ...consent, granted: false }).state;
    expect(revoked.message).toBe('suppressed');
    expect(run(revoked, dispatch).code).toBe('blocked');
    expect(run(run(revoked, consent).state, dispatch).code).toBe('blocked');
    const sent = run(queued, dispatch).state;
    expect(sent.message).toBe('delivered');
    expect(run(sent, queue).code).toBe('duplicate');
    expect(run(sent, { ...consent, granted: false }).code).toBe('withdrawn');
  });
});
