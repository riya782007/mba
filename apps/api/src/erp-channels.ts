import type { Snapshot } from '@mba/billing';
import type { ErpCommand } from '@mba/contracts';
import { sql } from 'drizzle-orm';
import { v7 } from 'uuid';

import { fail } from './billing-book';
import { istToday } from './erp-counters';
import * as finance from './erp-finance';
import { type Ctx, docNo, issue, outbox, periodOpen, rows } from './erp-stock';
import { AccountProblem } from './errors';

// Channel sales: a website order the shop accepts also becomes an ERP sale at
// the store or warehouse the shop picks, so ERP stock, GST, the books and the
// dashboards show every sale. The website invoice and its figures stay as
// they are; the ERP bill copies them line for line. A sale that can't post
// (an item not in the ERP yet, a locked period, no number series) never
// blocks the website: it is listed with its reason and can be tried again.

type Cmd<A extends ErpCommand['action']> = Extract<ErpCommand, { action: A }>;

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

async function channelSite(c: Ctx) {
  return (
    await rows<{ site: string; active: boolean }>(
      c.tx,
      sql`select site_id site,active from erp_channel where channel='website'`,
    )
  )[0];
}

/** The ERP bill for one accepted website order; throws with a reason. */
async function post(c: Ctx, order: string) {
  const ch = await channelSite(c);
  if (!ch?.active) fail('CHANNEL_OFF');
  if (!(await erpActive(c))) fail('ERP_NOT_ACTIVE');
  const o = (
    await rows<{ state: string; number: string; snapshot: Snapshot }>(
      c.tx,
      sql`select w.state,b.number,b.snapshot from website_order w join bill b on b.id=w.bill_id where w.id=${order}`,
    )
  )[0];
  if (!o || o.state !== 'accepted') fail('ORDER_NOT_ACCEPTED');
  const site = (
    await rows<{ ou: string; kind: string; active: boolean }>(
      c.tx,
      sql`select ou_id ou,kind,active from erp_site where id=${ch.site}`,
    )
  )[0];
  if (!site?.active) fail('SITE_INACTIVE');
  if (!HOLDS_STOCK.has(site.kind)) fail('NOT_A_STOCK_SITE');
  const s = o.snapshot,
    t = s.totals;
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
  const date = istToday();
  await periodOpen(c, site.ou, date);
  const no = await docNo(c, site.ou, 'pos_bill', date);
  const id = v7();
  const lines = s.lines.map((l, i) => {
    const v = t.lines[i];
    if (!v) return fail('INVALID_ORDER');
    return {
      item: items.get(l.variant) as string,
      qty: l.pieces,
      price: l.rate,
      rate: s.tax === 'none' ? 0 : l.bps,
      net: v.gross,
      taxable: v.base,
      cgst: v.cgst,
      sgst: v.sgst,
      igst: v.igst,
    };
  });
  const sum = (k: 'net' | 'taxable' | 'cgst' | 'sgst' | 'igst') =>
    lines.reduce((a, l) => a + l[k], 0);
  const net = sum('net'),
    payable = t.grand,
    roundOff = payable - net;
  if (Math.abs(roundOff) > 50) fail('INVALID_ORDER');
  const costs: number[] = [];
  const short: { item: string; qty: number }[] = [];
  // The goods left with the parcel already: never refuse for stock.
  for (const l of lines) {
    const out = await issue(c, {
      site: ch.site,
      item: l.item,
      date,
      docType: 'sale',
      doc: id,
      qty: l.qty,
      allowNegative: true,
    });
    costs.push(out.cost);
    if (out.short) short.push({ item: l.item, qty: out.short });
  }
  const phone =
    s.buyer?.phone && PHONE.test(s.buyer.phone) ? s.buyer.phone : null;
  const name = s.buyer?.name ? s.buyer.name.slice(0, 80) : null;
  await c.tx.execute(
    sql`insert into erp_bill(id,org_id,created_by,ou_id,site_id,doc_no,bill_date,client_ref,customer_phone,customer_name,gross,promo_discount,manual_discount,net,taxable,cgst,sgst,igst,round_off,payable,cost,channel)values(${id},${c.org},${c.user},${site.ou},${ch.site},${no},${date},${'web-' + order},${phone},${name},${net},0,0,${net},${sum('taxable')},${sum('cgst')},${sum('sgst')},${sum('igst')},${roundOff},${payable},${costs.reduce((a, v) => a + v, 0)},'website')`,
  );
  let n = 0;
  for (const [i, l] of lines.entries())
    await c.tx.execute(
      sql`insert into erp_bill_line(id,org_id,bill_id,line_no,item_id,qty,mrp,price,net,taxable,rate,cgst,sgst,igst,cost)values(${v7()},${c.org},${id},${++n},${l.item},${l.qty},${l.price},${l.price},${l.net},${l.taxable},${l.rate},${l.cgst},${l.sgst},${l.igst},${costs[i] ?? 0})`,
    );
  // Paid online through the shop's Razorpay before the order reached it.
  await c.tx.execute(
    sql`insert into erp_bill_tender(id,org_id,bill_id,mode,amount,reference)values(${v7()},${c.org},${id},'upi',${payable},${'Website ' + o.number.slice(-30)})`,
  );
  for (const d of short)
    await c.tx.execute(
      sql`insert into erp_stock_deficit(id,org_id,site_id,item_id,bill_id,on_date,qty,qty_left)values(${v7()},${c.org},${ch.site},${d.item},${id},${date},${d.qty},${d.qty})`,
    );
  await outbox(c, 'bill.posted', id, { unit: site.ou, site: ch.site, date });
  return { id, no };
}

function reason(e: unknown) {
  if (e instanceof AccountProblem) return e.problemCode.slice(0, 40);
  return 'UNEXPECTED';
}

/**
 * Called when the shop accepts a website order, inside the same transaction.
 * Does nothing unless a store is set for website sales. Never throws: a sale
 * that can't post is recorded as failed with its reason.
 */
export async function postWebsiteOrder(c: Ctx, order: string) {
  if (!(await channelSite(c))) return null;
  return attempt(c, order);
}

async function attempt(c: Ctx, order: string) {
  const prior = (
    await rows<{ id: string; status: string; bill: string | null }>(
      c.tx,
      sql`select id,status,bill_id bill from erp_channel_sale where channel='website' and source_id=${order} for update`,
    )
  )[0];
  if (prior?.status === 'posted') return { status: 'posted', bill: prior.bill };
  // The website invoice number, so the shop can find the order either way.
  const reference =
    (
      await rows<{ number: string }>(
        c.tx,
        sql`select b.number from website_order w join bill b on b.id=w.bill_id where w.id=${order}`,
      )
    )[0]?.number.slice(-40) ?? null;
  await c.tx.execute(sql`savepoint erp_channel_sale`);
  let result: { status: string; bill: string | null; problem?: string };
  try {
    const r = await post(c, order);
    await c.tx.execute(sql`release savepoint erp_channel_sale`);
    result = { status: 'posted', bill: r.id };
  } catch (e) {
    await c.tx.execute(sql`rollback to savepoint erp_channel_sale`);
    const problem = reason(e);
    if (problem === 'UNEXPECTED') console.error('erp channel sale', e);
    result = { status: 'failed', bill: null, problem };
  }
  if (prior)
    await c.tx.execute(
      sql`update erp_channel_sale set status=${result.status},bill_id=${result.bill},problem=${result.problem ?? null},attempts=attempts+1,updated_at=now(),updated_by=${c.user},version=version+1 where id=${prior.id}`,
    );
  else
    await c.tx.execute(
      sql`insert into erp_channel_sale(id,org_id,created_by,updated_by,channel,source_id,reference,status,bill_id,problem)values(${v7()},${c.org},${c.user},${c.user},'website',${order},${reference},${result.status},${result.bill},${result.problem ?? null})`,
    );
  if (result.status === 'posted') {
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
  }
  return result;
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
  const failedOnly = x.status === 'failed';
  const sales = await rows(
    c.tx,
    sql`select cs.id,cs.channel,cs.source_id "order",cs.reference,cs.status,cs.problem,cs.attempts,cs.created_at at,cs.updated_at "triedAt",b.doc_no "billNo",b.payable
        from erp_channel_sale cs left join erp_bill b on b.id=cs.bill_id
        where ${failedOnly ? sql`cs.status='failed'` : sql`true`}
        order by cs.status='failed' desc,cs.created_at desc limit 100`,
  );
  const counts = (
    await rows<{ posted: number; failed: number }>(
      c.tx,
      sql`select count(*) filter (where status='posted')::int posted,count(*) filter (where status='failed')::int failed from erp_channel_sale`,
    )
  )[0];
  return { channels, sales, counts };
}

export async function channelRetry(c: Ctx, x: Cmd<'channelRetry'>) {
  const s = (
    await rows<{ order: string; status: string }>(
      c.tx,
      sql`select source_id "order",status from erp_channel_sale where id=${x.id}`,
    )
  )[0];
  if (!s) fail('NOT_FOUND', 404);
  if (s.status === 'posted') fail('ALREADY_POSTED', 409);
  const r = await attempt(c, s.order);
  return { id: x.id, ...r };
}
