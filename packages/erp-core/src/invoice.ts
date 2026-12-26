import type { GstScheme } from './gst';
import { ErpError, int } from './units';

// The printed store bill. Under GST Rule 46 a tax invoice carries the
// supplier's name, address and GSTIN, a serial number of at most 16
// characters, the date, each item with its HSN code, quantity, value and
// discount, the taxable value, the rate and amount of tax, and the total; a
// refund is a credit note that names the invoice it corrects (Rule 53). Pure:
// the API builds this from a saved bill, the counter from its offline copy.

export interface InvoiceLineIn {
  name: string;
  hsn: string;
  /** Milli-units: 1000 is one piece; negative on a return. */
  qty: number;
  /** Price of one piece before discount, in paise. */
  price: number;
  /** Offer and manual discount on the whole line, in paise. */
  discount: number;
  taxable: number;
  /** Tax rate in basis points (1200 = 12%). */
  rate: number;
  cgst: number;
  sgst: number;
  igst: number;
}

export interface InvoiceIn {
  seller: {
    legalName: string;
    address: string | null;
    gstin: string | null;
    stateCode: string | null;
    store: string;
    city: string | null;
    /** How the seller is registered; a unit that may not collect GST issues a bill of supply. */
    scheme?: GstScheme;
  };
  no: string;
  date: string;
  /** ISO time the bill was made, if known. */
  at?: string | null;
  customer: { phone: string | null; name: string | null };
  lines: InvoiceLineIn[];
  roundOff: number;
  payable: number;
  tenders: { mode: string; amount: number }[];
  /** The bill a return or exchange refers to. */
  refNo?: string | null;
  duplicate?: boolean;
  offline?: boolean;
  /** Who answers privacy requests; printed when the bill has a mobile. */
  contact?: string | null;
}

const ONES =
  'zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen'.split(
    ' ',
  );
const TENS =
  'zero ten twenty thirty forty fifty sixty seventy eighty ninety'.split(' ');

function below100(n: number) {
  return n < 20
    ? ONES[n]
    : TENS[Math.floor(n / 10)] + (n % 10 ? '-' + ONES[n % 10] : '');
}

/** Whole rupees in Indian words: lakh and crore, not million. */
export function inWords(n: number): string {
  int(n, 'amount');
  if (n === 0) return 'zero';
  const parts: string[] = [];
  const crore = Math.floor(n / 10_000_000);
  if (crore) parts.push(inWords(crore) + ' crore');
  let rest = n % 10_000_000;
  for (const [size, word] of [
    [100_000, 'lakh'],
    [1000, 'thousand'],
    [100, 'hundred'],
  ] as const) {
    const k = Math.floor(rest / size);
    if (k) parts.push(below100(k) + ' ' + word);
    rest %= size;
  }
  if (rest) parts.push((parts.length ? 'and ' : '') + below100(rest));
  return parts.join(' ');
}

/** "Rupees one thousand and fifty and paise twenty only" for 105020 paise. */
export function amountInWords(paise: number) {
  int(Math.abs(paise), 'amount');
  const p = Math.abs(paise);
  const rupees = Math.floor(p / 100),
    rest = p % 100;
  const text =
    'Rupees ' +
    inWords(rupees) +
    (rest ? ' and paise ' + below100(rest) : '') +
    ' only';
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** Shows only the last four digits of a mobile number. */
export function maskPhone(phone: string | null) {
  return phone && /^[0-9]{10}$/.test(phone) ? 'XXXXXX' + phone.slice(6) : null;
}

/** Milli-units as pieces: 2000 → "2", 1500 → "1.5", -1000 → "-1". */
export function pieces(qty: number) {
  int(Math.abs(qty), 'qty');
  return String(qty / 1000);
}

export function invoiceView(x: InvoiceIn) {
  if (!x.lines.length) throw new ErpError('EMPTY_BILL');
  const lines = x.lines.map((l) => {
    [l.price, l.discount, l.rate].forEach((v) => int(Math.abs(v), 'amount'));
    return {
      name: l.name,
      hsn: l.hsn,
      qty: pieces(l.qty),
      price: l.price,
      discount: l.discount,
      taxable: l.taxable,
      ratePct: l.rate / 100,
      tax: l.cgst + l.sgst + l.igst,
      amount: l.taxable + l.cgst + l.sgst + l.igst,
    };
  });
  const byRate = new Map<
    number,
    {
      ratePct: number;
      taxable: number;
      cgst: number;
      sgst: number;
      igst: number;
    }
  >();
  for (const l of x.lines) {
    const r = byRate.get(l.rate) ?? {
      ratePct: l.rate / 100,
      taxable: 0,
      cgst: 0,
      sgst: 0,
      igst: 0,
    };
    r.taxable += l.taxable;
    r.cgst += l.cgst;
    r.sgst += l.sgst;
    r.igst += l.igst;
    byRate.set(l.rate, r);
  }
  const taxes = [...byRate.entries()]
    .sort(([a], [b]) => a - b)
    .map(([, r]) => r);
  const sum = (k: 'taxable' | 'cgst' | 'sgst' | 'igst') =>
    taxes.reduce((n, r) => n + r[k], 0);
  const total = sum('taxable') + sum('cgst') + sum('sgst') + sum('igst');
  if (total + x.roundOff !== x.payable)
    throw new ErpError('INVOICE_TOTAL_MISMATCH', {
      lines: total,
      roundOff: x.roundOff,
      payable: x.payable,
    });
  // A bill that only gives money back corrects an earlier invoice.
  const credit = x.payable < 0 && x.lines.every((l) => l.qty < 0);
  const scheme = x.seller.scheme ?? 'regular';
  // A bill made with no tax by a unit that may not collect GST is a bill of
  // supply (Rule 49). Bills made before a change of scheme keep their title.
  const taxFree =
    scheme !== 'regular' &&
    sum('cgst') === 0 &&
    sum('sgst') === 0 &&
    sum('igst') === 0;
  return {
    title: credit
      ? ('credit_note' as const)
      : taxFree
        ? ('bill_of_supply' as const)
        : ('tax_invoice' as const),
    taxFree,
    // Section 10(5): a composition dealer says so on every bill.
    declaration:
      taxFree && scheme === 'composition'
        ? 'Composition taxable person, not eligible to collect tax on supplies'
        : null,
    duplicate: Boolean(x.duplicate),
    offline: Boolean(x.offline),
    seller: x.seller,
    no: x.no,
    date: x.date,
    time: x.at
      ? new Intl.DateTimeFormat('en-IN', {
          timeZone: 'Asia/Kolkata',
          hour: '2-digit',
          minute: '2-digit',
          hour12: false,
        }).format(new Date(x.at))
      : null,
    refNo: x.refNo ?? null,
    customer: { phone: maskPhone(x.customer.phone), name: x.customer.name },
    lines,
    taxes,
    totals: {
      pieces: pieces(x.lines.reduce((n, l) => n + l.qty, 0)),
      discount: x.lines.reduce((n, l) => n + l.discount, 0),
      taxable: sum('taxable'),
      cgst: sum('cgst'),
      sgst: sum('sgst'),
      igst: sum('igst'),
      roundOff: x.roundOff,
      payable: x.payable,
    },
    words: amountInWords(x.payable),
    tenders: x.tenders.filter((t) => t.amount !== 0),
    contact: x.customer.phone && x.contact ? x.contact : null,
  };
}
export type InvoiceView = ReturnType<typeof invoiceView>;
