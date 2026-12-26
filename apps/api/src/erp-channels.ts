import type { Snapshot } from '@mba/billing';
import type { ErpCommand } from '@mba/contracts';
import { sql } from 'drizzle-orm';
import { v7 } from 'uuid';

import { fail } from './billing-book';
import { istToday } from './erp-counters';
import * as finance from './erp-finance';
import {
  type Ctx,
  docNo,
  issue,
  outbox,
  periodOpen,
  receive,
  rows,
} from './erp-stock';
import { AccountProblem } from './errors';

// Channel sales: documents made outside the ERP also land in it, at the store
// or warehouse the shop picks for each channel, so ERP stock, GST, the books
// and the dashboards show every sale.
//   website  an accepted website order becomes an ERP sale.
//   billing  a billing counter bill becomes an ERP sale, its credit note an
//            ERP return, and a cancelled bill an ERP reversal of what is left.
// The source document keeps its own number and figures; the ERP bill copies
// them line for line. Anything that can't post (an item not in the ERP yet, a
// locked period, no number series) never blocks the source: it is listed with
// its reason and can be tried again.

type Cmd<A extends ErpCommand['action']> = Extract<ErpCommand, { action: A }>;
export type Channel = 'website' | 'billing';
type Kind = 'sale' | 'return' | 'void';
export type Mode = 'cash' | 'card' | 'upi' | 'wallet' | 'credit';
/** Money that changed hands with the document; the rest is on account. */
export type Paid = { mode: Mode; amount: number }[];
type Detail = { paid: Paid };

const HOLDS_STOCK = new Set([
  'store_coco',
  'store_fofo',
  'shop_in_shop',
  'warehouse',
  'distribution_center',
]);
const PHONE = /^[6-9][0-9]{9}$/;

async function erpActive(c: Ctx) {
  return (
    ((
      await rows<{ n: number }>(
        c.tx,
        sql`select count(*)::int n from shop_entitlement where feature='erp' and starts_at<=now() and ends_at>now() and revoked_at is null`,
      )
    )[0]?.n ?? 0) > 0
  );
}

async function channelSite(c: Ctx, channel: Channel) {
  return (
    await rows<{ site: string; active: boolean }>(
      c.tx,
      sql`select site_id site,active from erp_channel where channel=${channel}`,
    )
  )[0];
}

/** The site that takes this channel's documents, checked. */
async function target(c: Ctx, channel: Channel) {
  const ch = await channelSite(c, channel);
  if (!ch?.active) fail('CHANNEL_OFF');
  if (!(await erpActive(c))) fail('ERP_NOT_ACTIVE');
  const s = (
    await rows<{ ou: string; kind: string; active: boolean }>(
      c.tx,
      sql`select ou_id ou,kind,active from erp_site where id=${ch.site}`,
    )
  )[0];
  if (!s?.active) fail('SITE_INACTIVE');
  if (!HOLDS_STOCK.has(s.kind)) fail('NOT_A_STOCK_SITE');
  const date = istToday();
  await periodOpen(c, s.ou, date);
  return { site: ch.site, ou: s.ou, date };
}

type Doc = { number: string; snapshot: Snapshot; reason: string | null };
async function doc(c: Ctx, id: string) {
  return (
    await rows<Doc & { kind: string; state: string; source: string | null }>(
      c.tx,
      sql`select number,snapshot,reason,kind,state,source_id source from bill where id=${id}`,
    )
  )[0];
}

function buyer(s: Snapshot) {
  const phone =
    s.buyer?.phone && PHONE.test(s.buyer.phone) ? s.buyer.phone : null;
  return { phone, name: s.buyer?.name ? s.buyer.name.slice(0, 80) : null };
}

/** Tenders for a bill: what was paid, and the rest on the customer's account. */
function tenders(payable: number, paid: Paid, reference: string) {
  const out = paid.filter((p) => p.amount).map((p) => ({ ...p, reference }));
  const rest = payable - paid.reduce((a, p) => a + p.amount, 0);
  if (rest) out.push({ mode: 'credit', amount: rest, reference });
  return out;
}

type Line = {
  item: string;
  qty: number;
  mrp: number;
  price: number;
  rate: number;
  net: number;
  taxable: number;
  cgst: number;
  sgst: number;
  igst: number;
  cost: number;
  ref: string | null;
};

/** Writes one ERP bill with its lines, tenders and journal event. */
async function write(
  c: Ctx,
  t: { site: string; ou: string; date: string },
  x: {
    id: string;
    channel: Channel;
    clientRef: string;
    payable: number;
    lines: Line[];
    paid: Paid;
    reference: string;
    who: { phone: string | null; name: string | null };
    refBill?: string;
    reason?: string | null;
    short?: { item: string; qty: number }[];
  },
) {
  const sum = (k: 'net' | 'taxable' | 'cgst' | 'sgst' | 'igst' | 'cost') =>
    x.lines.reduce((a, l) => a + l[k], 0);
  const net = sum('net'),
    roundOff = x.payable - net;
  if (Math.abs(roundOff) > 50) fail('AMOUNTS_DIFFER');
  const no = await docNo(c, t.ou, 'pos_bill', t.date);
  await c.tx.execute(
    sql`insert into erp_bill(id,org_id,created_by,ou_id,site_id,doc_no,bill_date,client_ref,customer_phone,customer_name,ref_bill_id,reason,gross,promo_discount,manual_discount,net,taxable,cgst,sgst,igst,round_off,payable,cost,channel)values(${x.id},${c.org},${c.user},${t.ou},${t.site},${no},${t.date},${x.clientRef},${x.who.phone},${x.who.name},${x.refBill ?? null},${x.reason ? x.reason.slice(0, 120) : null},${net},0,0,${net},${sum('taxable')},${sum('cgst')},${sum('sgst')},${sum('igst')},${roundOff},${x.payable},${sum('cost')},${x.channel})`,
  );
  let n = 0;
  for (const l of x.lines)
    await c.tx.execute(
      sql`insert into erp_bill_line(id,org_id,bill_id,line_no,item_id,qty,mrp,price,net,taxable,rate,cgst,sgst,igst,cost,ref_line_id)values(${v7()},${c.org},${x.id},${++n},${l.item},${l.qty},${l.mrp},${l.price},${l.net},${l.taxable},${l.rate},${l.cgst},${l.sgst},${l.igst},${l.cost},${l.ref})`,
    );
  for (const p of tenders(x.payable, x.paid, x.reference.slice(-40)))
    await c.tx.execute(
      sql`insert into erp_bill_tender(id,org_id,bill_id,mode,amount,reference)values(${v7()},${c.org},${x.id},${p.mode},${p.amount},${p.reference})`,
    );
  for (const d of x.short ?? [])
    await c.tx.execute(
      sql`insert into erp_stock_deficit(id,org_id,site_id,item_id,bill_id,on_date,qty,qty_left)values(${v7()},${c.org},${t.site},${d.item},${x.id},${t.date},${d.qty},${d.qty})`,
    );
  await outbox(c, 'bill.posted', x.id, {
    unit: t.ou,
    site: t.site,
    date: t.date,
  });
  return { id: x.id, no };
}

/** A sale copied from a website or billing counter document. */
async function postSale(
  c: Ctx,
  channel: Channel,
  clientRef: string,
  d: Doc,
  paid: Paid,
) {
  const t = await target(c, channel);
  const s = d.snapshot,
    totals = s.totals;
  const variants = [...new Set(s.lines.map((l) => l.variant))];
  const items = new Map(
    (
      await rows<{ variant: string; item: string }>(
        c.tx,
        sql`select variant_id variant,id item from erp_item where variant_id=any(${sql.param(variants)}::uuid[]) and active`,
      )
    ).map((r) => [r.variant, r.item]),
  );
  if (variants.some((v) => !items.has(v))) fail('ITEM_NOT_IN_ERP');
  const id = v7();
  const lines: Line[] = [];
  const short: { item: string; qty: number }[] = [];
  for (const [i, l] of s.lines.entries()) {
    const v = totals.lines[i];
    if (!v) return fail('INVALID_ORDER');
    const item = items.get(l.variant) as string;
    // The goods have left with the customer already: never refuse for stock.
    const out = await issue(c, {
      site: t.site,
      item,
      date: t.date,
      docType: 'sale',
      doc: id,
      qty: l.pieces,
      allowNegative: true,
    });
    if (out.short) short.push({ item, qty: out.short });
    lines.push({
      item,
      qty: l.pieces,
      mrp: l.rate,
      price: l.rate,
      rate: s.tax === 'none' ? 0 : l.bps,
      net: v.gross,
      taxable: v.base,
      cgst: v.cgst,
      sgst: v.sgst,
      igst: v.igst,
      cost: out.cost,
      ref: null,
    });
  }
  return write(c, t, {
    id,
    channel,
    clientRef,
    payable: totals.grand,
    lines,
    paid,
    reference: d.number,
    who: buyer(s),
    short,
  });
}

type ErpLine = {
  id: string;
  no: number;
  item: string;
  qty: number;
  mrp: number;
  price: number;
  rate: number;
  net: number;
  taxable: number;
  cgst: number;
  sgst: number;
  igst: number;
  cost: number;
  backQty: number;
  backNet: number;
  backTaxable: number;
  backCgst: number;
  backSgst: number;
  backIgst: number;
  backCost: number;
};
/** The ERP sale for a billing counter bill, with what has come back so far. */
async function sold(c: Ctx, bill: string) {
  const s = (
    await rows<{ bill: string; payable: string }>(
      c.tx,
      sql`select cs.bill_id bill,b.payable from erp_channel_sale cs join erp_bill b on b.id=cs.bill_id where cs.channel='billing' and cs.kind='sale' and cs.source_id=${bill} and cs.status='posted'`,
    )
  )[0];
  if (!s) return fail('SALE_NOT_IN_ERP');
  const lines = (
    await rows<Record<string, string | number>>(
      c.tx,
      sql`select l.id,l.line_no no,l.item_id item,l.qty,l.mrp,l.price,l.rate,l.net,l.taxable,l.cgst,l.sgst,l.igst,l.cost,
        coalesce(sum(-r.qty),0) "backQty",coalesce(sum(r.net),0) "backNet",coalesce(sum(r.taxable),0) "backTaxable",coalesce(sum(r.cgst),0) "backCgst",coalesce(sum(r.sgst),0) "backSgst",coalesce(sum(r.igst),0) "backIgst",coalesce(sum(r.cost),0) "backCost"
        from erp_bill_line l left join erp_bill_line r on r.ref_line_id=l.id
        where l.bill_id=${s.bill} group by l.id order by l.line_no`,
    )
  ).map(
    (r) =>
      Object.fromEntries(
        Object.entries(r).map(([k, v]) => [
          k,
          k === 'id' || k === 'item' ? v : Number(v),
        ]),
      ) as ErpLine,
  );
  const back = (
    await rows<{ n: string }>(
      c.tx,
      sql`select coalesce(sum(payable),0) n from erp_bill where ref_bill_id=${s.bill}`,
    )
  )[0]?.n;
  return {
    bill: s.bill,
    payable: Number(s.payable),
    back: Number(back ?? 0),
    lines,
  };
}

/** A credit note against a billing counter bill: an ERP return. */
async function postReturn(c: Ctx, noteId: string, paid: Paid) {
  const note = await doc(c, noteId);
  if (!note?.source) return fail('NO_ORIGINAL_BILL');
  const original = await doc(c, note.source);
  if (!original) return fail('NO_ORIGINAL_BILL');
  const orig = await sold(c, note.source);
  const t = await target(c, 'billing');
  const s = note.snapshot;
  const id = v7();
  const lines: Line[] = [];
  for (const [i, l] of s.lines.entries()) {
    const v = s.totals.lines[i];
    // The credit note copies the original line with its own piece count.
    const at = original.snapshot.lines.findIndex(
      (o) =>
        o.variant === l.variant &&
        o.rack === l.rack &&
        o.rate === l.rate &&
        o.bps === l.bps,
    );
    const o = orig.lines.find((x) => x.no === at + 1);
    if (!v || !o) return fail('RETURN_LINE_NOT_FOUND');
    if (l.pieces > o.qty - o.backQty) fail('RETURN_EXCEEDS_SALE');
    const cost =
      l.pieces === o.qty - o.backQty
        ? o.cost + o.backCost
        : Math.round((o.cost * l.pieces) / o.qty);
    await receive(c, {
      site: t.site,
      item: o.item,
      date: t.date,
      source: 'sale_return',
      doc: id,
      qty: l.pieces,
      value: cost,
    });
    lines.push({
      item: o.item,
      qty: -l.pieces,
      mrp: o.mrp,
      price: o.price,
      rate: o.rate,
      net: -v.gross,
      taxable: -v.base,
      cgst: -v.cgst,
      sgst: -v.sgst,
      igst: -v.igst,
      cost: -cost,
      ref: o.id,
    });
  }
  return write(c, t, {
    id,
    channel: 'billing',
    clientRef: 'book-' + noteId,
    payable: -s.totals.grand,
    lines,
    paid,
    reference: note.number,
    who: buyer(original.snapshot),
    refBill: orig.bill,
    reason: note.reason,
  });
}

/** A cancelled billing counter bill: reverse what hasn't come back yet. */
async function postVoid(c: Ctx, billId: string, paid: Paid) {
  const original = await doc(c, billId);
  if (!original) return fail('NO_ORIGINAL_BILL');
  const orig = await sold(c, billId);
  const left = orig.lines.filter((o) => o.qty > o.backQty);
  if (!left.length) return null;
  const t = await target(c, 'billing');
  const id = v7();
  const lines: Line[] = [];
  for (const o of left) {
    const cost = o.cost + o.backCost;
    await receive(c, {
      site: t.site,
      item: o.item,
      date: t.date,
      source: 'sale_return',
      doc: id,
      qty: o.qty - o.backQty,
      value: cost,
    });
    lines.push({
      item: o.item,
      qty: -(o.qty - o.backQty),
      mrp: o.mrp,
      price: o.price,
      rate: o.rate,
      net: -(o.net + o.backNet),
      taxable: -(o.taxable + o.backTaxable),
      cgst: -(o.cgst + o.backCgst),
      sgst: -(o.sgst + o.backSgst),
      igst: -(o.igst + o.backIgst),
      cost: -cost,
      ref: o.id,
    });
  }
  return write(c, t, {
    id,
    channel: 'billing',
    clientRef: 'void-' + billId,
    payable: -(orig.payable + orig.back),
    lines,
    paid,
    reference: original.number,
    who: buyer(original.snapshot),
    refBill: orig.bill,
    reason: original.reason ?? 'Cancelled',
  });
}

function reason(e: unknown) {
  if (e instanceof AccountProblem) return e.problemCode.slice(0, 40);
  return 'UNEXPECTED';
}

type Source = {
  channel: Channel;
  kind: Kind;
  source: string;
  detail: Detail;
};

async function run(c: Ctx, s: Source) {
  if (s.channel === 'website') {
    const o = (
      await rows<Doc & { state: string }>(
        c.tx,
        sql`select w.state,b.number,b.snapshot,b.reason from website_order w join bill b on b.id=w.bill_id where w.id=${s.source}`,
      )
    )[0];
    if (!o || o.state !== 'accepted') return fail('ORDER_NOT_ACCEPTED');
    // Paid online through the shop's Razorpay before the order reached it.
    return postSale(c, 'website', 'web-' + s.source, o, [
      { mode: 'upi', amount: o.snapshot.totals.grand },
    ]);
  }
  if (s.kind === 'sale') {
    const d = await doc(c, s.source);
    if (!d) return fail('NO_ORIGINAL_BILL');
    return postSale(c, 'billing', 'book-' + s.source, d, s.detail.paid);
  }
  if (s.kind === 'return') return postReturn(c, s.source, s.detail.paid);
  return postVoid(c, s.source, s.detail.paid);
}

async function reference(c: Ctx, s: Source) {
  const r = await rows<{ number: string }>(
    c.tx,
    s.channel === 'website'
      ? sql`select b.number from website_order w join bill b on b.id=w.bill_id where w.id=${s.source}`
      : sql`select number from bill where id=${s.source}`,
  );
  return r[0]?.number.slice(-40) ?? null;
}

async function record(
  c: Ctx,
  s: Source,
  prior: { id: string } | undefined,
  result: { status: string; bill: string | null; problem?: string },
) {
  if (prior)
    await c.tx.execute(
      sql`update erp_channel_sale set status=${result.status},bill_id=${result.bill},problem=${result.problem ?? null},attempts=attempts+1,updated_at=now(),updated_by=${c.user},version=version+1 where id=${prior.id}`,
    );
  else
    await c.tx.execute(
      sql`insert into erp_channel_sale(id,org_id,created_by,updated_by,channel,kind,source_id,reference,status,bill_id,problem,detail)values(${v7()},${c.org},${c.user},${c.user},${s.channel},${s.kind},${s.source},${await reference(c, s)},${result.status},${result.bill},${result.problem ?? null},${JSON.stringify(s.detail)}::jsonb)`,
    );
}

async function attempt(c: Ctx, s: Source) {
  const prior = (
    await rows<{ id: string; status: string; bill: string | null }>(
      c.tx,
      sql`select id,status,bill_id bill from erp_channel_sale where channel=${s.channel} and kind=${s.kind} and source_id=${s.source} for update`,
    )
  )[0];
  if (prior && prior.status !== 'failed')
    return { status: prior.status, bill: prior.bill };
  await c.tx.execute(sql`savepoint erp_channel_sale`);
  let result: { status: string; bill: string | null; problem?: string };
  try {
    const r = await run(c, s);
    await c.tx.execute(sql`release savepoint erp_channel_sale`);
    result = r
      ? { status: 'posted', bill: r.id }
      : { status: 'skipped', bill: null, problem: 'NOTHING_LEFT' };
  } catch (e) {
    await c.tx.execute(sql`rollback to savepoint erp_channel_sale`);
    const problem = reason(e);
    if (problem === 'UNEXPECTED') console.error('erp channel sale', e);
    result = { status: 'failed', bill: null, problem };
  }
  await record(c, s, prior, result);
  if (result.status !== 'posted') return result;
  // A billing sale that posts late lets its waiting returns and cancellation
  // follow, oldest first.
  if (s.channel === 'billing' && s.kind === 'sale') {
    const waiting = await rows<{ kind: Kind; source: string; detail: Detail }>(
      c.tx,
      sql`select kind,source_id source,detail from erp_channel_sale where channel='billing' and status='failed' and (
        (kind='return' and source_id in (select id from bill where source_id=${s.source} and kind='return'))
        or (kind='void' and source_id=${s.source}))
        order by kind='void',created_at`,
    );
    for (const w of waiting)
      await attempt(c, {
        channel: 'billing',
        kind: w.kind,
        source: w.source,
        detail: w.detail,
      });
  }
  // Post the journal now if finance is on. If that can't run, the next ERP
  // change posts it: the sale itself stays.
  await c.tx.execute(sql`savepoint erp_channel_books`);
  try {
    await finance.drain(c);
    await c.tx.execute(sql`release savepoint erp_channel_books`);
  } catch (e) {
    await c.tx.execute(sql`rollback to savepoint erp_channel_books`);
    console.error('erp channel books', e);
  }
  return result;
}

// ---- Hooks: called inside the source document's own transaction ----------

/** An accepted website order. Does nothing unless a site is set for it. */
export async function postWebsiteOrder(c: Ctx, order: string) {
  if (!(await channelSite(c, 'website'))) return null;
  return attempt(c, {
    channel: 'website',
    kind: 'sale',
    source: order,
    detail: { paid: [] },
  });
}

/**
 * A billing counter bill made final, its credit note, or its cancellation.
 * Does nothing unless a site is set for billing counter sales.
 */
export async function postBillingDoc(
  c: Ctx,
  kind: Kind | 'openReturn',
  source: string,
  paid: Paid,
) {
  if (!(await channelSite(c, 'billing'))) return null;
  // An ERP return needs the sale it reverses.
  if (kind === 'openReturn') {
    const s: Source = {
      channel: 'billing',
      kind: 'return',
      source,
      detail: { paid },
    };
    await record(c, s, undefined, {
      status: 'skipped',
      bill: null,
      problem: 'NO_ORIGINAL_BILL',
    });
    return { status: 'skipped', bill: null };
  }
  return attempt(c, { channel: 'billing', kind, source, detail: { paid } });
}

// ---- Commands ---------------------------------------------------------------

export async function channel(c: Ctx, x: Cmd<'channel'>) {
  const site = (
    await rows<{ kind: string; active: boolean }>(
      c.tx,
      sql`select kind,active from erp_site where id=${x.site}`,
    )
  )[0];
  if (!site) fail('SITE_NOT_FOUND', 404);
  if (!site.active) fail('SITE_INACTIVE');
  if (!HOLDS_STOCK.has(site.kind)) fail('NOT_A_STOCK_SITE');
  const cur = (
    await rows<{ id: string; version: number }>(
      c.tx,
      sql`select id,version from erp_channel where channel=${x.channel} for update`,
    )
  )[0];
  if ((cur?.version ?? 0) !== x.version) fail('VERSION_CONFLICT', 409);
  if (cur) {
    await c.tx.execute(
      sql`update erp_channel set site_id=${x.site},active=${x.active},updated_at=now(),updated_by=${c.user},version=version+1 where id=${cur.id}`,
    );
    return { id: cur.id, version: cur.version + 1 };
  }
  const id = v7();
  await c.tx.execute(
    sql`insert into erp_channel(id,org_id,created_by,updated_by,channel,site_id,active)values(${id},${c.org},${c.user},${c.user},${x.channel},${x.site},${x.active})`,
  );
  return { id, version: 1 };
}

export async function channelSales(c: Ctx, x: Cmd<'channelSales'>) {
  const channels = await rows(
    c.tx,
    sql`select ch.channel,ch.site_id site,s.code "siteCode",s.name "siteName",ch.active,ch.version from erp_channel ch join erp_site s on s.id=ch.site_id order by ch.channel`,
  );
  const waitingOnly = x.status === 'failed';
  const sales = await rows(
    c.tx,
    sql`select cs.id,cs.channel,cs.kind,cs.source_id "order",cs.reference,cs.status,cs.problem,cs.attempts,cs.created_at at,cs.updated_at "triedAt",b.doc_no "billNo",b.payable
        from erp_channel_sale cs left join erp_bill b on b.id=cs.bill_id
        where ${waitingOnly ? sql`cs.status<>'posted'` : sql`true`}
        order by cs.status='failed' desc,cs.status='skipped' desc,cs.created_at desc limit 100`,
  );
  const counts = (
    await rows<{ posted: number; failed: number; skipped: number }>(
      c.tx,
      sql`select count(*) filter (where status='posted')::int posted,count(*) filter (where status='failed')::int failed,count(*) filter (where status='skipped')::int skipped from erp_channel_sale`,
    )
  )[0];
  return { channels, sales, counts };
}

export async function channelRetry(c: Ctx, x: Cmd<'channelRetry'>) {
  const s = (
    await rows<{
      channel: Channel;
      kind: Kind;
      source: string;
      status: string;
      detail: Detail | null;
    }>(
      c.tx,
      sql`select channel,kind,source_id source,status,detail from erp_channel_sale where id=${x.id}`,
    )
  )[0];
  if (!s) fail('NOT_FOUND', 404);
  if (s.status === 'posted') fail('ALREADY_POSTED', 409);
  if (s.status === 'skipped') fail('NOT_RETRYABLE', 409);
  const r = await attempt(c, {
    channel: s.channel,
    kind: s.kind,
    source: s.source,
    detail: s.detail ?? { paid: [] },
  });
  return { id: x.id, ...r };
}
