import { type InvoiceView, invoiceView } from '@mba/erp-core';
import {
  escpos,
  type EscposLine as Line,
  printQzRaw,
  printWebSerialRaw,
  sanitizeEscposText,
} from '@mba/labels';

// The store bill as ESC/POS bytes for a thermal receipt printer, so the
// counter can print straight to the printer with no print box. It carries
// everything the printed invoice does (GST Rule 46, credit note Rule 53).

export type PrintTo = 'browser' | 'qz' | 'serial';
export type Cols = 32 | 48;

const money = (p: number) =>
  (p / 100).toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });

const MODE: Record<string, string> = {
  cash: 'Cash',
  card: 'Card',
  upi: 'UPI',
  credit_note: 'Credit note',
  gift_voucher: 'Gift voucher',
  loyalty: 'Points',
  wallet: 'Wallet',
  credit: 'Credit',
};

/** Text broken into lines of at most `cols` characters, at spaces. */
export function wrap(text: string, cols: number): string[] {
  const words = sanitizeEscposText(text)
    .split(' ')
    .filter(Boolean)
    .flatMap((w) => w.match(new RegExp(`.{1,${cols}}`, 'g')) ?? []);
  const out: string[] = [];
  let line = '';
  for (const w of words) {
    if (line && line.length + 1 + w.length > cols) {
      out.push(line);
      line = w;
    } else line = line ? line + ' ' + w : w;
  }
  if (line) out.push(line);
  return out;
}

/** Left text and right text on one line, the left cut short if needed. */
export function columns(left: string, right: string, cols: number): string {
  const l = sanitizeEscposText(left);
  const r = sanitizeEscposText(right);
  const room = Math.max(1, cols - r.length - 1);
  const cut = l.length > room ? l.slice(0, room) : l;
  return cut + ' '.repeat(Math.max(1, cols - cut.length - r.length)) + r;
}

export function invoiceSlip(v: InvoiceView, cols: Cols): Line[] {
  const credit = v.title === 'credit_note';
  const supply = v.title === 'bill_of_supply';
  const s = v.seller;
  const noTax = v.taxFree;
  const hr = { t: '-'.repeat(cols) };
  const out: Line[] = [];
  const centre = (t: string | null | undefined, bold = false) => {
    if (t)
      for (const p of wrap(t, cols)) out.push({ t: p, center: true, bold });
  };
  const text = (t: string) => {
    for (const p of wrap(t, cols)) out.push({ t: p });
  };
  const pair = (l: string, r: string, bold = false) =>
    out.push({ t: columns(l, r, cols), bold });

  centre(s.legalName, true);
  if (s.store !== s.legalName) centre(s.store);
  centre(s.address);
  centre(s.city);
  if (s.gstin) centre('GSTIN ' + s.gstin);
  if (s.stateCode) centre('State code ' + s.stateCode);
  out.push(hr);
  centre(
    (credit ? 'CREDIT NOTE' : supply ? 'BILL OF SUPPLY' : 'TAX INVOICE') +
      (v.duplicate ? ' - DUPLICATE' : ''),
    true,
  );
  pair(credit ? 'Note no.' : supply ? 'Bill no.' : 'Invoice no.', v.no);
  pair('Date', v.date + (v.time ? ' ' + v.time : ''));
  if (v.refNo) pair(credit ? 'Against invoice' : 'Refers to', v.refNo);
  const customer = [v.customer.name, v.customer.phone]
    .filter(Boolean)
    .join(' ');
  if (customer) text('Customer: ' + customer);
  out.push(hr);
  for (const l of v.lines) {
    for (const p of wrap(l.name, cols)) out.push({ t: p, bold: true });
    pair(
      `  HSN ${l.hsn}` + (noTax ? '' : ` GST ${l.ratePct}%`),
      l.discount ? 'less ' + money(l.discount) : '',
    );
    pair(`  ${l.qty} x ${money(l.price)}`, money(l.amount));
  }
  out.push(hr);
  const interstate = v.totals.igst !== 0;
  if (!noTax)
    for (const t of v.taxes) {
      pair(`GST ${t.ratePct}% on`, money(t.taxable));
      if (interstate) pair('  IGST', money(t.igst));
      else {
        pair('  CGST', money(t.cgst));
        pair('  SGST', money(t.sgst));
      }
    }
  out.push(hr);
  pair('Pieces', v.totals.pieces);
  if (v.totals.discount) pair('Discount', money(v.totals.discount));
  if (!noTax) pair('Taxable value', money(v.totals.taxable));
  if (noTax) {
    /* no tax lines on a bill of supply */
  } else if (interstate) pair('IGST', money(v.totals.igst));
  else {
    pair('CGST', money(v.totals.cgst));
    pair('SGST', money(v.totals.sgst));
  }
  if (v.totals.roundOff) pair('Rounding', money(v.totals.roundOff));
  pair(credit ? 'REFUND Rs.' : 'TOTAL Rs.', money(v.totals.payable), true);
  text(v.words);
  if (v.tenders.length)
    text(
      v.tenders
        .map((t) => `${MODE[t.mode] ?? t.mode} ${money(t.amount)}`)
        .join(', '),
    );
  if (v.offline) text('Billed with no internet on this counter.');
  if (v.contact)
    text('To see, correct or erase your mobile number, contact: ' + v.contact);
  if (v.declaration) text(v.declaration);
  out.push(hr);
  centre(
    (noTax ? '' : 'Prices include GST. ') +
      'This is a computer-generated ' +
      (credit ? 'credit note.' : supply ? 'bill.' : 'invoice.'),
  );
  return out;
}

export function invoiceBytes(v: InvoiceView, cols: Cols) {
  return escpos(invoiceSlip(v, cols), {
    cols,
    cut: 'partial',
    feedMm: 18,
    sanitize: true,
  });
}

export type CounterPrinter = {
  to: PrintTo;
  /** QZ Tray printer name. */
  printer: string;
  /** Print each bill as soon as it is saved. */
  auto: boolean;
};

/** Sends the bill to the counter's printer; the browser box for 'browser'. */
export async function printInvoice(
  v: InvoiceView,
  p: CounterPrinter,
  cols: Cols,
) {
  if (p.to === 'browser') {
    window.print();
    return;
  }
  const bytes = invoiceBytes(v, cols);
  const job =
    (v.title === 'credit_note'
      ? 'Credit note '
      : v.title === 'bill_of_supply'
        ? 'Bill '
        : 'Invoice ') + v.no;
  if (p.to === 'qz') await printQzRaw(p.printer, bytes, job);
  else await printWebSerialRaw(bytes);
}

/** A short made-up bill for checking the printer, width and cutter. */
export function testInvoice(): InvoiceView {
  return invoiceView({
    seller: {
      legalName: 'Printer test',
      address: null,
      gstin: null,
      stateCode: null,
      store: 'Printer test',
      city: null,
    },
    no: 'TEST',
    date: new Date().toISOString().slice(0, 10),
    customer: { phone: null, name: null },
    lines: [
      {
        name: 'Test item, not a sale',
        hsn: '6109',
        qty: 1000,
        price: 10500,
        discount: 0,
        taxable: 10000,
        rate: 500,
        cgst: 250,
        sgst: 250,
        igst: 0,
      },
    ],
    roundOff: 0,
    payable: 10500,
    tenders: [],
  });
}

/** Printer messages for failures the counter can act on. */
export function printFailure(e: unknown) {
  const m = e instanceof Error ? e.message : '';
  if (/qz/i.test(m)) return 'qz';
  if (/serial|usb|port/i.test(m)) return 'serial';
  return 'other';
}
