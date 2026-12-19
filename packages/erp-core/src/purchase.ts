import { ErpError, int, isoDate, mulDiv } from './units';

// Vendor price lists (Procurement -> Vendor price list). A vendor's agreed
// purchase rate is set for one SKU or for a whole style (every size and
// colour), from a date. Rates are never edited: a new rate from a later date
// replaces the old one, so every purchase order can be traced to the rate
// that applied on its date. An SKU rate beats a style rate.

export type VendorPrice = {
  id: string;
  item: string | null;
  style: string | null;
  /** Paise per unit, before GST. */
  rate: number;
  /** First day the rate applies (YYYY-MM-DD). */
  from: string;
};

export type ListRate = {
  id: string;
  rate: number;
  from: string;
  basis: 'item' | 'style';
};

export function purchaseRate(
  prices: readonly VendorPrice[],
  item: { id: string; style: string },
  date: string,
): ListRate | null {
  isoDate(date);
  const latest = (basis: 'item' | 'style') => {
    let best: VendorPrice | undefined;
    for (const p of prices) {
      if ((p.item === null) === (p.style === null))
        throw new ErpError('PRICE_TARGET_INVALID', { id: p.id });
      const hit =
        basis === 'item' ? p.item === item.id : p.style === item.style;
      if (!hit || p.from > date) continue;
      if (!best || p.from > best.from) best = p;
    }
    return best;
  };
  for (const basis of ['item', 'style'] as const) {
    const p = latest(basis);
    if (p) return { id: p.id, rate: int(p.rate, 'rate'), from: p.from, basis };
  }
  return null;
}

/** How a typed rate compares with the vendor's list rate, in paise and basis points. */
export function againstList(rate: number, list: number) {
  int(rate, 'rate');
  int(list, 'rate');
  const diff = rate - list;
  const bp = list === 0 ? (diff ? null : 0) : mulDiv(diff, 10_000, list);
  return { diff, bp, above: diff > 0 };
}

/**
 * Alternate-item receipt (Procurement -> Goods receipt against a PO): the
 * vendor sends another size or colour of the style ordered. It is received
 * against the ordered line, counts towards its quantity and takes its rate,
 * but only when the receipt says so and the style is the same.
 */
export function receivedAgainst(
  ordered: { item: string; style: string },
  received: { item: string; style: string },
  alternate: boolean,
): 'same' | 'alternate' {
  if (ordered.item === received.item) return 'same';
  if (!alternate) throw new ErpError('PO_LINE_MISMATCH');
  if (ordered.style !== received.style)
    throw new ErpError('ALTERNATE_NOT_SAME_STYLE');
  return 'alternate';
}
