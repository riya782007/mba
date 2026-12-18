import { ErpError, isoDate } from './units';

// TDS on vendor bills (Form 26Q data). Deduction happens when a vendor bill
// is booked; a debit note against that bill gives back its share. Deposit is
// due by the 7th of the next month, and for March by 30 April (Rule 30). The
// quarterly return is due 31 Jul, 31 Oct, 31 Jan and 31 May (Rule 31A).

export type TdsQuarter = { fiscalYear: string; q: 1 | 2 | 3 | 4 };

export function parseQuarter(value: string): TdsQuarter {
  const m = /^(20\d{2})-(\d{2}) Q([1-4])$/.exec(value);
  if (!m || (Number(m[1]) + 1) % 100 !== Number(m[2]))
    throw new ErpError('INVALID_QUARTER', { value });
  return { fiscalYear: `${m[1]}-${m[2]}`, q: Number(m[3]) as TdsQuarter['q'] };
}

const pad = (n: number) => String(n).padStart(2, '0');
const lastDay = (y: number, m: number) =>
  new Date(Date.UTC(y, m, 0)).getUTCDate();

/** First and last day of a quarter of the Indian financial year. */
export function quarterDates({ fiscalYear, q }: TdsQuarter) {
  const start = Number(fiscalYear.slice(0, 4));
  const firstMonth = 4 + (q - 1) * 3; // 4, 7, 10, 13 (=Jan next year)
  const y = firstMonth > 12 ? start + 1 : start;
  const m = firstMonth > 12 ? firstMonth - 12 : firstMonth;
  return {
    from: `${y}-${pad(m)}-01`,
    to: `${y}-${pad(m + 2)}-${pad(lastDay(y, m + 2))}`,
    returnDue:
      q === 4
        ? `${start + 1}-05-31`
        : q === 3
          ? `${start + 1}-01-31`
          : `${start}-${q === 1 ? '07' : '10'}-31`,
  };
}

/** Deposit due date for tax deducted on `date`. */
export function tdsDepositDue(date: string): string {
  isoDate(date);
  const y = Number(date.slice(0, 4)),
    m = Number(date.slice(5, 7));
  if (m === 3) return `${y}-04-30`;
  return m === 12 ? `${y + 1}-01-07` : `${y}-${pad(m + 1)}-07`;
}

/** PAN is characters 3 to 12 of a GSTIN. */
export function panFromGstin(gstin: string | null): string | null {
  if (!gstin) return null;
  const pan = gstin.slice(2, 12);
  return /^[A-Z]{5}[0-9]{4}[A-Z]$/.test(pan) ? pan : null;
}

export type TdsEntry = {
  kind: 'bill' | 'debit_note';
  date: string;
  vendor: string;
  gstin: string | null;
  section: string | null;
  /** Amount paid or credited (taxable value), paise; positive. */
  amount: number;
  /** Tax deducted (bill) or given back (debit note), paise; positive. */
  tds: number;
};

// Bills without a section are listed after every section.
const bySectionName = (a: string, b: string) =>
  (a === '—' ? 1 : 0) - (b === '—' ? 1 : 0) || a.localeCompare(b);

export type TdsMonth = {
  month: string;
  section: string;
  deducted: number;
  depositDue: string;
};

/**
 * Turns bills and debit notes of a quarter into 26Q deductee rows (debit
 * notes negative) and the deposit due per month and section.
 */
export function tdsReturn<T extends TdsEntry>(entries: readonly T[]) {
  const rows = entries
    .filter((e) => e.tds > 0)
    .map((e) => {
      const sign = e.kind === 'debit_note' ? -1 : 1;
      const pan = panFromGstin(e.gstin);
      return {
        ...e,
        pan,
        amount: sign * e.amount,
        tds: sign * e.tds,
        rateBp: e.amount ? Math.round((e.tds * 10_000) / e.amount) : 0,
        notes: [
          ...(pan ? [] : ['PAN_MISSING']),
          ...(e.section ? [] : ['SECTION_MISSING']),
        ],
      };
    })
    .sort(
      (a, b) =>
        a.date.localeCompare(b.date) || a.vendor.localeCompare(b.vendor),
    );
  const months = new Map<string, TdsMonth>();
  for (const r of rows) {
    const month = r.date.slice(0, 7),
      section = r.section ?? '—';
    const k = month + '|' + section;
    const m = months.get(k) ?? {
      month,
      section,
      deducted: 0,
      depositDue: tdsDepositDue(r.date),
    };
    m.deducted += r.tds;
    months.set(k, m);
  }
  const bySection = new Map<
    string,
    { section: string; amount: number; tds: number }
  >();
  for (const r of rows) {
    const section = r.section ?? '—';
    const s = bySection.get(section) ?? { section, amount: 0, tds: 0 };
    s.amount += r.amount;
    s.tds += r.tds;
    bySection.set(section, s);
  }
  return {
    rows,
    months: [...months.values()].sort(
      (a, b) =>
        a.month.localeCompare(b.month) || bySectionName(a.section, b.section),
    ),
    sections: [...bySection.values()].sort((a, b) =>
      bySectionName(a.section, b.section),
    ),
    total: rows.reduce((a, r) => a + r.tds, 0),
    flagged: rows.filter((r) => r.notes.length).length,
  };
}
