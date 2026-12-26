import { mulDiv } from './units';

// The government e-invoice for a B2B tax invoice, in the IRP's JSON schema
// (version 1.1). A GST provider (GSP) sends this to the Invoice Registration
// Portal, which signs it and returns an IRN. Until a provider is connected the
// same file can be uploaded on the e-invoice portal by hand. Pure: the API
// builds the input from a saved invoice; nothing here talks to a portal.
//
// Units in: paise, milli-units, basis points. Units out: rupees with two
// decimals, quantities with three, rates in percent, as the schema asks.

export interface EinvoiceParty {
  legalName: string;
  gstin: string | null;
  stateCode: string;
  address: string | null;
  city: string | null;
  pin: string | null;
}

export interface EinvoiceLineIn {
  lineNo: number;
  description: string;
  hsn: string;
  /** Milli-units. */
  qty: number;
  /** Price of one unit before discount, in paise. */
  rate: number;
  taxable: number;
  /** Basis points (1200 = 12%). */
  taxBp: number;
  cgst: number;
  sgst: number;
  igst: number;
}

export interface EinvoiceIn {
  kind: 'goods' | 'service';
  docNo: string;
  /** ISO date, yyyy-mm-dd. */
  docDate: string;
  placeOfSupply: string;
  seller: EinvoiceParty;
  buyer: EinvoiceParty;
  lines: EinvoiceLineIn[];
  taxable: number;
  cgst: number;
  sgst: number;
  igst: number;
  roundOff: number;
  total: number;
}

/** One reason the invoice can't be registered yet, with the field to fix. */
export interface EinvoiceProblem {
  code: string;
  party?: 'seller' | 'buyer';
  line?: number;
}

const rupees = (paise: number) => Math.round(paise) / 100;
const pieces = (milli: number) => milli / 1000;
const pct = (bp: number) => bp / 100;

/** The schema's address fields: two lines of at most 100 characters. */
function lines100(address: string) {
  const flat = address.replace(/\s+/g, ' ').trim();
  return {
    Addr1: flat.slice(0, 100),
    ...(flat.length > 100 ? { Addr2: flat.slice(100, 200) } : {}),
  };
}

function party(p: EinvoiceParty) {
  return {
    Gstin: p.gstin ?? '',
    LglNm: p.legalName.slice(0, 100),
    ...lines100(p.address ?? ''),
    Loc: (p.city ?? '').slice(0, 50),
    Pin: p.pin ? Number(p.pin) : 0,
    Stcd: p.stateCode,
  };
}

function check(p: EinvoiceParty, who: 'seller' | 'buyer') {
  const out: EinvoiceProblem[] = [];
  if (!p.gstin) out.push({ code: 'GSTIN_MISSING', party: who });
  if (!p.address?.trim()) out.push({ code: 'ADDRESS_MISSING', party: who });
  if (!p.city || p.city.trim().length < 3)
    out.push({ code: 'CITY_MISSING', party: who });
  if (!p.pin || !/^[1-9][0-9]{5}$/.test(p.pin))
    out.push({ code: 'PIN_MISSING', party: who });
  return out;
}

/** dd/mm/yyyy, the only date form the schema accepts. */
export function einvoiceDate(iso: string) {
  const [y, m, d] = iso.slice(0, 10).split('-');
  return `${d}/${m}/${y}`;
}

export function buildEinvoice(x: EinvoiceIn) {
  const problems = [...check(x.seller, 'seller'), ...check(x.buyer, 'buyer')];
  if (x.seller.gstin && x.seller.gstin === x.buyer.gstin)
    problems.push({ code: 'SAME_GSTIN' });
  if (!x.lines.length) problems.push({ code: 'NO_LINES' });
  const service = x.kind === 'service';

  const items = x.lines.map((l, i) => {
    // Gross is quantity times unit price; whatever the taxable value is
    // short of it is the discount, so AssAmt = TotAmt - Discount holds.
    const gross = service ? l.taxable : mulDiv(l.qty, l.rate, 1000);
    const discount = Math.max(0, gross - l.taxable);
    if (gross < l.taxable)
      problems.push({ code: 'LINE_TOTAL', line: l.lineNo });
    const isServc = service || l.hsn.startsWith('99');
    return {
      SlNo: String(i + 1),
      PrdDesc: l.description.slice(0, 300),
      IsServc: isServc ? 'Y' : 'N',
      HsnCd: l.hsn,
      ...(isServc
        ? {}
        : { Qty: pieces(l.qty), Unit: 'PCS', UnitPrice: rupees(l.rate) }),
      TotAmt: rupees(gross),
      Discount: rupees(discount),
      AssAmt: rupees(l.taxable),
      GstRt: pct(l.taxBp),
      IgstAmt: rupees(l.igst),
      CgstAmt: rupees(l.cgst),
      SgstAmt: rupees(l.sgst),
      TotItemVal: rupees(l.taxable + l.cgst + l.sgst + l.igst),
    };
  });

  const sum = (k: 'taxable' | 'cgst' | 'sgst' | 'igst') =>
    x.lines.reduce((n, l) => n + l[k], 0);
  for (const k of ['taxable', 'cgst', 'sgst', 'igst'] as const)
    if (sum(k) !== x[k]) problems.push({ code: 'TOTALS_MISMATCH' });

  const payload = {
    Version: '1.1',
    TranDtls: { TaxSch: 'GST', SupTyp: 'B2B', RegRev: 'N', IgstOnIntra: 'N' },
    DocDtls: { Typ: 'INV', No: x.docNo, Dt: einvoiceDate(x.docDate) },
    SellerDtls: party(x.seller),
    BuyerDtls: { ...party(x.buyer), Pos: x.placeOfSupply },
    ItemList: items,
    ValDtls: {
      AssVal: rupees(x.taxable),
      CgstVal: rupees(x.cgst),
      SgstVal: rupees(x.sgst),
      IgstVal: rupees(x.igst),
      RndOffAmt: rupees(x.roundOff),
      TotInvVal: rupees(x.total),
    },
  };
  // A repeated code adds nothing for the person fixing it.
  const seen = new Set<string>();
  const unique = problems.filter((p) => {
    const k = `${p.code}:${p.party ?? ''}:${p.line ?? ''}`;
    return seen.has(k) ? false : (seen.add(k), true);
  });
  return { payload, problems: unique };
}
