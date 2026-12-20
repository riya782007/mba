import { ErpError, int, isoDate, mulDiv } from './units';

// Card and UPI settlements. The payment provider (bank POS, Razorpay, Pine
// Labs, Paytm and the like) pays the store's card and UPI takings into the
// bank a day or two later, less its charge (MDR) and 18% GST on that charge.
// A settlement records what the provider says it paid for each business day
// and payment mode; matching compares that with what the counter recorded.

export const SETTLEMENT_MODES = ['card', 'upi', 'wallet'] as const;
export type SettlementMode = (typeof SETTLEMENT_MODES)[number];

export interface SettlementLine {
  date: string;
  mode: SettlementMode;
  gross: number; // takings the provider settled (refunds already netted off)
  fee: number; // MDR
  feeGst: number; // GST charged on the MDR
}

const MIN = Number.MIN_SAFE_INTEGER;
const GST_ON_FEE_BP = 1800;

export function settlementTotals(lines: SettlementLine[]) {
  if (!lines.length) throw new ErpError('EMPTY_SETTLEMENT');
  let gross = 0,
    fee = 0,
    feeGst = 0;
  for (const l of lines) {
    isoDate(l.date);
    if (!SETTLEMENT_MODES.includes(l.mode))
      throw new ErpError('INVALID_MODE', { mode: l.mode });
    gross += int(l.gross, 'gross', MIN);
    fee += int(l.fee, 'fee');
    feeGst += int(l.feeGst, 'fee_gst');
  }
  const net = gross - fee - feeGst;
  if (net <= 0) throw new ErpError('SETTLEMENT_NOT_POSITIVE', { net });
  // The provider bills 18% GST on its charge; a different figure usually means
  // the report was copied wrongly. Up to a rupee either way is rounding.
  const gstLooksOff =
    Math.abs(feeGst - mulDiv(fee, GST_ON_FEE_BP, 10_000)) > 100;
  return { gross, fee, feeGst, net, gstLooksOff };
}

// The provider's charge as basis points of what it settled (175 = 1.75%).
export function mdrBp(fee: number, gross: number) {
  int(fee, 'fee');
  int(gross, 'gross', MIN);
  return gross > 0 ? mulDiv(fee, 10_000, gross) : 0;
}

export type MatchStatus =
  | 'matched'
  | 'waiting' // not settled yet, still within the provider's usual delay
  | 'not_settled' // past the usual delay with nothing settled
  | 'short' // provider settled less than the counter took
  | 'over'; // provider settled more than the counter took

export interface MatchRow {
  date: string;
  mode: SettlementMode;
  pos: number;
  settled: number;
  fee: number;
  difference: number; // settled - pos
  status: MatchStatus;
}

const days = (from: string, to: string) =>
  Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000);

export function matchSettlements(
  pos: { date: string; mode: SettlementMode; amount: number }[],
  settled: Pick<SettlementLine, 'date' | 'mode' | 'gross' | 'fee'>[],
  opts: { today: string; lagDays?: number; tolerance?: number },
) {
  isoDate(opts.today);
  const lag = int(opts.lagDays ?? 3, 'lag_days');
  const tolerance = int(opts.tolerance ?? 0, 'tolerance');
  const by = new Map<
    string,
    {
      date: string;
      mode: SettlementMode;
      pos: number;
      settled: number;
      fee: number;
      seen: boolean;
    }
  >();
  const at = (date: string, mode: SettlementMode) => {
    const k = date + '|' + mode;
    let r = by.get(k);
    if (!r)
      by.set(k, (r = { date, mode, pos: 0, settled: 0, fee: 0, seen: false }));
    return r;
  };
  for (const p of pos)
    at(isoDate(p.date), p.mode).pos += int(p.amount, 'amount', MIN);
  for (const s of settled) {
    const r = at(isoDate(s.date), s.mode);
    r.settled += int(s.gross, 'gross', MIN);
    r.fee += int(s.fee, 'fee');
    r.seen = true;
  }
  const rows: MatchRow[] = [...by.values()]
    .filter((r) => r.pos || r.seen)
    .map((r) => {
      const difference = r.settled - r.pos;
      const status: MatchStatus = !r.seen
        ? days(r.date, opts.today) <= lag
          ? 'waiting'
          : 'not_settled'
        : Math.abs(difference) <= tolerance
          ? 'matched'
          : difference < 0
            ? 'short'
            : 'over';
      return {
        date: r.date,
        mode: r.mode,
        pos: r.pos,
        settled: r.settled,
        fee: r.fee,
        difference,
        status,
      };
    })
    .sort(
      (a, b) => b.date.localeCompare(a.date) || a.mode.localeCompare(b.mode),
    );
  const count = (s: MatchStatus) => rows.filter((r) => r.status === s).length;
  return {
    rows,
    summary: {
      pos: rows.reduce((n, r) => n + r.pos, 0),
      settled: rows.reduce((n, r) => n + r.settled, 0),
      fee: rows.reduce((n, r) => n + r.fee, 0),
      // What the counter took that the provider has not paid yet.
      due: rows.reduce(
        (n, r) => n + (r.status === 'matched' ? 0 : -Math.min(r.difference, 0)),
        0,
      ),
      matched: count('matched'),
      waiting: count('waiting'),
      notSettled: count('not_settled'),
      short: count('short'),
      over: count('over'),
    },
  };
}
