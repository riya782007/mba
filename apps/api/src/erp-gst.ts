import type { ErpCommand } from '@mba/contracts';
import {
  b2clThreshold,
  gstr1Section,
  reconcile2B,
  setOff,
} from '@mba/erp-core';
import { sql } from 'drizzle-orm';

import { fail } from './billing-book';
import { type Ctx, rows } from './erp-stock';

// ERP E5 GST returns from the books: GSTR-1 tables (B2B, B2C large, B2C
// small, credit notes, HSN summary split B2B/B2C, document summary), the
// GSTR-3B summary with the legal credit set-off, and the GSTR-2B
// reconciliation of purchase invoices against the portal download. Filing
// itself happens on the GST portal (or through a GSP once connected).

type Cmd<A extends ErpCommand['action']> = Extract<ErpCommand, { action: A }>;
type Tax = { taxable: number; igst: number; cgst: number; sgst: number };
const zero = (): Tax => ({ taxable: 0, igst: 0, cgst: 0, sgst: 0 });
const add = <T extends Tax>(a: T, b: Tax, sign = 1): T => {
  a.taxable += sign * b.taxable;
  a.igst += sign * b.igst;
  a.cgst += sign * b.cgst;
  a.sgst += sign * b.sgst;
  return a;
};
const num = (r: Record<string, unknown>): Tax => ({
  taxable: Number(r.taxable ?? 0),
  igst: Number(r.igst ?? 0),
  cgst: Number(r.cgst ?? 0),
  sgst: Number(r.sgst ?? 0),
});

function period(month: string) {
  const from = month + '-01';
  const d = new Date(from + 'T00:00:00Z');
  d.setUTCMonth(d.getUTCMonth() + 1);
  d.setUTCDate(0);
  return { from, to: d.toISOString().slice(0, 10) };
}

async function unitOf(c: Ctx, unit: string) {
  const u = (
    await rows<{ state: string; gstin: string | null }>(
      c.tx,
      sql`select state_code state,gstin from erp_org_unit where id=${unit}`,
    )
  )[0];
  if (!u) fail('UNIT_NOT_FOUND', 404);
  return u;
}

type Doc = {
  id: string;
  no: string;
  date: string;
  value: number;
  pos: string;
  gstin: string | null;
  name: string;
  rates: (Tax & { rate: number })[];
};

async function outward(c: Ctx, unit: string, from: string, to: string) {
  const heads = await rows<Record<string, string | null>>(
    c.tx,
    sql`select i.id,i.doc_no no,i.doc_date::text date,i.total value,i.place_of_supply pos,cu.gstin,cu.name from erp_sales_invoice i join erp_customer cu on cu.id=i.customer_id where i.ou_id=${unit} and i.doc_date between ${from}::date and ${to}::date order by i.doc_date,i.doc_no`,
  );
  const rates = await rows<Record<string, string>>(
    c.tx,
    sql`select l.invoice_id id,l.tax_bp rate,sum(l.taxable) taxable,sum(l.igst) igst,sum(l.cgst) cgst,sum(l.sgst) sgst from erp_sales_invoice_line l join erp_sales_invoice i on i.id=l.invoice_id where i.ou_id=${unit} and i.doc_date between ${from}::date and ${to}::date group by 1,2 order by 2`,
  );
  const notes = await rows<Record<string, string | null>>(
    c.tx,
    sql`select r.id,r.doc_no no,r.doc_date::text date,r.total value,i.place_of_supply pos,cu.gstin,cu.name,i.doc_no "invoiceNo",i.total "invoiceValue",i.doc_date::text "invoiceDate" from erp_sales_return r join erp_sales_invoice i on i.id=r.invoice_id join erp_customer cu on cu.id=r.customer_id where r.ou_id=${unit} and r.doc_date between ${from}::date and ${to}::date order by r.doc_date,r.doc_no`,
  );
  const noteRates = await rows<Record<string, string>>(
    c.tx,
    sql`select rl.return_id id,l.tax_bp rate,sum(rl.taxable) taxable,sum(rl.igst) igst,sum(rl.cgst) cgst,sum(rl.sgst) sgst from erp_sales_return_line rl join erp_sales_invoice_line l on l.id=rl.invoice_line_id join erp_sales_return r on r.id=rl.return_id where r.ou_id=${unit} and r.doc_date between ${from}::date and ${to}::date group by 1,2 order by 2`,
  );
  const pos = await rows<Record<string, string>>(
    c.tx,
    sql`select l.rate,sum(l.taxable) taxable,sum(l.igst) igst,sum(l.cgst) cgst,sum(l.sgst) sgst from erp_bill_line l join erp_bill b on b.id=l.bill_id where b.ou_id=${unit} and b.bill_date between ${from}::date and ${to}::date group by 1 order by 1`,
  );
  const group = (
    list: Record<string, string | null>[],
    r: Record<string, string>[],
  ): (Doc & Record<string, unknown>)[] =>
    list.map((h) => ({
      ...h,
      id: h.id as string,
      no: h.no as string,
      date: h.date as string,
      value: Number(h.value),
      pos: h.pos as string,
      gstin: h.gstin ?? null,
      name: h.name as string,
      rates: r
        .filter((x) => x.id === h.id)
        .map((x) => ({ rate: Number(x.rate), ...num(x) })),
    }));
  return {
    invoices: group(heads, rates),
    notes: group(notes, noteRates),
    pos: pos.map((x) => ({ rate: Number(x.rate), ...num(x) })),
  };
}

export async function gstr1(c: Ctx, x: Cmd<'gstr1'>) {
  const u = await unitOf(c, x.unit);
  const { from, to } = period(x.month);
  const { invoices, notes, pos } = await outward(c, x.unit, from, to);
  const section = (d: Doc) =>
    gstr1Section({
      gstin: d.gstin,
      interState: d.pos !== u.state,
      invoiceValue: Math.max(d.value, 0),
      date: d.date,
    });
  const b2b = invoices.filter((d) => section(d) === 'b2b');
  const b2cl = invoices.filter((d) => section(d) === 'b2cl');
  // B2C small: summary by place of supply and rate, net of small credit notes.
  const small = new Map<string, Tax & { pos: string; rate: number }>();
  const put = (p: string, r: Tax & { rate: number }, sign = 1) => {
    const k = p + '|' + r.rate;
    const cur = small.get(k) ?? { pos: p, rate: r.rate, ...zero() };
    small.set(k, add(cur, r, sign));
  };
  for (const d of invoices.filter((d) => section(d) === 'b2cs'))
    for (const r of d.rates) put(d.pos, r);
  for (const r of pos) put(u.state, r);
  const cdnr = notes.filter((n) => n.gstin);
  const cdnur: typeof notes = [];
  for (const n of notes.filter((n) => !n.gstin)) {
    // A credit note on a B2C large invoice is reported note-wise (9B); others
    // reduce the B2C small summary.
    const big =
      n.pos !== u.state &&
      Number(n.invoiceValue) > b2clThreshold(String(n.invoiceDate));
    if (big) cdnur.push(n);
    else for (const r of n.rates) put(n.pos, r, -1);
  }

  // HSN summary, split into B2B and B2C (Table 12).
  const hsn = await rows<Record<string, string>>(
    c.tx,
    sql`select tab,hsn,rate,sum(qty)::bigint qty,sum(taxable)::bigint taxable,sum(igst)::bigint igst,sum(cgst)::bigint cgst,sum(sgst)::bigint sgst from (
      select case when cu.gstin is null then 'b2c' else 'b2b' end tab,l.hsn,l.tax_bp rate,l.qty,l.taxable,l.igst,l.cgst,l.sgst from erp_sales_invoice_line l join erp_sales_invoice i on i.id=l.invoice_id join erp_customer cu on cu.id=i.customer_id where i.ou_id=${x.unit} and i.doc_date between ${from}::date and ${to}::date
      union all
      select case when cu.gstin is null then 'b2c' else 'b2b' end,l.hsn,l.tax_bp,-rl.qty,-rl.taxable,-rl.igst,-rl.cgst,-rl.sgst from erp_sales_return_line rl join erp_sales_invoice_line l on l.id=rl.invoice_line_id join erp_sales_return r on r.id=rl.return_id join erp_customer cu on cu.id=r.customer_id where r.ou_id=${x.unit} and r.doc_date between ${from}::date and ${to}::date
      union all
      select 'b2c',s.hsn,l.rate,l.qty,l.taxable,l.igst,l.cgst,l.sgst from erp_bill_line l join erp_bill b on b.id=l.bill_id join erp_item i on i.id=l.item_id join erp_style s on s.id=i.style_id where b.ou_id=${x.unit} and b.bill_date between ${from}::date and ${to}::date
    ) t group by 1,2,3 order by 1,2,3`,
  );
  const docs = await rows(
    c.tx,
    // One row per number series: each offline counter numbers its own bills.
    sql`select kind,min(no) "from",max(no) "to",count(*)::int total from (
      select case kind when 'goods' then 'Invoices for outward supply' else 'Invoices for services' end kind,doc_no no,'' series from erp_sales_invoice where ou_id=${x.unit} and doc_date between ${from}::date and ${to}::date
      union all select case when payable<0 then 'Credit notes (store refunds)' else 'Invoices for outward supply (store bills)' end,doc_no,coalesce(counter_id::text,'') from erp_bill where ou_id=${x.unit} and bill_date between ${from}::date and ${to}::date
      union all select 'Credit notes',doc_no,'' from erp_sales_return where ou_id=${x.unit} and doc_date between ${from}::date and ${to}::date
    ) d group by kind,series order by kind,min(no)`,
  );
  const sum = (list: Tax[]) => list.reduce((a, r) => add(a, r), zero());
  const total = add(
    add(
      add(sum(b2b.flatMap((d) => d.rates)), sum(b2cl.flatMap((d) => d.rates))),
      sum([...small.values()]),
    ),
    sum([...cdnr, ...cdnur].flatMap((d) => d.rates)),
    -1,
  );
  return {
    gstin: u.gstin,
    period: { from, to },
    b2b,
    b2cl,
    b2cs: [...small.values()].filter(
      (r) => r.taxable || r.igst || r.cgst || r.sgst,
    ),
    cdnr,
    cdnur,
    hsn: hsn.map((h) => ({
      tab: h.tab,
      hsn: h.hsn,
      rate: Number(h.rate),
      qty: Number(h.qty) / 1000,
      ...num(h),
    })),
    docs,
    total,
  };
}

export async function gstr3b(c: Ctx, x: Cmd<'gstr3b'>) {
  await unitOf(c, x.unit);
  const { from, to } = period(x.month);
  const { invoices, notes, pos } = await outward(c, x.unit, from, to);
  const out = zero();
  for (const d of invoices) for (const r of d.rates) add(out, r);
  for (const r of pos) add(out, r);
  for (const d of notes) for (const r of d.rates) add(out, r, -1);
  const itc = num(
    (
      await rows<Record<string, string>>(
        c.tx,
        sql`select coalesce(sum(taxable),0) taxable,coalesce(sum(igst),0) igst,coalesce(sum(cgst),0) cgst,coalesce(sum(sgst),0) sgst from erp_purchase_invoice where ou_id=${x.unit} and doc_date between ${from}::date and ${to}::date`,
      )
    )[0] ?? {},
  );
  const liability = {
    igst: Math.max(out.igst, 0),
    cgst: Math.max(out.cgst, 0),
    sgst: Math.max(out.sgst, 0),
  };
  return {
    period: { from, to },
    outward: out,
    itc,
    ...setOff(liability, { igst: itc.igst, cgst: itc.cgst, sgst: itc.sgst }),
  };
}

export async function recon2b(c: Ctx, x: Cmd<'recon2b'>) {
  await unitOf(c, x.unit);
  const { from, to } = period(x.month);
  const books = await rows<Record<string, string>>(
    c.tx,
    sql`select v.gstin,p.vendor_invoice_no number,p.taxable,(p.cgst+p.sgst+p.igst) tax,v.name vendor,p.doc_no "docNo" from erp_purchase_invoice p join erp_vendor v on v.id=p.vendor_id where p.ou_id=${x.unit} and v.gstin is not null and p.vendor_invoice_date between ${from}::date and ${to}::date`,
  );
  // Keep a reference to the originating book row even for repeated supplier
  // numbers. A GSTIN and invoice number alone may identify multiple records.
  const invoices = books.map((b) => ({
    gstin: b.gstin as string,
    number: b.number as string,
    taxable: Number(b.taxable),
    tax: Number(b.tax),
  }));
  const meta = new Map(invoices.map((invoice, i) => [invoice, books[i]]));
  const result = reconcile2B(invoices, x.portal);
  const count = (s: string) => result.filter((r) => r.status === s).length;
  return {
    period: { from, to },
    rows: result.map((r) => ({
      ...r,
      vendor: r.book ? meta.get(r.book)?.vendor : null,
      docNo: r.book ? meta.get(r.book)?.docNo : null,
    })),
    summary: {
      match: count('match'),
      ambiguous: count('ambiguous'),
      creditReview: count('credit_review'),
      valueMismatch: count('value_mismatch'),
      invoiceMismatch: count('invoice_mismatch'),
      onlyInBooks: count('only_in_books'),
      onlyInPortal: count('only_in_portal'),
    },
  };
}
