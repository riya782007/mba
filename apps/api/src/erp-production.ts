import type { ErpCommand } from '@mba/contracts';
import {
  type BomLine,
  costSheet as sheet,
  fromInclusive,
  materialUnitCost,
  mulDiv,
  rateFor,
  requirement,
  UNIT,
} from '@mba/erp-core';
import { sql } from 'drizzle-orm';
import { v7 } from 'uuid';

import { fail } from './billing-book';
import { purchaseRules } from './erp-gst-rates';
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

// ERP E6 production through job workers: versioned BOMs, job orders with the
// material requirement (shrinkage included), material issue and return at
// FIFO cost, finished goods received at landed cost, cancellation and closure.

type Cmd<A extends ErpCommand['action']> = Extract<ErpCommand, { action: A }>;
const conflict = (): never => fail('VERSION_CONFLICT', 409);
type Job = {
  id: string;
  ou: string;
  site: string;
  jobber: string;
  item: string;
  bom: string;
  no: string;
  qty: string;
  rate: string;
  received: string;
  cancelled: string;
  status: string;
  version: number;
};

async function job(c: Ctx, id: string, version?: number) {
  const j = (
    await rows<Job>(
      c.tx,
      sql`select id,ou_id ou,site_id site,jobber_id jobber,item_id item,bom_id bom,doc_no no,qty,rate,qty_received received,qty_cancelled cancelled,status,version from erp_job_order where id=${id} for update`,
    )
  )[0];
  if (!j) fail('JOB_NOT_FOUND', 404);
  if (version !== undefined && j.version !== version) conflict();
  if (j.status !== 'open') fail('JOB_NOT_OPEN', 409);
  return j;
}

const pending = (j: Job) =>
  Number(j.qty) - Number(j.received) - Number(j.cancelled);

async function materials(c: Ctx, jobId: string) {
  return rows<{
    id: string;
    item: string;
    required: string;
    issued: string;
    issuedValue: string;
    returned: string;
    returnedValue: string;
  }>(
    c.tx,
    sql`select id,item_id item,required,issued,issued_value "issuedValue",returned,returned_value "returnedValue" from erp_job_material where job_id=${jobId}`,
  );
}

// Material value still at the job worker, less what earlier receipts consumed.
async function wip(c: Ctx, jobId: string) {
  const r = (
    await rows<{ v: string }>(
      c.tx,
      sql`select (coalesce((select sum(issued_value-returned_value) from erp_job_material where job_id=${jobId}),0)-coalesce((select sum(material_value) from erp_job_doc where job_id=${jobId} and kind in ('receipt','close')),0))::bigint::text v`,
    )
  )[0];
  return Number(r?.v ?? 0);
}

export async function bom(c: Ctx, x: Cmd<'bom'>) {
  const ids = [x.item, ...x.lines.map((l) => l.material)];
  if (new Set(x.lines.map((l) => l.material)).size !== x.lines.length)
    fail('DUPLICATE_LINE');
  if (x.lines.some((l) => l.material === x.item)) fail('BOM_SELF_REFERENCE');
  const found = await rows<{ n: number }>(
    c.tx,
    sql`select count(*)::int n from erp_item where id = any(${`{${[...new Set(ids)].join(',')}}`}::uuid[])`,
  );
  if (found[0]?.n !== new Set(ids).size) fail('ITEM_NOT_FOUND', 404);
  guard(() => requirement(1, x.lines));
  const next =
    Number(
      (
        await rows<{ v: number }>(
          c.tx,
          sql`select coalesce(max(version),0)::int v from erp_bom where item_id=${x.item}`,
        )
      )[0]?.v ?? 0,
    ) + 1;
  const id = v7();
  await c.tx.execute(
    sql`insert into erp_bom(id,org_id,created_by,item_id,version,lines,charge_per_piece)values(${id},${c.org},${c.user},${x.item},${next},${JSON.stringify(x.lines)}::jsonb,${x.chargePerPiece})`,
  );
  return { id, version: next };
}

export async function boms(c: Ctx) {
  return {
    boms: await rows(
      c.tx,
      sql`select b.id,b.item_id item,i.sku,b.version,b.lines,b.charge_per_piece "chargePerPiece",(select json_agg(json_build_object('id',m.id,'sku',m.sku)) from erp_item m where m.id in (select (l->>'material')::uuid from jsonb_array_elements(b.lines) l)) materials from erp_bom b join erp_item i on i.id=b.item_id where b.version=(select max(version) from erp_bom x where x.item_id=b.item_id) order by i.sku`,
    ),
  };
}

export async function jobOrder(c: Ctx, x: Cmd<'jobOrder'>) {
  await siteIn(c, x.site, x.unit);
  const v = (
    await rows<{ active: boolean }>(
      c.tx,
      sql`select active from erp_vendor where id=${x.jobber}`,
    )
  )[0];
  if (!v) fail('VENDOR_NOT_FOUND', 404);
  if (!v.active) fail('VENDOR_INACTIVE');
  const b = (
    await rows<{ id: string; lines: BomLine[]; charge: string }>(
      c.tx,
      sql`select id,lines,charge_per_piece charge from erp_bom where item_id=${x.item} order by version desc limit 1`,
    )
  )[0];
  if (!b) fail('NO_BOM', 409);
  const need = guard(() => requirement(x.pieces, b.lines));
  const id = v7(),
    no = await docNo(c, x.unit, 'job_order', x.date);
  await c.tx.execute(
    sql`insert into erp_job_order(id,org_id,created_by,updated_by,ou_id,site_id,jobber_id,item_id,bom_id,doc_no,doc_date,qty,rate)values(${id},${c.org},${c.user},${c.user},${x.unit},${x.site},${x.jobber},${x.item},${b.id},${no},${x.date},${x.pieces * UNIT},${x.rate ?? Number(b.charge)})`,
  );
  for (const [item, qty] of Object.entries(need))
    await c.tx.execute(
      sql`insert into erp_job_material(id,org_id,job_id,item_id,required)values(${v7()},${c.org},${id},${item},${qty})`,
    );
  return { id, docNo: no, requirement: need };
}

export async function jobIssue(c: Ctx, x: Cmd<'jobIssue'>) {
  const j = await job(c, x.job);
  await periodOpen(c, j.ou, x.date);
  const mats = new Map((await materials(c, j.id)).map((m) => [m.item, m]));
  const doc = v7();
  let value = 0;
  const out: { material: string; qty: number; value: number }[] = [];
  for (const l of x.lines) {
    const m = mats.get(l.material);
    if (!m) fail('NOT_IN_BOM');
    // Up to what the BOM needs for the pieces still to come, net of returns.
    const allowed =
      Number(m.required) - (Number(m.issued) - Number(m.returned));
    if (l.qty > allowed) fail('ISSUE_EXCEEDS_REQUIREMENT');
    const cost = (
      await issue(c, {
        site: j.site,
        item: l.material,
        date: x.date,
        docType: 'production',
        doc,
        qty: l.qty,
      })
    ).cost;
    await c.tx.execute(
      sql`update erp_job_material set issued=issued+${l.qty},issued_value=issued_value+${cost} where id=${m.id}`,
    );
    value += cost;
    out.push({ material: l.material, qty: l.qty, value: cost });
  }
  await c.tx.execute(
    sql`insert into erp_job_doc(id,org_id,created_by,job_id,kind,doc_date,material_value,lines)values(${doc},${c.org},${c.user},${j.id},'issue',${x.date},${value},${JSON.stringify(out)}::jsonb)`,
  );
  await outbox(c, 'job.issued', doc, {
    unit: j.ou,
    site: j.site,
    date: x.date,
    value,
    no: j.no,
  });
  return { id: doc, value };
}

export async function jobReturn(c: Ctx, x: Cmd<'jobReturn'>) {
  const j = await job(c, x.job);
  await periodOpen(c, j.ou, x.date);
  const mats = new Map((await materials(c, j.id)).map((m) => [m.item, m]));
  const doc = v7();
  let value = 0;
  const out: { material: string; qty: number; value: number }[] = [];
  for (const l of x.lines) {
    const m = mats.get(l.material);
    if (!m) fail('NOT_IN_BOM');
    const out_ = Number(m.issued) - Number(m.returned);
    if (l.qty > out_) fail('RETURN_EXCEEDS_ISSUE');
    // Back at the average cost it went out at; the last unit takes the rest.
    const left = Number(m.issuedValue) - Number(m.returnedValue);
    const v =
      l.qty === out_
        ? left
        : mulDiv(Number(m.issuedValue), l.qty, Number(m.issued));
    await receive(c, {
      site: j.site,
      item: l.material,
      date: x.date,
      source: 'production',
      doc,
      qty: l.qty,
      value: Math.min(v, left),
    });
    await c.tx.execute(
      sql`update erp_job_material set returned=returned+${l.qty},returned_value=returned_value+${Math.min(v, left)} where id=${m.id}`,
    );
    value += Math.min(v, left);
    out.push({ material: l.material, qty: l.qty, value: Math.min(v, left) });
  }
  // Material already turned into finished goods cannot come back too.
  if ((await wip(c, j.id)) < 0) fail('RETURN_EXCEEDS_WIP');
  await c.tx.execute(
    sql`insert into erp_job_doc(id,org_id,created_by,job_id,kind,doc_date,material_value,lines)values(${doc},${c.org},${c.user},${j.id},'return',${x.date},${value},${JSON.stringify(out)}::jsonb)`,
  );
  await outbox(c, 'job.returned', doc, {
    unit: j.ou,
    site: j.site,
    date: x.date,
    value,
    no: j.no,
  });
  return { id: doc, value };
}

// Finished pieces in: landed cost = share of material at the job worker +
// job charges at the order rate. The last pieces take all remaining material.
export async function jobReceive(c: Ctx, x: Cmd<'jobReceive'>) {
  const j = await job(c, x.job);
  await periodOpen(c, j.ou, x.date);
  const qty = x.pieces * UNIT;
  const before = pending(j);
  if (qty > before) fail('RECEIPT_EXCEEDS_ORDER');
  const atJobber = await wip(c, j.id);
  const material = qty === before ? atJobber : mulDiv(atJobber, qty, before);
  const charges = x.pieces * Number(j.rate);
  const doc = v7(),
    no = await docNo(c, j.ou, 'job_receipt', x.date);
  await receive(c, {
    site: j.site,
    item: j.item,
    date: x.date,
    source: 'production',
    doc,
    qty,
    value: material + charges,
  });
  await c.tx.execute(
    sql`insert into erp_job_doc(id,org_id,created_by,job_id,kind,doc_no,doc_date,qty,material_value,charges)values(${doc},${c.org},${c.user},${j.id},'receipt',${no},${x.date},${qty},${material},${charges})`,
  );
  await c.tx.execute(
    sql`update erp_job_order set qty_received=qty_received+${qty},version=version+1,updated_at=now(),updated_by=${c.user} where id=${j.id}`,
  );
  await outbox(c, 'job.received', doc, {
    unit: j.ou,
    site: j.site,
    date: x.date,
    value: material,
    charges,
    jobber: j.jobber,
    no,
  });
  return {
    id: doc,
    docNo: no,
    material,
    charges,
    perPiece: mulDiv(material + charges, 1, x.pieces),
  };
}

// Cancel pieces not yet made: the requirement shrinks by what those pieces
// would have used, so the material allowance to return is visible.
export async function jobCancel(c: Ctx, x: Cmd<'jobCancel'>) {
  const j = await job(c, x.job, x.version);
  const qty = x.pieces * UNIT;
  if (qty > pending(j)) fail('CANCEL_EXCEEDS_PENDING');
  const b = (
    await rows<{ lines: BomLine[] }>(
      c.tx,
      sql`select lines from erp_bom where id=${j.bom}`,
    )
  )[0];
  const less = guard(() => requirement(x.pieces, b?.lines ?? []));
  for (const [item, q] of Object.entries(less))
    await c.tx.execute(
      sql`update erp_job_material set required=greatest(required-${q},0) where job_id=${j.id} and item_id=${item}`,
    );
  await c.tx.execute(
    sql`update erp_job_order set qty_cancelled=qty_cancelled+${qty},version=version+1,updated_at=now(),updated_by=${c.user} where id=${j.id}`,
  );
  await c.tx.execute(
    sql`insert into erp_job_doc(id,org_id,created_by,job_id,kind,doc_date,qty,lines)values(${v7()},${c.org},${c.user},${j.id},'cancel',${x.date},${qty},${JSON.stringify(Object.entries(less).map(([material, q]) => ({ material, qty: q })))}::jsonb)`,
  );
  return { id: j.id, materialToReturn: less };
}

// Close: nothing more will come. Material still at the job worker that was not
// returned is written off as production wastage.
export async function jobClose(c: Ctx, x: Cmd<'jobClose'>) {
  const j = await job(c, x.job, x.version);
  await periodOpen(c, j.ou, x.date);
  const left = await wip(c, j.id);
  const doc = v7();
  const rest = pending(j);
  await c.tx.execute(
    sql`insert into erp_job_doc(id,org_id,created_by,job_id,kind,doc_date,qty,material_value)values(${doc},${c.org},${c.user},${j.id},'close',${x.date},${rest},${left})`,
  );
  await c.tx.execute(
    sql`update erp_job_order set status='closed',qty_cancelled=qty_cancelled+${rest},version=version+1,updated_at=now(),updated_by=${c.user} where id=${j.id}`,
  );
  await outbox(c, 'job.closed', doc, {
    unit: j.ou,
    site: j.site,
    date: x.date,
    value: left,
    no: j.no,
  });
  return { id: j.id, wastage: left };
}

export async function jobs(c: Ctx) {
  const list = await rows<Record<string, unknown>>(
    c.tx,
    sql`select j.id,j.doc_no "docNo",j.doc_date::text date,j.status,j.version,j.qty,j.qty_received received,j.qty_cancelled cancelled,j.rate,i.sku,v.name jobber,j.site_id site,
      (select json_agg(json_build_object('material',m.item_id,'sku',mi.sku,'required',m.required,'issued',m.issued,'returned',m.returned,'issuedValue',m.issued_value,'returnedValue',m.returned_value) order by mi.sku) from erp_job_material m join erp_item mi on mi.id=m.item_id where m.job_id=j.id) materials
      from erp_job_order j join erp_item i on i.id=j.item_id join erp_vendor v on v.id=j.jobber_id order by j.created_at desc limit 100`,
  );
  for (const j of list) j.wip = await wip(c, j.id as string);
  return { jobs: list };
}

// Cost sheet for a finished item from its latest BOM: each material at the
// average cost of stock on hand, or its last receipt when none is left.
export async function costSheet(c: Ctx, x: Cmd<'costSheet'>) {
  const date =
    x.date ??
    new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Kolkata',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date());
  const item = (
    await rows<{ sku: string; hsn: string; mrp: string; rsp: string }>(
      c.tx,
      sql`select i.sku,s.hsn,i.mrp,i.rsp from erp_item i join erp_style s on s.id=i.style_id where i.id=${x.item}`,
    )
  )[0];
  if (!item) fail('ITEM_NOT_FOUND', 404);
  const b = (
    await rows<{ version: number; lines: BomLine[]; charge: string }>(
      c.tx,
      sql`select version,lines,charge_per_piece charge from erp_bom where item_id=${x.item} order by version desc limit 1`,
    )
  )[0];
  if (!b) fail('BOM_NOT_FOUND', 404);
  const ids = [...new Set(b.lines.map((l) => l.material))];
  const costs = await rows<{
    id: string;
    sku: string;
    stock: { qty: string; value: string } | null;
    last: { qty: string; value: string } | null;
  }>(
    c.tx,
    sql`select m.id,m.sku,
      (select json_build_object('qty',sum(l.qty_left)::text,'value',sum(l.value_left)::text)
       from erp_stock_layer l where l.item_id=m.id and l.qty_left>0 having sum(l.qty_left)>0) stock,
      (select json_build_object('qty',l.qty_in::text,'value',l.value_in::text)
       from erp_stock_layer l where l.item_id=m.id and l.qty_in>0 order by l.received_on desc,l.id desc limit 1) last
      from erp_item m where m.id in (${sql.join(
        ids.map((i) => sql`${i}::uuid`),
        sql`,`,
      )})`,
  );
  const byId = new Map(
    costs.map((r) => [
      r.id,
      { sku: r.sku, ...guard(() => materialUnitCost(r.stock, r.last)) },
    ]),
  );
  const unitCost = Object.fromEntries(
    ids.map((id) => [id, byId.get(id)?.unitCost ?? null]),
  );
  const rsp = Number(item.rsp);
  const taxRules = await purchaseRules(c);
  const out = guard(() =>
    sheet({
      bom: b.lines,
      unitCost,
      chargePerPiece: Number(b.charge),
      overheadPerPiece: x.overheadPerPiece,
      pricing: x.pricing,
      gstRateFor: (t) => rateFor(item.hsn, t, date, taxRules),
      currentRsp: rsp,
      currentRate: fromInclusive(item.hsn, rsp, date, taxRules).rate,
    }),
  );
  return {
    item: x.item,
    sku: item.sku,
    mrp: Number(item.mrp),
    bomVersion: b.version,
    ...out,
    lines: out.lines.map((l) => {
      const r = byId.get(l.material);
      return {
        ...l,
        sku: r?.sku ?? l.material,
        source: r?.source ?? null,
      };
    }),
    missing: out.missing.map((m) => byId.get(m)?.sku ?? m),
  };
}
