import { apportion, ErpError, int, mulDiv } from './units';

// Value-based slab and Buy/Get assortment promotions, bill-level discount
// apportionment (keeps each line's HSN-wise taxable value correct) and
// reference-bill exchange parity.

export interface CartLine {
  id: string;
  sku: string;
  mrp: number; // per piece, paise
  qty: number; // whole pieces
  net: number; // line value after earlier discounts, paise
}

export interface Slab {
  min: number; // inclusive, paise of buy-pool value
  max?: number; // inclusive; omitted = no ceiling
  benefit: { kind: 'percent'; bp: number } | { kind: 'amount'; paise: number };
}

export interface SlabPromotion {
  id: string;
  buyPool: ReadonlySet<string>; // eligible SKUs
  getPool?: ReadonlySet<string>; // where the benefit lands; defaults to the buy pool
  basis: 'mrp' | 'net';
  slabs: Slab[];
}

export function validateSlabs(slabs: readonly Slab[]) {
  const sorted = [...slabs].sort((a, b) => a.min - b.min);
  sorted.forEach((s, i) => {
    int(s.min, 'slab_min');
    if (s.max !== undefined && int(s.max, 'slab_max') < s.min)
      throw new ErpError('SLAB_RANGE_INVERTED', { min: s.min });
    const next = sorted[i + 1];
    if (next && (s.max === undefined || s.max >= next.min))
      throw new ErpError('SLABS_OVERLAP', { at: next.min });
    if (
      s.benefit.kind === 'percent' &&
      (s.benefit.bp <= 0 || s.benefit.bp > 10_000)
    )
      throw new ErpError('INVALID_PERCENT');
  });
  return sorted;
}

export interface Applied {
  promotion: string | null;
  buyValue: number;
  discount: number;
  perLine: Record<string, number>;
}

export function applySlab(
  cart: readonly CartLine[],
  promo: SlabPromotion,
): Applied {
  const slabs = validateSlabs(promo.slabs);
  cart.forEach((l) => {
    int(l.qty, 'qty', 1);
    int(l.mrp, 'mrp');
    int(l.net, 'net');
  });
  const buy = cart.filter((l) => promo.buyPool.has(l.sku));
  const buyValue = buy.reduce(
    (a, l) => a + (promo.basis === 'mrp' ? l.mrp * l.qty : l.net),
    0,
  );
  const slab = slabs.find(
    (s) => buyValue >= s.min && (s.max === undefined || buyValue <= s.max),
  );
  const none = { promotion: null, buyValue, discount: 0, perLine: {} };
  if (!slab) return none;
  const pool = promo.getPool ?? promo.buyPool;
  const get = cart.filter((l) => pool.has(l.sku));
  const getValue = get.reduce((a, l) => a + l.net, 0);
  if (!getValue) return none;
  const wanted =
    slab.benefit.kind === 'percent'
      ? mulDiv(getValue, slab.benefit.bp, 10_000)
      : int(slab.benefit.paise, 'discount');
  const discount = Math.min(wanted, getValue); // never below zero
  const parts = apportion(
    discount,
    get.map((l) => l.net),
  );
  return {
    promotion: promo.id,
    buyValue,
    discount,
    perLine: Object.fromEntries(get.map((l, i) => [l.id, parts[i] ?? 0])),
  };
}

// Bill-level discount spread in proportion to eligible line values, exact to
// the paisa, so each HSN keeps a correct taxable base.
export function apportionBillDiscount(
  discount: number,
  lines: readonly CartLine[],
) {
  const total = lines.reduce((a, l) => a + l.net, 0);
  if (int(discount, 'discount') > total)
    throw new ErpError('DISCOUNT_EXCEEDS_BILL', { discount, total });
  const parts = apportion(
    discount,
    lines.map((l) => l.net),
  );
  return Object.fromEntries(lines.map((l, i) => [l.id, parts[i] ?? 0]));
}

// Exchange against a reference bill (possibly from another store): the same
// article in another size is charged exactly what the customer paid per piece,
// so the tender difference is zero. A different article pays the difference.
export function referenceExchange(
  original: { article: string; netPerPiece: number },
  replacement: { article: string; price: number },
) {
  int(original.netPerPiece, 'net');
  int(replacement.price, 'price');
  if (original.article === replacement.article)
    return { netPerPiece: original.netPerPiece, difference: 0, parity: true };
  return {
    netPerPiece: replacement.price,
    difference: replacement.price - original.netPerPiece,
    parity: false,
  };
}
