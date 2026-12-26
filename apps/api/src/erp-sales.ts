import type { ErpCommand } from '@mba/contracts';
import {
  buildEinvoice,
  creditCheck,
  ewbRequired,
  exclusiveLine,
  findConflicts,
  parseGstin,
  priceFor,
  type PriceRule,
  returnShare,
  roundBill,
} from '@mba/erp-core';
import { sql } from 'drizzle-orm';
import { v7 } from 'uuid';

import { fail } from './billing-book';
import { cr, financeReady, post } from './erp-finance';
import { salesRules, unitScheme } from './erp-gst-rates';
import {
  type Ctx,
  docNo,
  guard,
  issue,
  outbox,
  periodOpen,
  receive,
  rows,
  site as siteIn,
} from './erp-stock';

// ERP E4 sales and distribution: customers and credit control, B2B price
// lists, sales order -> pick list -> delivery challan -> GST invoice, service
// invoices, customer receipts and credit notes. Stock moves at the challan;
// the invoice is the GST document and the receivable.

type Cmd<A extends ErpCommand['action']> = Extract<ErpCommand, { action: A }>;
const conflict = (): never => fail('VERSION_CONFLICT', 409);
const ids = (list: string[]) =>
  sql.join(
    list.map((x) => sql`${x}::uuid`),
    sql`,`,
  );

async function unitState(c: Ctx, unit: string) {
  const u = (
    await rows<{ state: string }>(
      c.tx,
      sql`select state_code state from erp_org_unit where id=${unit}`,
    )
  )[0];
  if (!u) fail('UNIT_NOT_FOUND', 404);
  return u.state;
}

async function customerRow(c: Ctx, id: string) {
  const r = (
    await rows<{
      state: string;
      active: boolean;
      limit: string | null;
      days: number;
      list: string | null;
    }>(
      c.tx,
      sql`select state_code state,active,credit_limit "limit",credit_days days,price_list_id list from erp_customer where id=${id}`,
    )
  )[0];
  if (!r) fail('CUSTOMER_NOT_FOUND', 404);
  if (!r.active) fail('CUSTOMER_INACTIVE');
  return r;
}

// What the customer owes now (receivable sub-ledger, or invoices less
// receipts and returns before finance is switched on).
async function outstanding(c: Ctx, customer: string) {
  const r = (
    await rows<{ v: string }>(
      c.tx,
      (await financeReady(c))
        ? sql`select coalesce(sum(l.debit-l.credit),0)::bigint::text v from erp_journal_line l join erp_account a on a.id=l.account_id where a.system_key='CUSTOMER_RECEIVABLE' and l.customer_id=${customer}`
        : sql`select (coalesce((select sum(total) from erp_sales_invoice where customer_id=${customer}),0)-coalesce((select sum(total) from erp_sales_return where customer_id=${customer}),0)-coalesce((select sum(amount) from erp_receipt where customer_id=${customer}),0))::bigint::text v`,
    )
  )[0];
  return Number(r?.v ?? 0);
}

// ---- Masters ----------------------------------------------------------------------

export async function customer(c: Ctx, x: Cmd<'customer'>) {
  let gstin: string | null = null,
    state = x.stateCode;
  if (x.gstin) {
    const p = guard(() => parseGstin(x.gstin as string));
    gstin = p.gstin;
    if (state && state !== p.state) fail('GSTIN_STATE_MISMATCH');
    state = p.state;
  }
  if (!state) fail('STATE_REQUIRED');
  const list = x.priceList ?? null;
  if (!x.id) {
    const id = v7();
    await c.tx.execute(
      sql`insert into erp_customer(id,org_id,created_by,updated_by,code,name,gstin,state_code,credit_limit,credit_days,price_list_id,phone,address,city,pin,active)values(${id},${c.org},${c.user},${c.user},${x.code},${x.name},${gstin},${state},${x.creditLimit},${x.creditDays},${list},${x.phone ?? null},${x.address ?? null},${x.city ?? null},${x.pin ?? null},${x.active})`,
    );
    return { id };
  }
  const now = (
    await rows<{ code: string }>(
      c.tx,
      sql`select code from erp_customer where id=${x.id}`,
    )
  )[0];
  if (!now) fail('NOT_FOUND', 404);
  if (now.code !== x.code) fail('IMMUTABLE_FIELD');
  // Credit limits are a control: only the owner or an admin may change them,
  // which the controller already enforces for this action.
  const done = await c.tx.execute(
    sql`update erp_customer set name=${x.name},gstin=${gstin},state_code=${state},credit_limit=${x.creditLimit},credit_days=${x.creditDays},price_list_id=${list},phone=${x.phone ?? null},address=${x.address ?? null},city=${x.city ?? null},pin=${x.pin ?? null},active=${x.active},version=version+1,updated_at=now(),updated_by=${c.user} where id=${x.id} and version=${x.version ?? 0}`,
  );
  if (!done.rowCount) conflict();
  return { id: x.id };
}

export async function customers(c: Ctx, x: Cmd<'customers'>) {
  const list = await rows<Record<string, unknown>>(
    c.tx,
    sql`select c.id,c.code,c.name,c.gstin,c.state_code "stateCode",c.credit_limit "creditLimit",c.credit_days "creditDays",c.price_list_id "priceList",c.phone,c.address,c.city,c.pin,c.active,c.version from erp_customer c where (${x.q}='' or c.code ilike ${'%' + x.q + '%'} or c.name ilike ${'%' + x.q + '%'}) order by c.code limit 200`,
  );
  for (const r of list) r.outstanding = await outstanding(c, r.id as string);
  return { customers: list };
}

export async function priceList(c: Ctx, x: Cmd<'priceList'>) {
  const rules = x.rules as PriceRule[];
  if (new Set(rules.map((r) => r.id)).size !== rules.length)
    fail('DUPLICATE_RULE');
  const clash = findConflicts(rules);
  if (clash.length) fail('PRICE_RULES_CONFLICT');
  if (!x.id) {
    const id = v7();
    await c.tx.execute(
      sql`insert into erp_price_list(id,org_id,created_by,updated_by,code,name,rules)values(${id},${c.org},${c.user},${c.user},${x.code},${x.name},${JSON.stringify(rules)}::jsonb)`,
    );
    return { id };
  }
  const done = await c.tx.execute(
    sql`update erp_price_list set name=${x.name},rules=${JSON.stringify(rules)}::jsonb,version=version+1,updated_at=now(),updated_by=${c.user} where id=${x.id} and code=${x.code} and version=${x.version ?? 0}`,
  );
  if (!done.rowCount) conflict();
  return { id: x.id };
}

export async function priceLists(c: Ctx) {
  return {
    priceLists: await rows(
      c.tx,
      sql`select id,code,name,rules,version from erp_price_list order by code`,
    ),
  };
}

// ---- Sales order (credit hold) ----------------------------------------------------

export async function so(c: Ctx, x: Cmd<'so'>) {
  await siteIn(c, x.site, x.unit);
  const cust = await customerRow(c, x.customer);
  const supplier = await unitState(c, x.unit);
  const taxRules = await salesRules(c, x.unit);
  const items = await rows<{
    id: string;
    hsn: string;
    rsp: string;
    wsp: string;
    style: string;
    category: string | null;
    brand: string | null;
    active: boolean;
  }>(
    c.tx,
    sql`select i.id,s.hsn,i.rsp,i.wsp,s.code style,s.category,s.brand,i.active and s.active active from erp_item i join erp_style s on s.id=i.style_id where i.id in (${ids(x.lines.map((l) => l.item))})`,
  );
  const byId = new Map(items.map((i) => [i.id, i]));
  const rules = cust.list
    ? ((
        await rows<{ rules: PriceRule[] }>(
          c.tx,
          sql`select rules from erp_price_list where id=${cust.list}`,
        )
      )[0]?.rules ?? [])
    : [];
  const priced = x.lines.map((l) => {
    const it = byId.get(l.item);
    if (!it) fail('ITEM_NOT_FOUND', 404);
    if (!it.active) fail('ITEM_INACTIVE');
    const auto = guard(() =>
      priceFor(
        {
          rsp: Number(it.rsp),
          wsp: Number(it.wsp),
          attrs: Object.fromEntries(
            Object.entries({
              style: it.style,
              category: it.category,
              brand: it.brand,
            }).filter(([, v]) => v),
          ) as Record<string, string>,
        },
        x.date,
        rules,
      ),
    );
    const rate = l.rate ?? auto.rate;
    const line = guard(() =>
      exclusiveLine(
        {
          hsn: it.hsn,
          rate,
          qty: l.qty,
          discountBp: l.discountBp,
          date: x.date,
          supplierState: supplier,
          placeOfSupply: cust.state,
        },
        taxRules,
      ),
    );
    return {
      ...l,
      rate,
      rule: l.rate === undefined ? auto.rule : 'manual',
      value: line.taxable + line.cgst + line.sgst + line.igst,
    };
  });
  const value = priced.reduce((a, l) => a + l.value, 0);
  await c.tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(${'erp-customer:' + x.customer},0))`,
  );
  const open = Number(
    (
      await rows<{ v: string }>(
        c.tx,
        sql`select coalesce(sum(s.value*r.rem/nullif(r.tot,0)),0)::bigint::text v from erp_so s join (select so_id,sum(qty-qty_dispatched) rem,sum(qty) tot from erp_so_line group by so_id) r on r.so_id=s.id where s.customer_id=${x.customer} and s.status in ('open','held')`,
      )
    )[0]?.v ?? 0,
  );
  const credit = creditCheck(
    cust.limit === null ? null : Number(cust.limit),
    await outstanding(c, x.customer),
    open,
    value,
  );
  const id = v7(),
    no = await docNo(c, x.unit, 'sales_order', x.date);
  await c.tx.execute(
    sql`insert into erp_so(id,org_id,created_by,updated_by,ou_id,site_id,customer_id,doc_no,doc_date,status,value)values(${id},${c.org},${c.user},${c.user},${x.unit},${x.site},${x.customer},${no},${x.date},${credit.hold ? 'held' : 'open'},${value})`,
  );
  let n = 0;
  for (const l of priced)
    await c.tx.execute(
      sql`insert into erp_so_line(id,org_id,so_id,line_no,item_id,qty,rate,discount_bp,rule)values(${v7()},${c.org},${id},${++n},${l.item},${l.qty},${l.rate},${l.discountBp},${l.rule})`,
    );
  return {
    id,
    docNo: no,
    value,
    status: credit.hold ? 'held' : 'open',
    exposure: credit.exposure,
  };
}

async function soFor(c: Ctx, id: string, version?: number) {
  const s = (
    await rows<{
      status: string;
      version: number;
      ou: string;
      site: string;
      customer: string;
      no: string;
    }>(
      c.tx,
      sql`select status,version,ou_id ou,site_id site,customer_id customer,doc_no no from erp_so where id=${id} for update`,
    )
  )[0];
  if (!s) fail('SO_NOT_FOUND', 404);
  if (version !== undefined && s.version !== version) conflict();
  return s;
}

// Releasing a credit hold is a control: owner or admin only (controller),
// recorded with who released it.
export async function soRelease(c: Ctx, x: Cmd<'soRelease'>) {
  const s = await soFor(c, x.so, x.version);
  if (s.status !== 'held') fail('SO_NOT_HELD', 409);
  await c.tx.execute(
    sql`update erp_so set status='open',released_by=${c.user},version=version+1,updated_at=now(),updated_by=${c.user} where id=${x.so}`,
  );
  return { id: x.so };
}

export async function soCancel(c: Ctx, x: Cmd<'soCancel'>) {
  const s = await soFor(c, x.so, x.version);
  if (s.status === 'closed' || s.status === 'cancelled')
    fail('SO_NOT_OPEN', 409);
  const sent = Number(
    (
      await rows<{ n: string }>(
        c.tx,
        sql`select coalesce(sum(qty_dispatched),0)::text n from erp_so_line where so_id=${x.so}`,
      )
    )[0]?.n ?? 0,
  );
  // Partly dispatched orders close: what was sent stays sent.
  await c.tx.execute(
    sql`update erp_so set status=${sent ? 'closed' : 'cancelled'},version=version+1,updated_at=now(),updated_by=${c.user} where id=${x.so}`,
  );
  return { id: x.so };
}

// ---- Delivery challan: stock leaves at FIFO cost ----------------------------------

export async function challan(c: Ctx, x: Cmd<'challan'>) {
  const s = await soFor(c, x.so);
  if (s.status === 'held') fail('SO_ON_CREDIT_HOLD', 409);
  if (s.status !== 'open') fail('SO_NOT_OPEN', 409);
  await periodOpen(c, s.ou, x.date);
  await siteIn(c, s.site, s.ou);
  const soLines = await rows<{
    id: string;
    item: string;
    qty: string;
    sent: string;
  }>(
    c.tx,
    sql`select id,item_id item,qty,qty_dispatched sent from erp_so_line where so_id=${x.so}`,
  );
  const map = new Map(soLines.map((l) => [l.id, l]));
  if (new Set(x.lines.map((l) => l.soLine)).size !== x.lines.length)
    fail('DUPLICATE_LINE');
  for (const l of x.lines) {
    const o = map.get(l.soLine);
    if (!o) fail('SO_LINE_NOT_FOUND', 404);
    if (l.qty > Number(o.qty) - Number(o.sent)) fail('DISPATCH_EXCEEDS_ORDER');
  }
  const id = v7(),
    no = await docNo(c, s.ou, 'delivery_challan', x.date);
  const costs: number[] = [];
  for (const l of x.lines) {
    const o = map.get(l.soLine) as (typeof soLines)[number];
    costs.push(
      (
        await issue(c, {
          site: s.site,
          item: o.item,
          date: x.date,
          docType: 'sale',
          doc: id,
          qty: l.qty,
        })
      ).cost,
    );
  }
  const cost = costs.reduce((a, v) => a + v, 0);
  await c.tx.execute(
    sql`insert into erp_challan(id,org_id,created_by,ou_id,site_id,customer_id,so_id,doc_no,doc_date,cost)values(${id},${c.org},${c.user},${s.ou},${s.site},${s.customer},${x.so},${no},${x.date},${cost})`,
  );
  let n = 0;
  for (const [i, l] of x.lines.entries()) {
    const o = map.get(l.soLine) as (typeof soLines)[number];
    await c.tx.execute(
      sql`insert into erp_challan_line(id,org_id,challan_id,line_no,so_line_id,item_id,qty,cost)values(${v7()},${c.org},${id},${++n},${l.soLine},${o.item},${l.qty},${costs[i] ?? 0})`,
    );
    await c.tx.execute(
      sql`update erp_so_line set qty_dispatched=qty_dispatched+${l.qty} where id=${l.soLine}`,
    );
  }
  const left = Number(
    (
      await rows<{ n: string }>(
        c.tx,
        sql`select coalesce(sum(qty-qty_dispatched),0)::text n from erp_so_line where so_id=${x.so}`,
      )
    )[0]?.n ?? 0,
  );
  if (!left)
    await c.tx.execute(
      sql`update erp_so set status='closed',version=version+1,updated_at=now(),updated_by=${c.user} where id=${x.so}`,
    );
  await outbox(c, 'challan.posted', id, {
    unit: s.ou,
    site: s.site,
    date: x.date,
    cost,
    no,
  });
  return { id, docNo: no, cost };
}

// ---- GST invoices -----------------------------------------------------------------

export type InvLine = {
  challanLine: string | null;
  item: string | null;
  description: string | null;
  hsn: string;
  qty: number;
  rate: number;
  discountBp: number;
  cost: number;
  taxable: number;
  taxBp: number;
  cgst: number;
  sgst: number;
  igst: number;
};

export async function writeInvoice(
  c: Ctx,
  x: {
    unit: string;
    customer: string;
    date: string;
    kind: 'goods' | 'service';
    lines: InvLine[];
    challans?: string[];
  },
) {
  const cust = await customerRow(c, x.customer);
  const sum = (k: 'taxable' | 'cgst' | 'sgst' | 'igst') =>
    x.lines.reduce((a, l) => a + l[k], 0);
  const raw = sum('taxable') + sum('cgst') + sum('sgst') + sum('igst');
  const total = roundBill(raw, 'rupee');
  const due = new Date(Date.parse(x.date) + cust.days * 86_400_000)
    .toISOString()
    .slice(0, 10);
  const id = v7(),
    no = await docNo(
      c,
      x.unit,
      x.kind === 'goods' ? 'sales_invoice' : 'service_invoice',
      x.date,
    );
  const ewb = x.kind === 'goods' && ewbRequired(raw);
  await c.tx.execute(
    sql`insert into erp_sales_invoice(id,org_id,created_by,ou_id,customer_id,kind,doc_no,doc_date,due_date,place_of_supply,taxable,cgst,sgst,igst,round_off,total,ewb_required)values(${id},${c.org},${c.user},${x.unit},${x.customer},${x.kind},${no},${x.date},${due},${cust.state},${sum('taxable')},${sum('cgst')},${sum('sgst')},${sum('igst')},${total - raw},${total},${ewb})`,
  );
  let n = 0;
  for (const l of x.lines)
    await c.tx.execute(
      sql`insert into erp_sales_invoice_line(id,org_id,invoice_id,line_no,challan_line_id,item_id,description,hsn,qty,rate,discount_bp,taxable,tax_bp,cgst,sgst,igst,cost)values(${v7()},${c.org},${id},${++n},${l.challanLine},${l.item},${l.description},${l.hsn},${l.qty},${l.rate},${l.discountBp},${l.taxable},${l.taxBp},${l.cgst},${l.sgst},${l.igst},${l.cost})`,
    );
  if (x.challans?.length)
    await c.tx.execute(
      sql`update erp_challan set invoice_id=${id} where id in (${ids(x.challans)})`,
    );
  await outbox(c, 'invoice.posted', id, { unit: x.unit, date: x.date });
  return { id, docNo: no, total, dueDate: due, ewbRequired: ewb };
}

// One invoice for one or more challans of the same customer and entity; every
// dispatched line is billed at its order rate, once.
export async function salesInvoice(c: Ctx, x: Cmd<'salesInvoice'>) {
  const list = [...new Set(x.challans)].sort();
  for (const ch of list)
    await c.tx.execute(
      sql`select pg_advisory_xact_lock(hashtextextended(${'erp-challan:' + ch},0))`,
    );
  const found = await rows<{
    id: string;
    ou: string;
    customer: string;
    invoice: string | null;
    date: string;
  }>(
    c.tx,
    sql`select id,ou_id ou,customer_id customer,invoice_id invoice,doc_date::text date from erp_challan where id in (${ids(list)})`,
  );
  if (found.length !== list.length) fail('CHALLAN_NOT_FOUND', 404);
  if (found.some((f) => f.invoice)) fail('CHALLAN_ALREADY_INVOICED', 409);
  const [first] = found;
  if (!first) fail('CHALLAN_NOT_FOUND', 404);
  if (found.some((f) => f.customer !== first.customer || f.ou !== first.ou))
    fail('CHALLANS_MIXED');
  if (found.some((f) => f.date > x.date)) fail('INVOICE_BEFORE_CHALLAN');
  const cust = await customerRow(c, first.customer);
  const supplier = await unitState(c, first.ou);
  const taxRules = await salesRules(c, first.ou);
  const lines = await rows<{
    id: string;
    item: string;
    qty: string;
    cost: string;
    rate: string;
    disc: number;
    hsn: string;
  }>(
    c.tx,
    sql`select l.id,l.item_id item,l.qty,l.cost,o.rate,o.discount_bp disc,s.hsn from erp_challan_line l join erp_so_line o on o.id=l.so_line_id join erp_item i on i.id=l.item_id join erp_style s on s.id=i.style_id where l.challan_id in (${ids(list)}) order by l.challan_id,l.line_no`,
  );
  const inv: InvLine[] = lines.map((l) => {
    const t = guard(() =>
      exclusiveLine(
        {
          hsn: l.hsn,
          rate: Number(l.rate),
          qty: Number(l.qty),
          discountBp: l.disc,
          date: x.date,
          supplierState: supplier,
          placeOfSupply: cust.state,
        },
        taxRules,
      ),
    );
    return {
      challanLine: l.id,
      item: l.item,
      description: null,
      hsn: l.hsn,
      qty: Number(l.qty),
      rate: Number(l.rate),
      discountBp: l.disc,
      cost: Number(l.cost),
      ...t,
    };
  });
  return writeInvoice(c, {
    unit: first.ou,
    customer: first.customer,
    date: x.date,
    kind: 'goods',
    lines: inv,
    challans: list,
  });
}

export async function serviceInvoice(c: Ctx, x: Cmd<'serviceInvoice'>) {
  const cust = await customerRow(c, x.customer);
  const supplier = await unitState(c, x.unit);
  // A unit that may not collect GST bills services with no tax too.
  const charges = (await unitScheme(c, x.unit)) === 'regular';
  const lines: InvLine[] = x.lines.map((l) => {
    const t = guard(() =>
      exclusiveLine({
        hsn: l.sac,
        rate: l.rate,
        qty: l.qty,
        taxBp: charges ? l.taxBp : 0,
        date: x.date,
        supplierState: supplier,
        placeOfSupply: cust.state,
      }),
    );
    return {
      challanLine: null,
      item: null,
      description: l.description,
      hsn: l.sac,
      qty: l.qty,
      rate: l.rate,
      discountBp: 0,
      cost: 0,
      ...t,
    };
  });
  return writeInvoice(c, {
    unit: x.unit,
    customer: x.customer,
    date: x.date,
    kind: 'service',
    lines,
  });
}

// ---- Receipts and credit notes -----------------------------------------------------

export async function receipt(c: Ctx, x: Cmd<'receipt'>) {
  if (!(await financeReady(c))) fail('FINANCE_NOT_SET_UP', 409);
  const acc = (
    await rows<{ cash: boolean; active: boolean; key: string | null }>(
      c.tx,
      sql`select is_cash cash,active,system_key key from erp_account where id=${x.account}`,
    )
  )[0];
  if (!acc) fail('ACCOUNT_NOT_FOUND', 404);
  if (!acc.cash || !acc.active) fail('NOT_A_CASH_OR_BANK_ACCOUNT');
  if (x.mode === 'cash' && acc.key !== 'CASH')
    fail('CASH_MODE_NEEDS_CASH_ACCOUNT');
  await customerRow(c, x.customer);
  const id = v7(),
    no = await docNo(c, x.unit, 'receipt', x.date);
  await c.tx.execute(
    sql`insert into erp_receipt(id,org_id,created_by,ou_id,customer_id,account_id,doc_no,doc_date,amount,mode,reference)values(${id},${c.org},${c.user},${x.unit},${x.customer},${x.account},${no},${x.date},${x.amount},${x.mode},${x.reference ?? null})`,
  );
  await post(c, {
    unit: x.unit,
    date: x.date,
    source: 'receipt',
    sourceId: id,
    reference: no,
    narration: `Received by ${x.mode.toUpperCase()}${x.reference ? ' ' + x.reference : ''}`,
    lines: [
      { account: x.account, debit: x.amount, credit: 0 },
      cr('CUSTOMER_RECEIVABLE', x.amount, { customer: x.customer }),
    ],
  });
  return { id, docNo: no };
}

const KEYS = ['taxable', 'cgst', 'sgst', 'igst', 'cost'] as const;

export async function salesReturn(c: Ctx, x: Cmd<'salesReturn'>) {
  await c.tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(${'erp-invoice:' + x.invoice},0))`,
  );
  const inv = (
    await rows<{ ou: string; customer: string; date: string; kind: string }>(
      c.tx,
      sql`select ou_id ou,customer_id customer,doc_date::text date,kind from erp_sales_invoice where id=${x.invoice}`,
    )
  )[0];
  if (!inv) fail('INVOICE_NOT_FOUND', 404);
  if (x.date < inv.date) fail('RETURN_BEFORE_INVOICE');
  const found = await rows<Record<string, string | null>>(
    c.tx,
    sql`select l.id,l.item_id item,l.qty,l.taxable,l.cgst,l.sgst,l.igst,l.cost,coalesce(ch.site_id,ss.site_id) site,
      coalesce((select sum(r.qty) from erp_sales_return_line r where r.invoice_line_id=l.id),0) bq,
      coalesce((select sum(r.taxable) from erp_sales_return_line r where r.invoice_line_id=l.id),0) bt,
      coalesce((select sum(r.cgst) from erp_sales_return_line r where r.invoice_line_id=l.id),0) bc,
      coalesce((select sum(r.sgst) from erp_sales_return_line r where r.invoice_line_id=l.id),0) bs,
      coalesce((select sum(r.igst) from erp_sales_return_line r where r.invoice_line_id=l.id),0) bi,
      coalesce((select sum(r.cost) from erp_sales_return_line r where r.invoice_line_id=l.id),0) bk
      from erp_sales_invoice_line l left join erp_challan_line cl on cl.id=l.challan_line_id left join erp_challan ch on ch.id=cl.challan_id
      left join erp_sis_sale ss on ss.invoice_id=l.invoice_id
      where l.invoice_id=${x.invoice}`,
  );
  const map = new Map(found.map((r) => [r.id as string, r]));
  if (new Set(x.lines.map((l) => l.line)).size !== x.lines.length)
    fail('DUPLICATE_LINE');
  const sites = new Set<string>();
  const parts = x.lines.map((l) => {
    const r = map.get(l.line);
    if (!r) fail('INVOICE_LINE_NOT_FOUND', 404);
    if (r.site) sites.add(r.site);
    const n = (k: string) => Number(r[k] ?? 0);
    const share = guard(() =>
      returnShare(
        {
          qty: n('qty'),
          taxable: n('taxable'),
          cgst: n('cgst'),
          sgst: n('sgst'),
          igst: n('igst'),
          cost: n('cost'),
        },
        {
          qty: n('bq'),
          taxable: n('bt'),
          cgst: n('bc'),
          sgst: n('bs'),
          igst: n('bi'),
          cost: n('bk'),
        },
        l.qty,
        KEYS,
      ),
    );
    return { l, r, share };
  });
  if (sites.size > 1) fail('RETURN_FROM_SEVERAL_SITES');
  const site = [...sites][0] ?? null;
  if (site) await periodOpen(c, inv.ou, x.date);
  const id = v7(),
    no = await docNo(c, inv.ou, 'sales_return', x.date);
  for (const p of parts)
    if (p.r.item && site)
      await receive(c, {
        site,
        item: p.r.item,
        date: x.date,
        source: 'sale_return',
        doc: id,
        qty: p.l.qty,
        value: p.share.cost,
      });
  const sum = (k: (typeof KEYS)[number]) =>
    parts.reduce((a, p) => a + p.share[k], 0);
  await c.tx.execute(
    sql`insert into erp_sales_return(id,org_id,created_by,ou_id,invoice_id,customer_id,site_id,doc_no,doc_date,reason,taxable,cgst,sgst,igst,total,cost)values(${id},${c.org},${c.user},${inv.ou},${x.invoice},${inv.customer},${site},${no},${x.date},${x.reason},${sum('taxable')},${sum('cgst')},${sum('sgst')},${sum('igst')},${sum('taxable') + sum('cgst') + sum('sgst') + sum('igst')},${site ? sum('cost') : 0})`,
  );
  for (const p of parts)
    await c.tx.execute(
      sql`insert into erp_sales_return_line(id,org_id,return_id,invoice_line_id,qty,taxable,cgst,sgst,igst,cost)values(${v7()},${c.org},${id},${p.l.line},${p.l.qty},${p.share.taxable},${p.share.cgst},${p.share.sgst},${p.share.igst},${site ? p.share.cost : 0})`,
    );
  await outbox(c, 'return.posted', id, { unit: inv.ou, date: x.date });
  return {
    id,
    docNo: no,
    total: sum('taxable') + sum('cgst') + sum('sgst') + sum('igst'),
  };
}

// ---- Lists (pick list = open order lines) ----------------------------------------

export async function salesDocs(c: Ctx, x: Cmd<'salesDocs'>) {
  const who = sql`(${x.customer ?? null}::uuid is null or d.customer_id=${x.customer ?? null}::uuid)`;
  const q =
    x.kind === 'so'
      ? sql`select d.id,d.doc_no "docNo",d.doc_date::text date,d.status,d.version,d.value,d.site_id site,c.name customer,d.customer_id "customerId",(select json_agg(json_build_object('id',l.id,'item',l.item_id,'sku',i.sku,'qty',l.qty,'sent',l.qty_dispatched,'rate',l.rate,'discountBp',l.discount_bp,'rule',l.rule) order by l.line_no) from erp_so_line l join erp_item i on i.id=l.item_id where l.so_id=d.id) lines from erp_so d join erp_customer c on c.id=d.customer_id where ${who} order by d.created_at desc limit 100`
      : x.kind === 'challan'
        ? sql`select d.id,d.doc_no "docNo",d.doc_date::text date,d.cost,d.invoice_id is not null invoiced,c.name customer,d.customer_id "customerId",(select doc_no from erp_so where id=d.so_id) "soNo" from erp_challan d join erp_customer c on c.id=d.customer_id where ${who} order by d.created_at desc limit 100`
        : x.kind === 'invoice'
          ? sql`select d.id,d.doc_no "docNo",d.doc_date::text date,d.due_date::text "dueDate",d.kind,d.total,d.taxable,d.cgst,d.sgst,d.igst,d.ewb_required "ewbRequired",c.name customer,d.customer_id "customerId",(select json_agg(json_build_object('id',l.id,'sku',coalesce(i.sku,l.description),'qty',l.qty,'taxable',l.taxable,'returned',coalesce((select sum(r.qty) from erp_sales_return_line r where r.invoice_line_id=l.id),0)) order by l.line_no) from erp_sales_invoice_line l left join erp_item i on i.id=l.item_id where l.invoice_id=d.id) lines from erp_sales_invoice d join erp_customer c on c.id=d.customer_id where ${who} order by d.created_at desc limit 100`
          : x.kind === 'return'
            ? sql`select d.id,d.doc_no "docNo",d.doc_date::text date,d.total,d.reason,c.name customer,(select doc_no from erp_sales_invoice where id=d.invoice_id) "invoiceNo" from erp_sales_return d join erp_customer c on c.id=d.customer_id where ${who} order by d.created_at desc limit 100`
            : sql`select d.id,d.doc_no "docNo",d.doc_date::text date,d.amount,d.mode,d.reference,c.name customer from erp_receipt d join erp_customer c on c.id=d.customer_id where ${who} order by d.created_at desc limit 100`;
  return { documents: await rows(c.tx, q) };
}

// ---- E-invoice JSON ---------------------------------------------------------------

/** The IRP e-invoice JSON for one tax invoice, and what would stop it registering. */
export async function einvoice(c: Ctx, x: Cmd<'einvoice'>) {
  const inv = (
    await rows<{
      kind: 'goods' | 'service';
      docNo: string;
      date: string;
      pos: string;
      taxable: string;
      cgst: string;
      sgst: string;
      igst: string;
      roundOff: string;
      total: string;
      sName: string;
      sGstin: string | null;
      sState: string;
      sAddress: string | null;
      sCity: string | null;
      sPin: string | null;
      bName: string;
      bGstin: string | null;
      bState: string;
      bAddress: string | null;
      bCity: string | null;
      bPin: string | null;
    }>(
      c.tx,
      sql`select d.kind,d.doc_no "docNo",d.doc_date::text date,d.place_of_supply pos,d.taxable::text,d.cgst::text,d.sgst::text,d.igst::text,d.round_off::text "roundOff",d.total::text,u.legal_name "sName",u.gstin "sGstin",u.state_code "sState",u.address "sAddress",u.city "sCity",u.pin "sPin",cu.name "bName",cu.gstin "bGstin",cu.state_code "bState",cu.address "bAddress",cu.city "bCity",cu.pin "bPin" from erp_sales_invoice d join erp_org_unit u on u.id=d.ou_id join erp_customer cu on cu.id=d.customer_id where d.id=${x.invoice}`,
    )
  )[0];
  if (!inv) fail('NOT_FOUND', 404);
  const lines = await rows<{
    lineNo: number;
    description: string;
    hsn: string;
    qty: string;
    rate: string;
    taxable: string;
    taxBp: number;
    cgst: string;
    sgst: string;
    igst: string;
  }>(
    c.tx,
    sql`select l.line_no "lineNo",coalesce(l.description,i.sku,'Item') description,l.hsn,l.qty::text,l.rate::text,l.taxable::text,l.tax_bp "taxBp",l.cgst::text,l.sgst::text,l.igst::text from erp_sales_invoice_line l left join erp_item i on i.id=l.item_id where l.invoice_id=${x.invoice} order by l.line_no`,
  );
  const n = Number;
  return buildEinvoice({
    kind: inv.kind,
    docNo: inv.docNo,
    docDate: inv.date,
    placeOfSupply: inv.pos,
    seller: {
      legalName: inv.sName,
      gstin: inv.sGstin,
      stateCode: inv.sState,
      address: inv.sAddress,
      city: inv.sCity,
      pin: inv.sPin,
    },
    buyer: {
      legalName: inv.bName,
      gstin: inv.bGstin,
      stateCode: inv.bState,
      address: inv.bAddress,
      city: inv.bCity,
      pin: inv.bPin,
    },
    lines: lines.map((l) => ({
      lineNo: l.lineNo,
      description: l.description,
      hsn: l.hsn,
      qty: n(l.qty),
      rate: n(l.rate),
      taxable: n(l.taxable),
      taxBp: l.taxBp,
      cgst: n(l.cgst),
      sgst: n(l.sgst),
      igst: n(l.igst),
    })),
    taxable: n(inv.taxable),
    cgst: n(inv.cgst),
    sgst: n(inv.sgst),
    igst: n(inv.igst),
    roundOff: n(inv.roundOff),
    total: n(inv.total),
  });
}
