import { allocate, parse } from '@mba/money';
import { parseLabel } from '@mba/scan';

import { type BillTax, ratio } from './orderBill';
export * from './orderPayment';
export type Priced = {
  pieces: number;
  rate: number;
  bps: number;
  hsn: string;
  discount?: number;
  off?: number;
};
export type Charges = {
  tax: BillTax;
  interstate?: boolean;
  trade?: boolean;
  packing?: number;
  courier?: number;
  adjustment?: number;
  tcs?: number;
  discount?: number;
  fixed?: number;
};
function bounded(n: number, min = 0, max = 99999999999) {
  if (!Number.isSafeInteger(n) || n < min || n > max)
    throw new RangeError('INVALID_TOTAL');
  return n;
}
function distribute(n: number, weights: number[]) {
  return allocate(
    { currency: 'INR', amountMinor: BigInt(n) },
    weights.map(BigInt),
  ).map((m) => Number(m.amountMinor));
}
export function quote(items: Priced[], x: Charges) {
  const units = items.map((l) => {
    bounded(l.bps, 0, 10000);
    const d = bounded(l.discount ?? x.discount ?? 0, 0, 10000);
    return (
      bounded(
        l.off ? l.rate - bounded(l.off) : ratio(l.rate, 10000 - d, 10000),
      ) * bounded(l.pieces, 1, 10000000)
    );
  });
  const sum = (a: number[]) => bounded(a.reduce((s, v) => s + bounded(v), 0));
  const subtotal = bounded(sum(units), 1);
  const fixed = bounded(x.fixed ?? 0, 0, subtotal - 1);
  const discounts = distribute(fixed, units);
  const net = units.map((n, i) => n - (discounts[i] ?? 0));
  const goods = sum(net);
  const extras =
    bounded(x.packing ?? 0) +
    bounded(x.courier ?? 0) +
    bounded(x.adjustment ?? 0, -goods);
  const negAdj = Math.min(0, bounded(x.adjustment ?? 0, -goods));
  const fees = distribute(extras, net);
  const negAdjustments =
    negAdj < 0 ? distribute(negAdj, net) : net.map(() => 0);
  let base = 0,
    cgst = 0,
    sgst = 0,
    igst = 0;
  const lines = items.map((l, i) => {
    const fee = fees[i] ?? 0,
      negShare = negAdjustments[i] ?? 0,
      amount = net[i] ?? 0;
    const refundableBase = Math.max(0, amount + negShare);
    const bps = x.tax === 'none' ? 0 : l.bps;
    const inclusive = x.tax === 'inclusive';
    const taxOf = (n: number) =>
      inclusive ? n - ratio(n, 10000, 10000 + bps) : ratio(n, bps, 10000);
    // Dealer freight is quoted inclusive, even when the goods are exclusive.
    const dealer = x.trade && x.tax === 'exclusive';
    const freight = dealer ? ratio(fee, 10000, 10000 + bps) : fee;
    const total = bounded(amount + freight);
    const tax = taxOf(total),
      gross = total + (inclusive ? 0 : tax);
    const taxable = gross - tax;
    const central = x.interstate ? 0 : Math.floor(tax / 2);
    const state = x.interstate ? 0 : tax - central;
    base += taxable;
    cgst += central;
    sgst += state;
    igst += tax - central - state;
    return {
      net: amount,
      fee: freight,
      base: taxable,
      cgst: central,
      sgst: state,
      igst: tax - central - state,
      gross,
      refundable: refundableBase + (inclusive ? 0 : taxOf(refundableBase)),
    };
  });
  const payable = bounded(base + cgst + sgst + igst + bounded(x.tcs ?? 0), 1);
  const grand = bounded(ratio(payable, 1, 100) * 100, 1);
  return {
    subtotal,
    goods,
    base,
    cgst,
    sgst,
    igst,
    grand,
    round: grand - payable,
    lines,
  };
}
export type Totals = ReturnType<typeof quote>;
export function returnValue(
  value: number,
  pieces: number,
  prior: number,
  count: number,
) {
  bounded(pieces, 1);
  bounded(prior);
  bounded(count, 1, pieces - prior);
  return ratio(value, prior + count, pieces) - ratio(value, prior, pieces);
}
export function scan(raw: string) {
  const parsed = parseLabel(raw.trim());
  const pieces = bounded(Number(parsed.qty ?? 1), 1, 99999);
  const rate = parsed.rate
    ? bounded(Number(parse(parsed.rate, 'INR').amountMinor), 1)
    : undefined;
  return {
    code: (parsed.code ?? parsed.icode ?? parsed.style ?? raw).toUpperCase(),
    pieces,
    rate,
  };
}
export type * from './types';
export { ratio } from './orderBill';
