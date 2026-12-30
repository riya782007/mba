import type { ErpCommand } from '@mba/contracts';
import type { ScopedTransaction } from '@mba/db';
import {
  ErpError,
  ewbRequired,
  FifoStock,
  mulDiv,
  parseGstin,
  rateFor,
  receivedAgainst,
  UNIT,
} from '@mba/erp-core';
import { sql } from 'drizzle-orm';
import { v7 } from 'uuid';

import { fail } from './billing-book';
import { purchaseRules } from './erp-gst-rates';
import { listRates } from './erp-vendor-prices';

// ERP E1: vendors, purchase orders, goods receipts, stock transfers and the
// FIFO layer + movement ledger. Every posting runs in the caller's transaction.

export type Ctx = {
  tx: ScopedTransaction;
  org: string;
  user: string;
  role: string;
};
type Cmd<A extends ErpCommand['action']> = Extract<ErpCommand, { action: A }>;

export async function rows<T extends Record<string, unknown>>(
  tx: ScopedTransaction,
  q: ReturnType<typeof sql>,
) {
  return (await tx.execute<T>(q)).rows as T[];
}
const conflict = (code = 'VERSION_CONFLICT'): never => fail(code, 409);
export const guard = <T>(f: () => T): T => {
  try {
    return f();
  } catch (e) {
    if (e instanceof ErpError) fail(e.code);
    throw e;
  }
};

export async function outbox(
  c: Ctx,
  event: string,
  doc: string,
  payload: Record<string, unknown>,
) {
  await c.tx.execute(
    sql`insert into erp_outbox(id,org_id,event,doc_id,payload)values(${v7()},${c.org},${event},${doc},${JSON.stringify(payload)}::jsonb)`,
  );
}

export async function docNo(c: Ctx, unit: string, type: string, date: string) {
  try {
    return (
      await rows<{ n: string }>(
        c.tx,
        sql`select erp_next_doc_no(${unit}::uuid,${type},${date}::date) n`,
      )
    )[0]?.n as string;
  } catch (e) {
    const m = e instanceof Error ? (e.cause as Error | undefined)?.message : '';
    if (m === 'NO_NUMBER_SERIES' || m === 'NUMBER_SERIES_EXHAUSTED')
      fail(m, 409);
    throw e;
  }
}

export async function periodOpen(c: Ctx, unit: string, date: string) {
  try {
    await c.tx.execute(
      sql`select erp_assert_period_open(${unit}::uuid,'inventory',${date}::date)`,
    );
  } catch (e) {
    if (
      (e instanceof Error ? (e.cause as Error | undefined)?.message : '') ===
      'PERIOD_LOCKED'
    )
      fail('PERIOD_LOCKED', 409);
    throw e;
  }
}

export async function site(c: Ctx, id: string, unit: string) {
  const s = (
    await rows<{ ou: string; active: boolean; kind: string }>(
      c.tx,
      sql`select ou_id ou,active,kind from erp_site where id=${id}`,
    )
  )[0];
  if (!s) fail('SITE_NOT_FOUND', 404);
  if (s.ou !== unit) fail('SITE_NOT_IN_ENTITY');
  if (!s.active) fail('SITE_INACTIVE');
  if (s.kind === 'unmanaged') fail('SITE_NOT_MANAGED');
  return s;
}

async function items(c: Ctx, ids: string[]) {
  const found = await rows<{ id: string; hsn: string; active: boolean }>(
    c.tx,
    sql`select i.id,s.hsn,i.active and s.active active from erp_item i join erp_style s on s.id=i.style_id where i.id in (${sql.join(
      ids.map((x) => sql`${x}::uuid`),
      sql`,`,
    )})`,
  );
  const map = new Map(found.map((r) => [r.id, r]));
  for (const id of ids) {
    const r = map.get(id);
    if (!r) fail('ITEM_NOT_FOUND', 404);
    if (!r.active) fail('ITEM_INACTIVE');
  }
  return map;
}

// ---- Stock core --------------------------------------------------------------

export async function lockItem(c: Ctx, site: string, item: string) {
  await c.tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(${'erp-stock:' + site + ':' + item},0))`,
  );
}

export async function receive(
  c: Ctx,
  x: {
    site: string;
    item: string;
    date: string;
    source:
      | 'grc'
      | 'transfer_in'
      | 'opening'
      | 'sale_return'
      | 'production'
      | 'adjustment';
    doc: string;
    qty: number;
    value: number;
  },
) {
  await lockItem(c, x.site, x.item);
  const layer = v7();
  await c.tx.execute(
    sql`insert into erp_stock_layer(id,org_id,site_id,item_id,received_on,source_type,source_id,qty_in,qty_left,value_in,value_left)values(${layer},${c.org},${x.site},${x.item},${x.date},${x.source},${x.doc},${x.qty},${x.qty},${x.value},${x.value})`,
  );
  await c.tx.execute(
    sql`insert into erp_stock_move(id,org_id,created_by,site_id,item_id,layer_id,on_date,doc_type,doc_id,qty,value)values(${v7()},${c.org},${c.user},${x.site},${x.item},${layer},${x.date},${x.source},${x.doc},${x.qty},${x.value})`,
  );
  await settleDeficits(c, { ...x, layer });
  return layer;
}

// Stock sold while the store had none (negative-stock policy) is costed from
// the first receipt that follows: oldest deficit first, at this layer's cost.
async function settleDeficits(
  c: Ctx,
  x: {
    site: string;
    item: string;
    date: string;
    layer: string;
    qty: number;
    value: number;
  },
) {
  const open = await rows<{ id: string; bill: string; left: string }>(
    c.tx,
    sql`select id,bill_id bill,qty_left "left" from erp_stock_deficit where site_id=${x.site} and item_id=${x.item} and qty_left>0 order by seq`,
  );
  let qty = x.qty,
    value = x.value;
  for (const d of open) {
    if (!qty) break;
    const take = Math.min(qty, Number(d.left));
    const cost = take === qty ? value : mulDiv(value, take, qty);
    qty -= take;
    value -= cost;
    await c.tx.execute(
      sql`update erp_stock_layer set qty_left=qty_left-${take},value_left=value_left-${cost} where id=${x.layer}`,
    );
    await c.tx.execute(
      sql`update erp_stock_deficit set qty_left=qty_left-${take},cost_settled=cost_settled+${cost} where id=${d.id}`,
    );
    await c.tx.execute(
      sql`insert into erp_stock_move(id,org_id,created_by,site_id,item_id,layer_id,on_date,doc_type,doc_id,qty,value)values(${v7()},${c.org},${c.user},${x.site},${x.item},${x.layer},${x.date},'sale',${d.bill},${-take},${-cost})`,
    );
    const unit = (
      await rows<{ ou: string }>(
        c.tx,
        sql`select ou_id ou from erp_site where id=${x.site}`,
      )
    )[0]?.ou;
    await outbox(c, 'deficit.settled', v7(), {
      unit: unit as string,
      site: x.site,
      date: x.date,
      cost,
      bill: d.bill,
    });
  }
}

// Oldest layers first, under a per-(site,item) lock plus row locks.
export async function issue(
  c: Ctx,
  x: {
    site: string;
    item: string;
    date: string;
    docType:
      'transfer_out' | 'sale' | 'production' | 'purchase_return' | 'adjustment';
    doc: string;
    qty: number;
    allowNegative?: boolean;
  },
) {
  await lockItem(c, x.site, x.item);
  const open = await rows<{
    id: string;
    at: string;
    seq: string;
    qty: string;
    value: string;
  }>(
    c.tx,
    sql`select id,received_on::text at,seq,qty_left qty,value_left value from erp_stock_layer where site_id=${x.site} and item_id=${x.item} and qty_left>0 order by received_on,seq for update`,
  );
  const stock = new FifoStock(
    open.map((l) => ({
      id: l.id,
      at: l.at,
      seq: Number(l.seq),
      qty: Number(l.qty),
      value: Number(l.value),
    })),
  );
  // Negative stock only where the store's policy allows it (POS sales); the
  // uncovered quantity is returned as `short` and costed at the next receipt.
  const out = guard(() => stock.issue(x.qty, x.allowNegative ?? false));
  for (const s of out.slices) {
    await c.tx.execute(
      sql`update erp_stock_layer set qty_left=qty_left-${s.qty},value_left=value_left-${s.cost} where id=${s.layer}`,
    );
    await c.tx.execute(
      sql`insert into erp_stock_move(id,org_id,created_by,site_id,item_id,layer_id,on_date,doc_type,doc_id,qty,value)values(${v7()},${c.org},${c.user},${x.site},${x.item},${s.layer},${x.date},${x.docType},${x.doc},${-s.qty},${-s.cost})`,
    );
  }
  return out;
}

// ---- Vendors -----------------------------------------------------------------

export async function vendor(c: Ctx, x: Cmd<'vendor'>) {
  let gstin: string | null = null,
    state = x.stateCode;
  if (x.gstin) {
    const p = guard(() => parseGstin(x.gstin as string));
    gstin = p.gstin;
    if (state && state !== p.state) fail('GSTIN_STATE_MISMATCH');
    state = p.state;
  }
  if (!state) fail('STATE_REQUIRED');
  if (!x.id) {
    const id = v7();
    await c.tx.execute(
      sql`insert into erp_vendor(id,org_id,created_by,updated_by,code,name,gstin,state_code,payment_days,active)values(${id},${c.org},${c.user},${c.user},${x.code},${x.name},${gstin},${state},${x.paymentDays},${x.active})`,
    );
    return { id };
  }
  const now = (
    await rows<{ code: string; gstin: string | null }>(
      c.tx,
      sql`select code,gstin from erp_vendor where id=${x.id}`,
    )
  )[0];
  if (!now) fail('NOT_FOUND', 404);
  if (now.code !== x.code || now.gstin !== gstin) fail('IMMUTABLE_FIELD');
  const done = await c.tx.execute(
    sql`update erp_vendor set name=${x.name},payment_days=${x.paymentDays},active=${x.active},version=version+1,updated_at=now(),updated_by=${c.user} where id=${x.id} and version=${x.version ?? 0}`,
  );
  if (!done.rowCount) conflict();
  return { id: x.id };
}

async function activeVendor(c: Ctx, id: string) {
  const v = (
    await rows<{ active: boolean }>(
      c.tx,
      sql`select active from erp_vendor where id=${id}`,
    )
  )[0];
  if (!v) fail('VENDOR_NOT_FOUND', 404);
  if (!v.active) fail('VENDOR_INACTIVE');
}

// ---- Purchase orders ------------------------------------------------------------

export async function po(c: Ctx, x: Cmd<'po'>) {
  await site(c, x.site, x.unit);
  await activeVendor(c, x.vendor);
  const meta = await items(
    c,
    x.lines.map((l) => l.item),
  );
  if (new Set(x.lines.map((l) => l.item)).size !== x.lines.length)
    fail('DUPLICATE_LINE_ITEM');
  // E11: a line without a rate takes the vendor's list rate for the date; the
  // list rate is kept on every line so approvers see orders above it.
  const list = await listRates(
    c,
    x.vendor,
    x.date,
    x.lines.map((l) => l.item),
  );
  const id = v7(),
    no = await docNo(c, x.unit, 'po', x.date);
  await c.tx.execute(
    sql`insert into erp_po(id,org_id,created_by,updated_by,ou_id,site_id,vendor_id,doc_no,doc_date)values(${id},${c.org},${c.user},${c.user},${x.unit},${x.site},${x.vendor},${no},${x.date})`,
  );
  let n = 0;
  const taxRules = await purchaseRules(c);
  for (const l of x.lines) {
    const listed = list.get(l.item)?.rate ?? null;
    const rate = l.rate ?? listed;
    if (rate === null) fail('RATE_REQUIRED');
    let tax: number | null = null;
    try {
      tax = rateFor(meta.get(l.item)?.hsn as string, rate, x.date, taxRules);
    } catch {
      tax = null; // HSN outside the seeded rate master: taken from the vendor invoice
    }
    await c.tx.execute(
      sql`insert into erp_po_line(id,org_id,po_id,line_no,item_id,qty,rate,tax_bp,list_rate)values(${v7()},${c.org},${id},${++n},${l.item},${l.qty},${rate},${tax},${listed})`,
    );
  }
  return { id, docNo: no };
}

export async function approve(c: Ctx, x: Cmd<'approve'>) {
  const p = (
    await rows<{ status: string; by: string }>(
      c.tx,
      sql`select status,created_by "by" from erp_po where id=${x.po} for update`,
    )
  )[0];
  if (!p) fail('NOT_FOUND', 404);
  if (p.status !== 'draft') conflict('PO_NOT_DRAFT');
  // Maker-checker: an admin cannot approve their own order; the owner can
  // (single-person shops would otherwise be stuck).
  if (p.by === c.user && c.role !== 'owner') fail('MAKER_CHECKER', 403);
  const done = await c.tx.execute(
    sql`update erp_po set status='approved',approved_by=${c.user},approved_at=now(),version=version+1,updated_at=now(),updated_by=${c.user} where id=${x.po} and version=${x.version}`,
  );
  if (!done.rowCount) conflict();
  return { id: x.po };
}

export async function cancel(c: Ctx, x: Cmd<'cancel'>) {
  const p = (
    await rows<{ status: string }>(
      c.tx,
      sql`select status from erp_po where id=${x.po} for update`,
    )
  )[0];
  if (!p) fail('NOT_FOUND', 404);
  if (p.status === 'cancelled' || p.status === 'closed') conflict('PO_CLOSED');
  const got = await rows(
    c.tx,
    sql`select 1 from erp_po_line where po_id=${x.po} and received>0 limit 1`,
  );
  if (got.length) conflict('PO_PARTLY_RECEIVED');
  const done = await c.tx.execute(
    sql`update erp_po set status='cancelled',approved_by=null,approved_at=null,version=version+1,updated_at=now(),updated_by=${c.user} where id=${x.po} and version=${x.version}`,
  );
  if (!done.rowCount) conflict();
  return { id: x.po };
}

// ---- Goods receipt (GRC) -----------------------------------------------------

export async function grc(c: Ctx, x: Cmd<'grc'>) {
  await site(c, x.site, x.unit);
  await activeVendor(c, x.vendor);
  await periodOpen(c, x.unit, x.date);
  // Serialise concurrent entries for this supplier in this legal entity.
  // Supplier numbering commonly resets in April. A split delivery needs review.
  if (x.vendorRef) {
    const year =
      Number(x.date.slice(0, 4)) - (Number(x.date.slice(5, 7)) < 4 ? 1 : 0);
    await c.tx.execute(
      sql`select pg_advisory_xact_lock(hashtextextended(${[c.org, x.unit, x.vendor, year].join(':').toLowerCase()},0))`,
    );
    const previous = await rows(
      c.tx,
      sql`select 1 from erp_grc where org_id=${c.org}
      and ou_id=${x.unit} and vendor_id=${x.vendor}
      and doc_date>=${year + '-04-01'}::date and doc_date<${year + 1 + '-04-01'}::date
      and lower(btrim(vendor_ref))=lower(btrim(${x.vendorRef})) limit 1`,
    );
    if (previous.length && !x.splitDelivery) conflict('RECEIPT_REFERENCE_USED');
  }
  await items(
    c,
    x.lines.map((l) => l.item),
  );
  type PoLine = {
    id: string;
    item: string;
    qty: string;
    rate: string;
    received: string;
  };
  const poLines = new Map<string, PoLine>();
  if (x.po) {
    const p = (
      await rows<{
        status: string;
        vendor: string;
        site: string;
        unit: string;
        date: string;
      }>(
        c.tx,
        sql`select status,vendor_id vendor,site_id site,ou_id unit,doc_date::text date from erp_po where id=${x.po} for update`,
      )
    )[0];
    if (!p) fail('PO_NOT_FOUND', 404);
    if (p.status !== 'approved') conflict('PO_NOT_APPROVED');
    if (p.vendor !== x.vendor || p.site !== x.site || p.unit !== x.unit)
      fail('PO_MISMATCH');
    if (x.date < p.date) fail('RECEIPT_BEFORE_ORDER');
    for (const l of await rows<PoLine>(
      c.tx,
      sql`select id,item_id item,qty,rate,received from erp_po_line where po_id=${x.po} for update`,
    ))
      poLines.set(l.id, l);
  }
  // Styles of the items received and ordered, for alternate receipts.
  const styleOf = new Map(
    (
      await rows<{ id: string; style: string }>(
        c.tx,
        sql`select id,style_id style from erp_item where id in (${sql.join(
          [
            ...x.lines.map((l) => l.item),
            ...[...poLines.values()].map((l) => l.item),
          ].map((i) => sql`${i}::uuid`),
          sql`,`,
        )})`,
      )
    ).map((r) => [r.id, r.style]),
  );
  const id = v7(),
    no = await docNo(c, x.unit, 'grc', x.date);
  const posted: {
    item: string;
    qty: number;
    rate: number;
    value: number;
    poLine: string | null;
  }[] = [];
  const used = new Map<string, number>();
  for (const l of x.lines) {
    let rate = l.rate,
      poLine: string | null = null;
    if (x.po) {
      if (!l.poLine) fail('PO_LINE_REQUIRED');
      const pl = poLines.get(l.poLine);
      if (!pl) fail('PO_LINE_MISMATCH');
      guard(() =>
        receivedAgainst(
          { item: pl.item, style: styleOf.get(pl.item) ?? '' },
          { item: l.item, style: styleOf.get(l.item) ?? '' },
          l.alternate ?? false,
        ),
      );
      const already = Number(pl.received) + (used.get(pl.id) ?? 0);
      if (already + l.qty > Number(pl.qty)) fail('OVER_RECEIPT');
      used.set(pl.id, (used.get(pl.id) ?? 0) + l.qty);
      rate ??= Number(pl.rate);
      poLine = pl.id;
    } else if (l.poLine) fail('PO_LINE_WITHOUT_PO');
    if (rate === undefined) fail('RATE_REQUIRED');
    posted.push({
      item: l.item,
      qty: l.qty,
      rate,
      value: mulDiv(l.qty, rate, UNIT),
      poLine,
    });
  }
  const total = posted.reduce((a, l) => a + l.value, 0);
  await c.tx.execute(
    sql`insert into erp_grc(id,org_id,created_by,ou_id,site_id,vendor_id,po_id,doc_no,doc_date,vendor_ref,value)values(${id},${c.org},${c.user},${x.unit},${x.site},${x.vendor},${x.po ?? null},${no},${x.date},${x.vendorRef ?? null},${total})`,
  );
  let n = 0;
  for (const l of posted) {
    await c.tx.execute(
      sql`insert into erp_grc_line(id,org_id,grc_id,line_no,item_id,po_line_id,qty,rate,value)values(${v7()},${c.org},${id},${++n},${l.item},${l.poLine},${l.qty},${l.rate},${l.value})`,
    );
    await receive(c, {
      site: x.site,
      item: l.item,
      date: x.date,
      source: 'grc',
      doc: id,
      qty: l.qty,
      value: l.value,
    });
  }
  for (const [line, q] of used)
    await c.tx.execute(
      sql`update erp_po_line set received=received+${q} where id=${line}`,
    );
  if (x.po) {
    const open = await rows(
      c.tx,
      sql`select 1 from erp_po_line where po_id=${x.po} and received<qty limit 1`,
    );
    if (!open.length)
      await c.tx.execute(
        sql`update erp_po set status='closed',version=version+1,updated_at=now(),updated_by=${c.user} where id=${x.po}`,
      );
  }
  await outbox(c, 'grc.posted', id, {
    unit: x.unit,
    site: x.site,
    vendor: x.vendor,
    date: x.date,
    value: total,
  });
  return { id, docNo: no, value: total };
}

// ---- Stock transfers (delivery challan, same legal entity) ------------------

export async function send(c: Ctx, x: Cmd<'send'>) {
  if (x.from === x.to) fail('SAME_SITE');
  const [a, b] = [
    (
      await rows<{ ou: string; active: boolean }>(
        c.tx,
        sql`select ou_id ou,active from erp_site where id=${x.from}`,
      )
    )[0],
    (
      await rows<{ ou: string; active: boolean }>(
        c.tx,
        sql`select ou_id ou,active from erp_site where id=${x.to}`,
      )
    )[0],
  ];
  if (!a || !b) fail('SITE_NOT_FOUND', 404);
  // Goods moving between two GSTINs are a taxable supply: they need a tax invoice.
  if (a.ou !== x.unit || b.ou !== x.unit)
    fail('INTER_ENTITY_TRANSFER_NEEDS_INVOICE');
  if (!a.active || !b.active) fail('SITE_INACTIVE');
  await periodOpen(c, x.unit, x.date);
  await items(
    c,
    x.lines.map((l) => l.item),
  );
  if (new Set(x.lines.map((l) => l.item)).size !== x.lines.length)
    fail('DUPLICATE_LINE_ITEM');
  const id = v7(),
    no = await docNo(c, x.unit, 'transfer_out', x.date);
  // Cost every line first (FIFO at the sending site), then write the challan
  // once with its final value; the header value is never updated afterwards.
  const costed: { item: string; qty: number; cost: number; slices: unknown }[] =
    [];
  for (const l of x.lines) {
    const out = await issue(c, {
      site: x.from,
      item: l.item,
      date: x.date,
      docType: 'transfer_out',
      doc: id,
      qty: l.qty,
    });
    costed.push({
      item: l.item,
      qty: l.qty,
      cost: out.cost,
      slices: out.slices,
    });
  }
  const total = costed.reduce((a, l) => a + l.cost, 0);
  await c.tx.execute(
    sql`insert into erp_transfer(id,org_id,created_by,updated_by,ou_id,from_site,to_site,doc_no,doc_date,value)values(${id},${c.org},${c.user},${c.user},${x.unit},${x.from},${x.to},${no},${x.date},${total})`,
  );
  let n = 0;
  for (const l of costed)
    await c.tx.execute(
      sql`insert into erp_transfer_line(id,org_id,transfer_id,line_no,item_id,qty_sent,value_sent,slices)values(${v7()},${c.org},${id},${++n},${l.item},${l.qty},${l.cost},${JSON.stringify(l.slices)}::jsonb)`,
    );
  await outbox(c, 'transfer.sent', id, {
    unit: x.unit,
    from: x.from,
    to: x.to,
    date: x.date,
    value: total,
  });
  return { id, docNo: no, value: total, ewayBillRequired: ewbRequired(total) };
}

export async function receiveTransfer(c: Ctx, x: Cmd<'receive'>) {
  const t = (
    await rows<{ status: string; unit: string; to: string; date: string }>(
      c.tx,
      sql`select status,ou_id unit,to_site "to",doc_date::text date from erp_transfer where id=${x.transfer} for update`,
    )
  )[0];
  if (!t) fail('NOT_FOUND', 404);
  if (t.status !== 'in_transit') conflict('ALREADY_RECEIVED');
  if (x.date < t.date) fail('RECEIPT_BEFORE_DISPATCH');
  await periodOpen(c, t.unit, x.date);
  const all = await rows<{
    id: string;
    item: string;
    sent: string;
    value: string;
    slices: { qty: number; cost: number }[];
  }>(
    c.tx,
    sql`select id,item_id item,qty_sent sent,value_sent value,slices from erp_transfer_line where transfer_id=${x.transfer} order by line_no`,
  );
  const given = new Map(x.lines.map((l) => [l.line, l]));
  if (
    given.size !== x.lines.length ||
    all.length !== given.size ||
    all.some((l) => !given.has(l.id))
  )
    fail('RECEIVE_EVERY_LINE');
  const no = await docNo(c, t.unit, 'transfer_in', x.date);
  let shortageValue = 0;
  for (const l of all) {
    const got = given.get(l.id) as { qty: number; reason?: string };
    if (got.qty > Number(l.sent)) fail('OVER_RECEIPT');
    if (got.qty < Number(l.sent) && !got.reason)
      fail('SHORTAGE_REASON_REQUIRED');
    // Received pieces keep the cost of the lots they left with, oldest first.
    let left = got.qty,
      received = 0;
    for (const s of l.slices) {
      if (left === 0) break;
      const take = Math.min(left, s.qty);
      const value = take === s.qty ? s.cost : mulDiv(s.cost, take, s.qty);
      await receive(c, {
        site: t.to,
        item: l.item,
        date: x.date,
        source: 'transfer_in',
        doc: x.transfer,
        qty: take,
        value,
      });
      received += value;
      left -= take;
    }
    const short = Number(l.value) - received;
    shortageValue += short;
    await c.tx.execute(
      sql`update erp_transfer_line set qty_received=${got.qty},shortage_value=${short},shortage_reason=${got.qty < Number(l.sent) ? (got.reason ?? null) : null} where id=${l.id}`,
    );
  }
  const done = await c.tx.execute(
    sql`update erp_transfer set status='received',received_no=${no},received_on=${x.date},version=version+1,updated_at=now(),updated_by=${c.user} where id=${x.transfer} and version=${x.version}`,
  );
  if (!done.rowCount) conflict();
  await outbox(c, 'transfer.received', x.transfer, {
    unit: t.unit,
    site: t.to,
    date: x.date,
    shortageValue,
  });
  return { id: x.transfer, docNo: no, shortageValue };
}

// ---- Reads -------------------------------------------------------------------

export async function alternates(c: Ctx, x: Cmd<'alternates'>) {
  return {
    items: await rows(
      c.tx,
      sql`select i.id,i.sku,i.size,i.colour from erp_item i join erp_item o on o.style_id=i.style_id where o.id=${x.item} and i.active order by i.sku limit 200`,
    ),
  };
}

// Count variants only after paging styles. Both halves of the lookup stay
// in the caller's tenant transaction. Treat %, _ and backslash literally.
export async function searchStyles(c: Ctx, x: Cmd<'styles'>) {
  const code = x.q.toUpperCase();
  const styles = await rows(
    c.tx,
    sql`
    with page as materialized (
      select s.id,s.code,s.name,s.hsn,s.brand,s.category from erp_style s
      where s.org_id=${c.org} and (${x.q}='' or strpos(s.code,${code})>0
        or strpos(lower(s.name),lower(${x.q}))>0 or s.id in (
          select style_id from erp_item where org_id=${c.org} and (sku=${code} or barcode=${code})
        ))
      order by s.code limit 51 offset ${x.page * 50}
    )
    select p.*, (select count(*)::int from erp_item i where i.org_id=${c.org} and i.style_id=p.id) items
    from page p order by p.code`,
  );
  return {
    styles: styles.slice(0, 50),
    hasMore: styles.length > 50 && x.page < 1000,
  };
}

export async function lookup(c: Ctx, x: Cmd<'lookup'>) {
  const code = x.q.toUpperCase();
  // Resolve a scan against the tenant's unique indexes before attempting
  // a partial search. A product name must never outrank a barcode.
  const fields = sql`i.id,i.sku,i.size,i.colour,s.name style,s.hsn,i.mrp::int mrp,i.rsp::int rsp,i.wsp::int wsp`;
  const source = sql`from erp_item i join erp_style s on s.org_id=i.org_id and s.id=i.style_id
    where i.org_id=${c.org} and i.active`;
  const exact = await rows(
    c.tx,
    sql`select ${fields} ${source} and (i.barcode=${code} or i.sku=${code})
    order by (i.barcode=${code}) desc nulls last, i.sku`,
  );
  if (exact.length) return { items: exact };
  // First letters of each word also match: "kp" finds Kundan Pendant.
  const initials = /^[a-z]{2,6}$/i.test(x.q.trim());
  // Partial search: match style names once, then walk the shop's items in
  // SKU order and stop at 20. Joining items to styles first let the planner
  // compare every item with every style when a big import had left the row
  // counts stale (50,000 items x 5,000 styles timed out).
  return {
    items: await rows(
      c.tx,
      sql`select ${fields} from (
        select * from erp_item i where i.org_id=${c.org} and i.active
          and (starts_with(i.sku,${code}) or i.style_id in (
            select id from erp_style where org_id=${c.org} and (strpos(lower(name),lower(${x.q}))>0
              or (${initials}::boolean and starts_with(lower(regexp_replace(btrim(name),'([[:alnum:]])[[:alnum:]]*[^[:alnum:]]*',${'\\1'},'g')),lower(${x.q}))))))
        order by i.sku limit 20) i
      join erp_style s on s.org_id=i.org_id and s.id=i.style_id
      order by i.sku`,
    ),
  };
}

export async function stock(c: Ctx, x: Cmd<'stock'>) {
  return {
    stock: await rows(
      c.tx,
      sql`select l.site_id site,l.item_id item,i.sku,s.name style,sum(l.qty_left)::bigint::text qty,sum(l.value_left)::bigint::text value from erp_stock_layer l join erp_item i on i.id=l.item_id join erp_style s on s.id=i.style_id where l.qty_left>0 and (${x.site ?? null}::uuid is null or l.site_id=${x.site ?? null}::uuid) and (${x.q}='' or i.sku ilike ${'%' + x.q + '%'} or s.name ilike ${'%' + x.q + '%'}) group by l.site_id,l.item_id,i.sku,s.name order by i.sku limit 500`,
    ),
  };
}

export async function moves(c: Ctx, x: Cmd<'moves'>) {
  // Compute the closing quantity from all movements at this site. Searching
  // a receipt or changing dates must never reset the opening balance.
  const entries = await rows(
    c.tx,
    sql`with grouped as (
  select m.on_date,m.created_at,m.site_id site,m.doc_type,m.doc_id doc,
    sum(m.qty) qty,sum(m.value) value
  from erp_stock_move m where m.item_id=${x.item}
    and (${x.site ?? null}::uuid is null or m.site_id=${x.site ?? null}::uuid)
  group by m.on_date,m.site_id,m.doc_type,m.doc_id,m.created_at
  ), ledger as (
    select g.*,sum(g.qty) over(partition by site order by on_date,created_at,doc,doc_type rows unbounded preceding) balance
    from grouped g
  ), history as (
    select l.*,coalesce(b.doc_no,g.doc_no,t.doc_no,l.doc::text) reference
    from ledger l left join erp_bill b on b.id=l.doc and l.doc_type in ('sale','sale_return')
    left join erp_grc g on g.id=l.doc and l.doc_type='grc'
    left join erp_transfer t on t.id=l.doc and l.doc_type in ('transfer_in','transfer_out')
  )
  select on_date::text date,site,doc_type "docType",doc,reference,qty::text,value::text,balance::text
  from history where (${x.from ?? null}::date is null or on_date>=${x.from ?? null}::date)
    and (${x.to ?? null}::date is null or on_date<=${x.to ?? null}::date)
    and strpos(lower(concat_ws(' ',reference,doc,replace(doc_type,'_',' '))),lower(${x.q ?? ''}))>0
  order by on_date desc,created_at desc,doc desc,doc_type desc,site desc limit 501 offset ${(x.page ?? 0) * 500}`,
  );
  return { moves: entries.slice(0, 500), more: entries.length > 500 };
}

export async function documents(c: Ctx, x: Cmd<'documents'>) {
  const q =
    x.kind === 'po'
      ? sql`select p.id,p.doc_no "docNo",p.doc_date::text date,p.status,p.version,v.name vendor,p.vendor_id "vendorId",p.site_id site,(select json_agg(json_build_object('id',l.id,'item',l.item_id,'sku',i.sku,'uom',y.uom,'qty',l.qty,'received',l.received,'rate',l.rate,'listRate',l.list_rate) order by l.line_no) from erp_po_line l join erp_item i on i.id=l.item_id join erp_style y on y.id=i.style_id where l.po_id=p.id) lines from erp_po p join erp_vendor v on v.id=p.vendor_id order by p.created_at desc limit 50`
      : x.kind === 'grc'
        ? sql`select g.id,g.doc_no "docNo",g.doc_date::text date,g.value::text value,v.name vendor,g.site_id site,g.vendor_ref "vendorRef" from erp_grc g join erp_vendor v on v.id=g.vendor_id order by g.created_at desc limit 50`
        : sql`select t.id,t.doc_no "docNo",t.doc_date::text date,t.status,t.version,t.value::text value,t.from_site "from",t.to_site "to",t.received_no "receivedNo",(select json_agg(json_build_object('id',l.id,'sku',i.sku,'sent',l.qty_sent,'received',l.qty_received,'shortage',l.shortage_value) order by l.line_no) from erp_transfer_line l join erp_item i on i.id=l.item_id where l.transfer_id=t.id) lines from erp_transfer t order by t.created_at desc limit 50`;
  return { documents: await rows(c.tx, q) };
}

export async function vendors(c: Ctx) {
  return {
    vendors: await rows(
      c.tx,
      sql`select id,code,name,gstin,state_code "stateCode",payment_days "paymentDays",active,version from erp_vendor order by code`,
    ),
  };
}
