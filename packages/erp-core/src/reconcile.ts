import { int } from './units';

// ---- Till-to-bank: cash and digital settlement variance ---------------------

export interface TillDay {
  openingFloat: number;
  cashSales: number;
  cashRefunds: number;
  pettyCash: number;
  floatRetained: number;
  bankCredited: number;
  inTransit: number;
}

export function cashPosition(d: TillDay) {
  Object.entries(d).forEach(([k, v]) => int(v, k));
  const expected =
    d.openingFloat +
    d.cashSales -
    d.cashRefunds -
    d.pettyCash -
    d.floatRetained;
  return { expected, variance: d.bankCredited + d.inTransit - expected };
}

// Card/UPI: what the bank credited plus MDR and GST on MDR should equal the
// tender recorded at the POS. Positive = bank paid more than POS recorded.
export function digitalVariance(
  bankCredit: number,
  mdr: number,
  gstOnMdr: number,
  posTender: number,
) {
  [bankCredit, mdr, gstOnMdr, posTender].forEach((v) => int(v, 'amount'));
  return bankCredit + mdr + gstOnMdr - posTender;
}

// ---- GSTR-2B fuzzy reconciliation -------------------------------------------

export interface Invoice {
  gstin: string;
  number: string;
  taxable: number;
  tax: number;
}

export type Status =
  | 'match'
  | 'value_mismatch'
  | 'invoice_mismatch'
  | 'only_in_portal' // supplier filed, not in our books
  | 'only_in_books'; // in our books, supplier has not filed

// Uppercase, drop a leading financial-year prefix like "2026-27/", split into
// runs of letters and digits and drop leading zeros in each digit run, keeping
// run boundaries: "INV/0042" ~ "inv-42" and "TK/2026/0042" ~ "tk-2026-42",
// while "1-23" and "12-3" stay different.
export function normaliseInvoiceNo(value: string) {
  const runs = (
    value
      .toUpperCase()
      .replace(/^(?:FY)?\d{2,4}[-/]\d{2,4}[-/]/, '')
      .match(/[A-Z]+|\d+/g) ?? []
  ).map((r) => (/^\d/.test(r) ? r.replace(/^0+(?=\d)/, '') : r));
  const digits = [...runs].reverse().find((r) => /^\d/.test(r)) ?? '';
  return { full: runs.join('-'), digits };
}

export function reconcile2B(
  books: readonly Invoice[],
  portal: readonly Invoice[],
  tolerance = 100, // ₹1 rounding
) {
  const key = (i: Invoice) =>
    i.gstin.toUpperCase() + '|' + normaliseInvoiceNo(i.number).full;
  const left = new Map(portal.map((p) => [key(p), p]));
  const results: { book?: Invoice; portal?: Invoice; status: Status }[] = [];
  const unmatched: Invoice[] = [];
  for (const b of books) {
    const p = left.get(key(b));
    if (!p) {
      unmatched.push(b);
      continue;
    }
    left.delete(key(b));
    const close =
      Math.abs(p.taxable - b.taxable) <= tolerance &&
      Math.abs(p.tax - b.tax) <= tolerance;
    results.push({
      book: b,
      portal: p,
      status: close ? 'match' : 'value_mismatch',
    });
  }
  // Second pass: same supplier, same trailing number, same value, different prefix.
  for (const b of unmatched) {
    const hit = [...left.values()].find(
      (p) =>
        p.gstin.toUpperCase() === b.gstin.toUpperCase() &&
        normaliseInvoiceNo(p.number).digits ===
          normaliseInvoiceNo(b.number).digits &&
        Math.abs(p.taxable - b.taxable) <= tolerance &&
        Math.abs(p.tax - b.tax) <= tolerance,
    );
    if (hit) {
      left.delete(key(hit));
      results.push({ book: b, portal: hit, status: 'invoice_mismatch' });
    } else results.push({ book: b, status: 'only_in_books' });
  }
  for (const p of left.values())
    results.push({ portal: p, status: 'only_in_portal' });
  return results;
}
