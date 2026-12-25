import { daysBetween, ErpError, int, isoDate, mulDiv } from './units';

// ---- Rate master: HSN prefix + effective dates + per-piece value bands ------

export interface RateBand {
  upTo?: number; // inclusive per-piece value in paise; omitted = no ceiling
  rate: number; // basis points
}
export interface RateRule {
  hsn: string; // prefix, e.g. "61" matches 6109
  from: string; // effective date, inclusive
  to?: string; // inclusive
  bands: RateBand[]; // ascending by upTo
}

// Seed rules. Source: CBIC rate notifications; apparel per-piece threshold
// raised to ₹2,500 and upper rate 12% → 18% from 22 Sep 2025.
// Shops load the rest of their HSN master on top of these.
export const APPAREL_RATES: RateRule[] = [
  ...['61', '62'].flatMap((hsn) => [
    {
      hsn,
      from: '2017-07-01',
      to: '2025-09-21',
      bands: [{ upTo: 100_000, rate: 500 }, { rate: 1200 }],
    },
    {
      hsn,
      from: '2025-09-22',
      bands: [{ upTo: 250_000, rate: 500 }, { rate: 1800 }],
    },
  ]),
  {
    hsn: '64',
    from: '2025-09-22',
    bands: [{ upTo: 250_000, rate: 500 }, { rate: 1800 }],
  },
];

export function ruleFor(
  hsn: string,
  date: string,
  rules: readonly RateRule[],
): RateRule {
  if (!/^\d{4}(\d{2}){0,2}$/.test(hsn))
    throw new ErpError('INVALID_HSN', { hsn });
  isoDate(date);
  const live = rules
    .filter(
      (r) => hsn.startsWith(r.hsn) && r.from <= date && (!r.to || date <= r.to),
    )
    .sort((a, b) => b.hsn.length - a.hsn.length);
  const best = live[0];
  if (!best) throw new ErpError('NO_GST_RATE', { hsn, date });
  if (live[1] && live[1].hsn.length === best.hsn.length)
    throw new ErpError('AMBIGUOUS_GST_RATE', { hsn, date });
  return best;
}

// Band chosen on the taxable (pre-GST) value per piece after discounts.
export function rateFor(
  hsn: string,
  taxablePerPiece: number,
  date: string,
  rules: readonly RateRule[] = APPAREL_RATES,
): number {
  int(taxablePerPiece, 'value');
  const band = ruleFor(hsn, date, rules).bands.find(
    (b) => b.upTo === undefined || taxablePerPiece <= b.upTo,
  );
  if (!band) throw new ErpError('NO_GST_BAND', { hsn, taxablePerPiece });
  return band.rate;
}

// MRP-inclusive retail price → taxable value and rate. Tries bands low to high;
// a band applies only if the back-calculated taxable value fits inside it. MRPs in
// the gap (e.g. ₹2,626–₹2,950 for apparel) fall to the higher band, which is the
// conservative reading tax officers apply.
export function fromInclusive(
  hsn: string,
  pricePerPiece: number,
  date: string,
  rules: readonly RateRule[] = APPAREL_RATES,
) {
  int(pricePerPiece, 'price');
  for (const band of ruleFor(hsn, date, rules).bands) {
    const taxable = mulDiv(pricePerPiece, 10_000, 10_000 + band.rate);
    if (band.upTo === undefined || taxable <= band.upTo)
      return { taxable, rate: band.rate, tax: pricePerPiece - taxable };
  }
  throw new ErpError('NO_GST_BAND', { hsn, pricePerPiece });
}

// ---- GSTIN, place of supply and the CGST/SGST vs IGST split -----------------

const GSTIN = /^(\d{2})[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;
const CHARS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';

// Check digit per the GSTN specification (Luhn mod 36 over the first 14 chars).
export function gstinCheckDigit(first14: string): string {
  let sum = 0;
  for (let i = 0; i < 14; i++) {
    const v = CHARS.indexOf(first14[i] ?? '');
    if (v < 0) throw new ErpError('INVALID_GSTIN');
    const p = v * (i % 2 === 0 ? 1 : 2);
    sum += Math.floor(p / 36) + (p % 36);
  }
  return CHARS[(36 - (sum % 36)) % 36] as string;
}

export function parseGstin(value: string) {
  const gstin = value.trim().toUpperCase();
  const m = GSTIN.exec(gstin);
  if (!m || gstinCheckDigit(gstin.slice(0, 14)) !== gstin[14])
    throw new ErpError('INVALID_GSTIN', { gstin: value });
  const state = m[1] as string;
  if (!STATE_CODES.has(state))
    throw new ErpError('INVALID_STATE_CODE', { state });
  return { gstin, state, pan: gstin.slice(2, 12) };
}

// GST state/UT codes, including 97 (Other Territory) and 99 (Centre Jurisdiction).
export const STATE_CODES = new Set([
  ...Array.from({ length: 38 }, (_, i) => String(i + 1).padStart(2, '0')),
  '97',
  '99',
]);

export interface TaxSplit {
  cgst: number;
  sgst: number;
  igst: number;
  total: number;
}

export function splitTax(
  taxable: number,
  rate: number,
  supplierState: string,
  placeOfSupply: string,
): TaxSplit {
  int(taxable, 'taxable');
  int(rate, 'rate');
  for (const s of [supplierState, placeOfSupply])
    if (!STATE_CODES.has(s))
      throw new ErpError('INVALID_STATE_CODE', { state: s });
  if (supplierState === placeOfSupply) {
    const half = mulDiv(taxable, rate, 20_000);
    return { cgst: half, sgst: half, igst: 0, total: half * 2 };
  }
  const igst = mulDiv(taxable, rate, 10_000);
  return { cgst: 0, sgst: 0, igst, total: igst };
}

// ---- E-way bill (Rule 138 CGST Rules) ----------------------------------------

export const EWB_THRESHOLD = 5_000_000; // ₹50,000 in paise

export function ewbRequired(consignmentValue: number) {
  return int(consignmentValue, 'value') > EWB_THRESHOLD;
}

// 1 day per 200 km or part (regular cargo, since 1 Jan 2021);
// 1 day per 20 km or part for over-dimensional cargo / multimodal with a ship leg.
export function ewbValidityDays(km: number, overDimensional = false) {
  int(km, 'distance', 1);
  return Math.max(1, Math.ceil(km / (overDimensional ? 20 : 200)));
}

// Validity ends at midnight of the day after the last counted day.
export function ewbValidUntil(
  generatedOn: string,
  km: number,
  overDimensional = false,
) {
  const end = new Date(Date.parse(isoDate(generatedOn)));
  end.setUTCDate(end.getUTCDate() + ewbValidityDays(km, overDimensional));
  return end.toISOString().slice(0, 10);
}

// From 1 Jan 2025: no EWB for documents older than 180 days; total life
// including extensions capped at 360 days from first generation.
export function ewbCanGenerate(documentDate: string, today: string) {
  const age = daysBetween(documentDate, today);
  if (age < 0) return { ok: false as const, reason: 'DOCUMENT_IN_FUTURE' };
  if (age > 180)
    return { ok: false as const, reason: 'DOCUMENT_OLDER_THAN_180_DAYS' };
  return { ok: true as const };
}

export function ewbCanExtend(firstGenerated: string, newExpiry: string) {
  return daysBetween(firstGenerated, newExpiry) <= 360;
}

// ---- The shop's own rates and shops that do not charge GST -----------------

/** A rate the shop added for an HSN code or prefix, from a date. */
export interface OwnRate {
  hsn: string;
  from: string;
  rate: number; // basis points
  /** With `rateAbove`: the lower rate applies up to this value per piece. */
  upTo?: number | null;
  rateAbove?: number | null;
}

/** How a company unit is registered for GST. */
export type GstScheme = 'regular' | 'composition' | 'none';

/**
 * Bills of a unit that may not collect GST (composition, or not registered):
 * every HSN at nil, so each line's value is all taxable and no tax is split.
 */
export const NO_TAX_RULES: readonly RateRule[] = [
  { hsn: '', from: '2017-07-01', bands: [{ rate: 0 }] },
];

const dayBefore = (d: string) =>
  new Date(Date.parse(d + 'T00:00:00Z') - 86_400_000)
    .toISOString()
    .slice(0, 10);

/**
 * The rate master a bill is priced with: the shop's own rates, each in force
 * until its next rate for the same HSN, laid over the built-in ones. A
 * built-in rule for the same HSN stops the day before the shop's first rate,
 * so older documents keep the rate they were made with.
 */
export function shopRates(
  own: readonly OwnRate[],
  builtIn: readonly RateRule[] = APPAREL_RATES,
): RateRule[] {
  const byHsn = new Map<string, OwnRate[]>();
  for (const r of own) {
    if (!/^\d{2}(\d{2}){0,3}$/.test(r.hsn))
      throw new ErpError('INVALID_HSN', { hsn: r.hsn });
    isoDate(r.from);
    int(r.rate, 'rate');
    if (r.rate > 4000) throw new ErpError('INVALID_RATE');
    byHsn.set(r.hsn, [...(byHsn.get(r.hsn) ?? []), r]);
  }
  const out: RateRule[] = [];
  for (const b of builtIn) {
    const first = byHsn
      .get(b.hsn)
      ?.map((r) => r.from)
      .sort()[0];
    if (!first) out.push(b);
    else if (b.from < first)
      out.push({
        ...b,
        to: b.to && b.to < first ? b.to : dayBefore(first),
      });
  }
  for (const [hsn, list] of byHsn) {
    const sorted = [...list].sort((a, b) => (a.from < b.from ? -1 : 1));
    sorted.forEach((r, i) => {
      const next = sorted[i + 1];
      const bands: RateBand[] =
        r.upTo != null && r.rateAbove != null
          ? [{ upTo: r.upTo, rate: r.rate }, { rate: r.rateAbove }]
          : [{ rate: r.rate }];
      out.push({
        hsn,
        from: r.from,
        ...(next ? { to: dayBefore(next.from) } : {}),
        bands,
      });
    });
  }
  return out;
}

/** Whether a unit may charge GST on its bills. */
export function chargesGst(scheme: GstScheme) {
  return scheme === 'regular';
}
