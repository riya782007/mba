import type { RateRule } from './gst';
import { type BillLineIn, priceBill, roundBill } from './pos';
import type { SlabPromotion } from './promotions';
import { ErpError, int, isoDate } from './units';

// Offline counters (GST Rule 46(b)). Each billing counter numbers its own bills
// as PREFIX/FY/SEQUENCE in exactly 16 characters: the prefix names the store and
// counter, FY is the two-digit start year of the Indian financial year (April to
// March) and the sequence fills the rest with leading zeros. Two counters never
// share a prefix, so bills made with no internet never clash.

export const COUNTER_DOC_LENGTH = 16;
const PREFIX = /^[A-Z0-9]{2,7}$/;
const CODE = /^[A-Z0-9]{1,3}$/;

export function checkCounterCode(code: string): string {
  if (!CODE.test(code)) throw new ErpError('INVALID_COUNTER_CODE');
  return code;
}

export function checkCounterPrefix(prefix: string): string {
  if (!PREFIX.test(prefix)) throw new ErpError('INVALID_COUNTER_PREFIX');
  return prefix;
}

// Suggested prefix: the store code without dashes, cut so that the counter code
// still fits, then the counter code. MUM-01 + C1 gives MUM01C1.
export function suggestCounterPrefix(siteCode: string, code: string): string {
  checkCounterCode(code);
  const store = siteCode
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, 7 - code.length);
  return checkCounterPrefix(store + code);
}

export function financialYearShort(date: string): string {
  isoDate(date);
  const year = Number(date.slice(0, 4));
  const month = Number(date.slice(5, 7));
  return String((month >= 4 ? year : year - 1) % 100).padStart(2, '0');
}

export function counterSeqWidth(prefix: string): number {
  return COUNTER_DOC_LENGTH - checkCounterPrefix(prefix).length - 4;
}

export function counterDocNo(prefix: string, date: string, seq: number) {
  int(seq, 'sequence', 1);
  const width = counterSeqWidth(prefix);
  const digits = String(seq);
  if (digits.length > width) throw new ErpError('COUNTER_SERIES_EXHAUSTED');
  return `${prefix}/${financialYearShort(date)}/${digits.padStart(width, '0')}`;
}

// The next sequence a counter uses for a date: one after the highest it has
// used in that financial year. A new year starts again at 1.
export function nextCounterSeq(
  used: readonly { date: string; seq: number }[],
  date: string,
): number {
  const fy = financialYearShort(date);
  return (
    used
      .filter((u) => financialYearShort(u.date) === fy)
      .reduce((a, u) => Math.max(a, u.seq), 0) + 1
  );
}

// Missing sequence numbers in one financial year, so the office can see a bill
// that never reached the server.
export function counterGaps(seqs: readonly number[]): number[] {
  const have = new Set(seqs);
  const top = seqs.reduce((a, s) => Math.max(a, s), 0);
  const gaps: number[] = [];
  for (let s = 1; s <= top; s++) if (!have.has(s)) gaps.push(s);
  return gaps;
}

// One bill priced exactly as the server prices it: promotions in the order
// given, the manual discount within the cap, GST per line, then rounding.
// The counter runs this with its saved copy of items and offers, and the
// server runs it again with the same inputs to check the printed total.
export function priceCounterBill(
  lines: readonly BillLineIn[],
  opts: {
    date: string;
    promotions: readonly SlabPromotion[];
    manualBp: number;
    maxManualBp: number;
    roundTo: 'paise' | 'rupee';
    /** The unit's GST rates; the built-in clothing and footwear rates if left out. */
    rules?: readonly RateRule[];
  },
) {
  const priced = priceBill(lines, {
    date: opts.date,
    promotions: opts.promotions,
    manualBp: opts.manualBp,
    maxManualBp: opts.maxManualBp,
    ...(opts.rules ? { rules: opts.rules } : {}),
  });
  const payable = roundBill(priced.net, opts.roundTo);
  return { ...priced, roundOff: payable - priced.net, payable };
}

// An offer as the server stores it, turned into the pricing engine's form. The
// counter keeps offers in this stored form and orders them by priority.
export type StoredPromotion = {
  id: string;
  basis: 'mrp' | 'net';
  buy: readonly string[];
  get: readonly string[] | null;
  slabs: readonly {
    min: number;
    max?: number;
    percentBp?: number;
    amount?: number;
  }[];
  from: string;
  to: string;
};

export function promotionsOn(
  list: readonly StoredPromotion[],
  date: string,
): SlabPromotion[] {
  return list
    .filter((p) => p.from <= date && p.to >= date)
    .map((p) => ({
      id: p.id,
      basis: p.basis,
      buyPool: new Set(p.buy),
      getPool: p.get ? new Set(p.get) : undefined,
      slabs: p.slabs.map((x) => ({
        min: x.min,
        max: x.max,
        benefit:
          x.percentBp !== undefined
            ? ({ kind: 'percent', bp: x.percentBp } as const)
            : ({ kind: 'amount', paise: x.amount ?? 0 } as const),
      })),
    }));
}
