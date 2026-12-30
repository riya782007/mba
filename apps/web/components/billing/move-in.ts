// Moving in from Vyapar, Busy or Tally: read a party list export (CSV or
// tab-separated, as each program saves it) into customers and suppliers.
// docs/plans/BILLING-STYLES.md, step 4.

export type PartyRow = {
  type: 'customer' | 'supplier';
  name: string;
  phone: string;
  address: string;
  state: string;
  gstin: string;
  code: string;
  opening: number;
};

type Field =
  | 'name'
  | 'phone'
  | 'address'
  | 'state'
  | 'gstin'
  | 'code'
  | 'opening'
  | 'side'
  | 'receivable'
  | 'payable'
  | 'type';
export type PartyColumns = Record<Field, number>;

const clean = (h: string) =>
  h
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

/** Finds each field's column from the header row. -1 means not in the file. */
export function partyColumns(headers: string[]): PartyColumns {
  const norm = headers.map(clean);
  const used = new Set<number>();
  const find = (exact: string[], partial: string[] = []) => {
    let i = norm.findIndex((h, j) => !used.has(j) && exact.includes(h));
    if (i < 0)
      i = norm.findIndex(
        (h, j) => !used.has(j) && partial.some((p) => h.includes(p)),
      );
    if (i >= 0) used.add(i);
    return i;
  };
  const gstin = find(['gstin', 'gstin uin', 'gst no', 'gst number'], ['gstin']);
  const receivable = find([], ['receivable']);
  const payable = find([], ['payable']);
  const side = find(['dr cr', 'dr', 'cr', 'type of balance', 'balance type']);
  const opening = find(
    [
      'opening balance',
      'op bal',
      'op balance',
      'opening',
      'closing balance',
      'balance',
    ],
    ['opening bal', 'op bal'],
  );
  const code = find([
    'alias',
    'code',
    'party code',
    'ledger code',
    'short code',
  ]);
  const phone = find(
    ['phone', 'phone no', 'mobile', 'mobile no', 'contact', 'contact no'],
    ['phone', 'mobile'],
  );
  const state = find(['state', 'state name', 'place of supply'], ['state']);
  const address = find(
    ['address', 'billing address', 'address 1'],
    ['address'],
  );
  const type = find(['under', 'group', 'party type', 'type', 'party group']);
  const name = find(
    [
      'name',
      'party name',
      'ledger name',
      'name of ledger',
      'particulars',
      'account name',
    ],
    ['name'],
  );
  return {
    name,
    phone,
    address,
    state,
    gstin,
    code,
    opening,
    side,
    receivable,
    payable,
    type,
  };
}

/** "1,234.50 Dr" → 123450 paise; Cr and minus signs give a negative. */
export function paiseOf(text: string, side = ''): number {
  const t = text.replace(/[₹,\s]/g, '');
  const m = /^(-)?\(?(\d+(?:\.\d{1,2})?)\)?(dr|cr)?$/i.exec(t);
  if (!m) return 0;
  const [whole, frac = ''] = (m[2] ?? '0').split('.');
  const paise = Number(whole) * 100 + Number(frac.padEnd(2, '0'));
  const cr =
    !!m[1] ||
    /^\(.*\)$/.test(t) ||
    /cr/i.test(m[3] ?? '') ||
    /^cr/i.test(side.trim());
  return cr ? -paise : paise;
}

const tidy = (s: string | undefined, max = 100) =>
  (s ?? '')
    .replace(/[\p{Cc}]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);

/**
 * The file's rows as customers and suppliers. A row's group or type column
 * (Sundry Debtors, Sundry Creditors, Customer, Supplier) decides its type;
 * rows with no such column take `fallback`. Rows without a name, or with a
 * GSTIN that is not a real one, are counted as problems and left out.
 */
export function partyRows(
  rows: string[][],
  columns: PartyColumns,
  fallback: PartyRow['type'],
): { parties: PartyRow[]; problems: number } {
  const at = (r: string[], i: number) => (i >= 0 ? (r[i] ?? '') : '');
  const parties: PartyRow[] = [];
  let problems = 0;
  for (const r of rows) {
    const name = tidy(at(r, columns.name));
    const gstin = tidy(at(r, columns.gstin), 15).toUpperCase();
    if (
      !name ||
      (gstin && !/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][A-Z0-9]Z[A-Z0-9]$/.test(gstin))
    ) {
      problems++;
      continue;
    }
    const group = clean(at(r, columns.type));
    const type: PartyRow['type'] = /creditor|supplier|vendor|purchase/.test(
      group,
    )
      ? 'supplier'
      : /debtor|customer|buyer|sale/.test(group)
        ? 'customer'
        : fallback;
    let digits = at(r, columns.phone).replace(/\D/g, '');
    if (digits.length > 10 && digits.startsWith('91'))
      digits = digits.slice(-10);
    const phone = /^[0-9]{7,15}$/.test(digits) ? digits : '';
    const written = tidy(at(r, columns.state));
    const state = gstin
      ? gstin.slice(0, 2)
      : /^[0-9]{2}$/.test(written)
        ? written
        : '';
    const code = tidy(at(r, columns.code), 12)
      .toUpperCase()
      .replace(/\s+/g, '-');
    const opening =
      columns.receivable >= 0 || columns.payable >= 0
        ? paiseOf(at(r, columns.receivable)) -
          Math.abs(paiseOf(at(r, columns.payable)))
        : paiseOf(at(r, columns.opening), at(r, columns.side));
    parties.push({
      type,
      name,
      phone,
      address: tidy(at(r, columns.address)),
      state,
      gstin,
      code: /^[A-Z0-9-]{0,12}$/.test(code) ? code : '',
      opening: type === 'customer' ? opening : 0,
    });
  }
  return { parties, problems };
}
