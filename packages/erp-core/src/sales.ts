import { APPAREL_RATES, rateFor, type RateRule, splitTax } from './gst';
import { ErpError, int, mulDiv, UNIT } from './units';

// B2B sales (Ginesys Sales & Distribution): prices are exclusive of GST. The
// line's taxable value is rate × qty less the line discount; the GST band is
// chosen on the taxable value per piece; CGST+SGST inside the supplier's state,
// IGST across states (place of supply = the customer's state).

export function exclusiveLine(
  x: {
    hsn: string;
    rate: number; // per piece, paise, before GST
    qty: number; // milli-units
    discountBp?: number;
    taxBp?: number; // given for services (SAC) or an explicit override
    date: string;
    supplierState: string;
    placeOfSupply: string;
  },
  rules: readonly RateRule[] = APPAREL_RATES,
) {
  int(x.rate, 'rate');
  int(x.qty, 'qty', 1);
  const d = int(x.discountBp ?? 0, 'discount');
  if (d > 10_000) throw new ErpError('INVALID_PERCENT');
  const gross = mulDiv(x.rate, x.qty, UNIT);
  const taxable = gross - mulDiv(gross, d, 10_000);
  const taxBp =
    x.taxBp ?? rateFor(x.hsn, mulDiv(taxable, UNIT, x.qty), x.date, rules);
  const tax = splitTax(taxable, taxBp, x.supplierState, x.placeOfSupply);
  return {
    gross,
    taxable,
    taxBp,
    cgst: tax.cgst,
    sgst: tax.sgst,
    igst: tax.igst,
  };
}

// Credit control: what the customer owes plus open orders plus this order must
// stay within the limit. No limit set = no check; a zero limit = cash only.
export function creditCheck(
  limit: number | null,
  outstanding: number,
  openOrders: number,
  thisOrder: number,
) {
  [outstanding, openOrders].forEach((v) => int(Math.max(v, 0), 'amount'));
  int(thisOrder, 'amount');
  if (limit === null)
    return { hold: false, exposure: outstanding + openOrders + thisOrder };
  const exposure = Math.max(outstanding, 0) + openOrders + thisOrder;
  return {
    hold: exposure > int(limit, 'limit'),
    exposure,
    over: exposure - limit,
  };
}

// Proportional share of an invoice line coming back on a credit note; the last
// piece back takes what is left so a fully returned line nets to zero.
export function returnShare<K extends string>(
  line: Record<K | 'qty', number>,
  back: Record<K | 'qty', number>,
  qty: number,
  keys: readonly K[],
) {
  int(qty, 'qty', 1);
  const left = line.qty - back.qty;
  if (qty > left) throw new ErpError('RETURN_EXCEEDS_SOLD', { left, qty });
  const out = {} as Record<K, number>;
  for (const k of keys)
    out[k] = qty === left ? line[k] - back[k] : mulDiv(line[k], qty, line.qty);
  return out;
}
