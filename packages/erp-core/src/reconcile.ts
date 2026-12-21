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
  ims?: 'accepted' | 'pending' | 'rejected';
  itcUnavailable?: boolean;
  gstin: string;
  number: string;
  taxable: number;
  tax: number;
}

export type Status =
  | 'match'
  | 'credit_review'
  | 'value_mismatch'
  | 'invoice_mismatch'
  | 'only_in_portal' // supplier filed, not in our books
  | 'only_in_books' // absent from the uploaded file
  | 'ambiguous';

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
  const describe = (invoice: Invoice) => {
    const { full, digits } = normaliseInvoiceNo(invoice.number);
    const supplier = invoice.gstin.trim().toUpperCase() + '|';
    return {
      invoice,
      exact: full ? supplier + full : '',
      suffix: digits ? supplier + digits : '',
    };
  };
  const b = books.map(describe),
    p = portal.map(describe);
  type Entry = ReturnType<typeof describe>;
  const group = (items: Entry[], field: 'exact' | 'suffix') => {
    const groups = new Map<string, Entry[]>();
    for (const item of items) {
      const bucket = groups.get(item[field]) ?? [];
      bucket.push(item);
      groups.set(item[field], bucket);
    }
    return groups;
  };
  const bs = group(b, 'exact'),
    ps = group(p, 'exact');
  const duplicate = (i: Entry) =>
    !i.exact ||
    (bs.get(i.exact)?.length ?? 0) > 1 ||
    (ps.get(i.exact)?.length ?? 0) > 1;
  const close = (a: Invoice, c: Invoice) =>
    Math.abs(a.taxable - c.taxable) <= tolerance &&
    Math.abs(a.tax - c.tax) <= tolerance;
  const rows: { book?: Invoice; portal?: Invoice; status: Status }[] = [];
  const used = new Set<Entry>();
  const remaining: Entry[] = [];
  // Never use an arbitrary row from a duplicate group as evidence of a match.
  for (const i of b) {
    const book = i.invoice;
    const exact = ps.get(i.exact)?.[0];
    if (duplicate(i)) rows.push({ book, status: 'ambiguous' });
    else if (exact) {
      used.add(exact);
      rows.push({
        book,
        portal: exact.invoice,
        status: !close(book, exact.invoice)
          ? 'value_mismatch'
          : exact.invoice.itcUnavailable ||
              exact.invoice.ims === 'pending' ||
              exact.invoice.ims === 'rejected'
            ? 'credit_review'
            : 'match',
      });
    } else remaining.push(i);
  }
  // A fuzzy suggestion must be unique in both directions. Group by supplier
  // and suffix so unrelated vendors are never scanned for a candidate.
  const candidates = group(
    p.filter((i) => !used.has(i) && !duplicate(i) && i.suffix),
    'suffix',
  );
  const single = new Map<Entry, Entry>(),
    ambiguous = new Set<Entry>();
  const hits = new Map<Entry, number>();
  for (const i of remaining) {
    for (const j of candidates.get(i.suffix) ?? []) {
      if (!close(i.invoice, j.invoice)) continue;
      hits.set(j, (hits.get(j) ?? 0) + 1);
      if (single.has(i)) ambiguous.add(i);
      single.set(i, j);
    }
  }
  for (const i of remaining) {
    const j = single.get(i);
    if (!j) rows.push({ book: i.invoice, status: 'only_in_books' });
    else if (ambiguous.has(i) || hits.get(j) !== 1)
      rows.push({ book: i.invoice, status: 'ambiguous' });
    else {
      used.add(j);
      rows.push({
        book: i.invoice,
        portal: j.invoice,
        status: 'invoice_mismatch',
      });
    }
  }
  for (const j of p)
    if (!used.has(j))
      rows.push({
        portal: j.invoice,
        status: duplicate(j) || hits.has(j) ? 'ambiguous' : 'only_in_portal',
      });
  return rows;
}

// These are exception amounts, never an ITC claim or an instruction to block a payment.
export function review2B(rows: ReturnType<typeof reconcile2B>) {
  const groups = new Map<
    string,
    {
      gstin: string;
      bookCount: number;
      portalCount: number;
      bookTax: number;
      portalTax: number;
      bookReversals: number;
      portalReversals: number;
    }
  >();
  let exceptions = 0,
    bookTax = 0;
  for (const row of rows) {
    if (row.status === 'match') continue;
    const gstin = (row.book ?? row.portal)?.gstin.trim().toUpperCase();
    if (!gstin) continue;
    exceptions++;
    const g = groups.get(gstin) ?? {
      gstin,
      bookCount: 0,
      portalCount: 0,
      bookTax: 0,
      portalTax: 0,
      bookReversals: 0,
      portalReversals: 0,
    };
    if (row.book) {
      g.bookCount++;
      g.bookTax = int(g.bookTax + Math.max(row.book.tax, 0), 'tax');
      g.bookReversals = int(
        g.bookReversals + Math.max(-row.book.tax, 0),
        'tax',
      );
      bookTax = int(bookTax + Math.max(row.book.tax, 0), 'tax');
    }
    if (row.portal) {
      g.portalCount++;
      g.portalTax = int(g.portalTax + Math.max(row.portal.tax, 0), 'tax');
      g.portalReversals = int(
        g.portalReversals + Math.max(-row.portal.tax, 0),
        'tax',
      );
    }
    groups.set(gstin, g);
  }
  return {
    exceptions,
    bookTax,
    vendors: [...groups.values()].sort(
      (a, b) => b.bookTax - a.bookTax || a.gstin.localeCompare(b.gstin),
    ),
  };
}
