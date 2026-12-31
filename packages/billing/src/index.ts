import { allocate, parse } from '@mba/money';
import { parseLabel, type Pattern } from '@mba/scan';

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
export type ScanKind = 'item' | 'box' | 'location' | 'carton';

export function scan(
  raw: string,
  patterns: readonly Pattern[] = [],
): {
  code: string;
  pieces: number;
  rate: number | undefined;
  kind?: ScanKind;
} {
  const trimmed = raw.trim();
  // Strip Code 39 start/stop '*' sentinels if scanner transmits them
  const unstarred =
    trimmed.length >= 3 && trimmed.startsWith('*') && trimmed.endsWith('*')
      ? trimmed.slice(1, -1).trim()
      : trimmed;

  const boxMatch = /^BOX:([^:\s]+):(\d{1,5})$/i.exec(unstarred);
  if (boxMatch) {
    return {
      code: (boxMatch[1] ?? '').trim().toUpperCase(),
      pieces: bounded(Number(boxMatch[2] ?? 1), 1, 99999),
      rate: undefined,
      kind: 'box',
    };
  }

  // Newvora's compact label QR ("rj2" payload): {"s":SKU,"r":rate in paise,"q":pieces}.
  // Read it exactly; the generic JSON reader would treat the whole text as a code.
  if (/^\{\s*"s"\s*:/.test(unstarred)) {
    try {
      const j = JSON.parse(unstarred) as Record<string, unknown>;
      const keys = Object.keys(j);
      if (
        typeof j.s === 'string' &&
        j.s.trim() &&
        keys.every((k) => k === 's' || k === 'r' || k === 'q')
      ) {
        const paise = Number(j.r ?? 0);
        return {
          code: j.s.trim().toUpperCase(),
          pieces: bounded(Number(j.q ?? 1), 1, 99999),
          rate:
            Number.isSafeInteger(paise) && paise > 0
              ? bounded(paise, 1)
              : undefined,
          kind: 'item',
        };
      }
    } catch {
      /* not our compact label; fall through */
    }
  }

  const rackMatch = /^(RJLOC|CARTON)\|(.+)$/i.exec(unstarred);
  if (rackMatch) {
    return {
      code: unstarred.toUpperCase(),
      pieces: 1,
      rate: undefined,
      kind:
        (rackMatch[1] ?? '').toLowerCase() === 'carton' ? 'carton' : 'location',
    };
  }

  if (/^(?:https?:\/\/|\/p\/)/i.test(unstarred)) {
    const pathMatch = /\/p\/([^/?#]+)/i.exec(unstarred);
    const skuParam = /[?&]sku=([^&#]+)/i.exec(unstarred);
    const rawCode = pathMatch?.[1] ?? skuParam?.[1];
    if (rawCode) {
      const qtyParam = /[?&](?:qty|pcs|pack)=(\d{1,5})/i.exec(unstarred);
      const rateParam = /[?&](?:rate|price)=([0-9]+(?:\.[0-9]+)?)/i.exec(
        unstarred,
      );
      return {
        code: decodeURIComponent(rawCode).trim().toUpperCase(),
        pieces: bounded(Number(qtyParam?.[1] ?? 1), 1, 99999),
        rate: rateParam?.[1]
          ? bounded(Number(parse(rateParam[1], 'INR').amountMinor), 1)
          : undefined,
        kind: 'item',
      };
    }
  }

  const parsed = parseLabel(unstarred, [...patterns]);
  const pieces = bounded(Number(parsed.qty ?? 1), 1, 99999);
  const rate = parsed.rate
    ? bounded(Number(parse(parsed.rate, 'INR').amountMinor), 1)
    : undefined;
  return {
    code: (
      parsed.code ??
      parsed.icode ??
      parsed.style ??
      unstarred
    ).toUpperCase(),
    pieces,
    rate,
    kind: 'item',
  };
}
export type * from './types';
export { ratio } from './orderBill';

// Only an owner-approved legacy sticker may fix a pack and a rate. A mapping
// must never turn a current issued sticker or a location into a different SKU.
export function legacySticker(
  raw: string,
  patterns: Parameters<typeof scan>[1] = [],
) {
  const key = raw.trim();
  if (
    !key ||
    key.length > 100 ||
    key in Object.prototype ||
    /[\p{Cc}]/u.test(key) ||
    /^(?:RJ[12]|RJLOC\||CARTON\||BOX:|https?:\/\/|\/p\/)/i.test(
      key.replace(/^\*\s*/, ''),
    )
  )
    return;
  try {
    const tag = scan(key, patterns);
    if (!tag.code || tag.kind !== 'item') return;
    return tag;
  } catch {
    return;
  }
}

export function matchesSticker(
  tag: ReturnType<typeof scan>,
  pieces: number,
  rate: number,
) {
  return (
    Number.isSafeInteger(pieces) &&
    pieces >= 1 &&
    pieces <= 99999 &&
    Number.isSafeInteger(rate) &&
    rate > 0 &&
    rate * pieces <= 99999999999 &&
    (tag.rate === undefined || tag.rate === rate) &&
    (tag.pieces === 1 || pieces === tag.pieces)
  );
}
