import { APPAREL_RATES, fromInclusive, type RateRule } from './gst';
import {
  applySlab,
  apportionBillDiscount,
  type CartLine,
  type SlabPromotion,
} from './promotions';
import { ErpError, int, mulDiv, UNIT } from './units';

// POS bill pricing (Ginesys GPOS): selling price per piece is MRP-inclusive.
// Order of benefits: slab / buy-get promotions in priority order (a line takes at
// most one promotion), then the cashier's bill-level manual discount within the
// store's limit, then GST is back-calculated per line from the net amount, then
// the bill is rounded. Every paisa is accounted for: for each line
// net = taxable + cgst + sgst + igst, and payable = Σ net + roundOff.

export interface BillLineIn {
  id: string;
  article: string; // style: promotion pools and exchange parity work on articles
  hsn: string;
  mrp: number; // per piece, paise
  price: number; // selling price per piece, MRP-inclusive, paise
  qty: number; // milli-units
  fixed?: boolean; // exchange-parity line: no promotion, no manual discount
}

export interface PricedLine {
  id: string;
  gross: number;
  promotion: string | null;
  promoDiscount: number;
  manualDiscount: number;
  net: number;
  taxable: number;
  rate: number;
  cgst: number;
  sgst: number;
  igst: number;
}

export interface PricedBill {
  lines: PricedLine[];
  gross: number;
  promoDiscount: number;
  manualDiscount: number;
  net: number;
  taxable: number;
  cgst: number;
  sgst: number;
  igst: number;
  roundOff: number;
  payable: number;
  promotions: { id: string; discount: number }[];
}

// GST inside an inclusive amount for `qty` milli-units, band chosen on the
// per-piece value. Intra-state splits evenly; the odd paisa stays in taxable.
export function inclusiveTax(
  hsn: string,
  net: number,
  qty: number,
  date: string,
  interState = false,
  rules: readonly RateRule[] = APPAREL_RATES,
) {
  int(net, 'net');
  int(qty, 'qty', 1);
  const { rate } = fromInclusive(hsn, mulDiv(net, UNIT, qty), date, rules);
  const tax = net - mulDiv(net, 10_000, 10_000 + rate);
  if (interState)
    return { rate, taxable: net - tax, cgst: 0, sgst: 0, igst: tax };
  const half = Math.floor(tax / 2);
  return { rate, taxable: net - 2 * half, cgst: half, sgst: half, igst: 0 };
}

export function priceBill(
  input: readonly BillLineIn[],
  opts: {
    date: string;
    promotions?: readonly SlabPromotion[]; // already in priority order
    manualBp?: number;
    maxManualBp?: number;
    roundTo?: 'paise' | 'rupee';
    interState?: boolean;
    rules?: readonly RateRule[];
  },
): PricedBill {
  if (!input.length) throw new ErpError('EMPTY_BILL');
  const ids = new Set<string>();
  for (const l of input) {
    if (ids.has(l.id)) throw new ErpError('DUPLICATE_LINE', { id: l.id });
    ids.add(l.id);
    int(l.mrp, 'mrp');
    int(l.price, 'price');
    int(l.qty, 'qty', 1);
    if (l.price > l.mrp && !l.fixed)
      throw new ErpError('PRICE_ABOVE_MRP', { line: l.id });
  }
  const manualBp = int(opts.manualBp ?? 0, 'manual_discount');
  if (manualBp > 10_000) throw new ErpError('INVALID_PERCENT');
  if (manualBp > (opts.maxManualBp ?? 0))
    throw new ErpError('MANUAL_DISCOUNT_ABOVE_LIMIT', {
      asked: manualBp,
      limit: opts.maxManualBp ?? 0,
    });

  const gross = new Map(input.map((l) => [l.id, mulDiv(l.price, l.qty, UNIT)]));
  const promo = new Map<string, { id: string; discount: number }>();
  const used: { id: string; discount: number }[] = [];
  for (const p of opts.promotions ?? []) {
    // Whole pieces only; a line already holding a promotion is out of the pool.
    const cart: CartLine[] = input
      .filter((l) => !l.fixed && !promo.has(l.id) && l.qty % UNIT === 0)
      .map((l) => ({
        id: l.id,
        sku: l.article,
        mrp: l.mrp,
        qty: l.qty / UNIT,
        net: gross.get(l.id) as number,
      }));
    if (!cart.length) break;
    const got = applySlab(cart, p);
    if (!got.promotion || !got.discount) continue;
    for (const [line, d] of Object.entries(got.perLine))
      if (d > 0) promo.set(line, { id: p.id, discount: d });
    used.push({ id: p.id, discount: got.discount });
  }

  const afterPromo = input.map((l) => ({
    l,
    net: (gross.get(l.id) as number) - (promo.get(l.id)?.discount ?? 0),
  }));
  const open = afterPromo.filter((x) => !x.l.fixed);
  const openValue = open.reduce((a, x) => a + x.net, 0);
  const manualTotal = mulDiv(openValue, manualBp, 10_000);
  const manual = manualTotal
    ? apportionBillDiscount(
        manualTotal,
        open.map((x) => ({
          id: x.l.id,
          sku: x.l.article,
          mrp: x.l.mrp,
          qty: 1,
          net: x.net,
        })),
      )
    : {};

  const lines: PricedLine[] = afterPromo.map(({ l, net }) => {
    const md = manual[l.id] ?? 0;
    const final = net - md;
    const tax = inclusiveTax(
      l.hsn,
      final,
      l.qty,
      opts.date,
      opts.interState,
      opts.rules,
    );
    return {
      id: l.id,
      gross: gross.get(l.id) as number,
      promotion: promo.get(l.id)?.id ?? null,
      promoDiscount: promo.get(l.id)?.discount ?? 0,
      manualDiscount: md,
      net: final,
      ...tax,
    };
  });
  const sum = (k: keyof PricedLine) =>
    lines.reduce((a, l) => a + (l[k] as number), 0);
  const net = sum('net');
  const payable = roundBill(net, opts.roundTo ?? 'paise');
  return {
    lines,
    gross: sum('gross'),
    promoDiscount: sum('promoDiscount'),
    manualDiscount: sum('manualDiscount'),
    net,
    taxable: sum('taxable'),
    cgst: sum('cgst'),
    sgst: sum('sgst'),
    igst: sum('igst'),
    roundOff: payable - net,
    payable,
    promotions: used,
  };
}

// Nearest rupee, half away from zero; works for refunds (negative) too.
export function roundBill(amount: number, to: 'paise' | 'rupee') {
  int(Math.abs(amount), 'amount');
  return to === 'rupee' ? mulDiv(amount, 1, 100) * 100 : amount;
}

// Tender check: what the customer handed over must cover the payable exactly
// (cash change is given back and not recorded as tender).
export function settleTenders(
  payable: number,
  tenders: readonly { mode: string; amount: number }[],
  cashGiven?: number,
) {
  for (const t of tenders)
    if (!Number.isSafeInteger(t.amount)) throw new ErpError('INVALID_AMOUNT');
  const total = tenders.reduce((a, t) => a + t.amount, 0);
  if (total !== payable)
    throw new ErpError('TENDER_MISMATCH', { payable, tendered: total });
  const cash = tenders
    .filter((t) => t.mode === 'cash')
    .reduce((a, t) => a + t.amount, 0);
  if (cashGiven === undefined) return { change: 0 };
  int(cashGiven, 'cash_given');
  if (cashGiven < cash) throw new ErpError('CASH_SHORT', { cash, cashGiven });
  return { change: cashGiven - cash };
}
