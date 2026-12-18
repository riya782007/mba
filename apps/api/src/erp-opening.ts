import type { ErpCommand } from '@mba/contracts';
import {
  ErpError,
  type OpeningItem,
  type OpeningRow,
  planOpeningStock,
} from '@mba/erp-core';
import { sql } from 'drizzle-orm';
import { v7 } from 'uuid';

import { fail } from './billing-book';
import { type Ctx, outbox, periodOpen, receive, rows, site } from './erp-stock';

// E13: opening stock import with a dry run. Rules in @mba/erp-core
// (opening.ts). One document, its FIFO layers and movements, and the outbox
// event for the journal (Dr Inventory, Cr Opening balance) in one transaction.

type Cmd = Extract<ErpCommand, { action: 'openingStock' }>;

export async function openingStock(c: Ctx, x: Cmd) {
  await site(c, x.site, x.unit);
  const codes = JSON.stringify([
    ...new Set(x.rows.map((r) => (r.sku ?? '').trim().toUpperCase())),
  ]);
  const items = await rows<OpeningItem>(
    c.tx,
    sql`select i.id,i.sku,i.barcode,s.uom from erp_item i join erp_style s on s.id=i.style_id
        where i.sku = any(array(select jsonb_array_elements_text(${codes}::jsonb)))
           or i.barcode = any(array(select jsonb_array_elements_text(${codes}::jsonb)))`,
  );
  const opened = new Set(
    (
      await rows<{ item: string }>(
        c.tx,
        sql`select distinct item_id item from erp_stock_layer where site_id=${x.site} and source_type='opening'`,
      )
    ).map((r) => r.item),
  );
  let plan;
  try {
    plan = planOpeningStock(x.rows as OpeningRow[], items, opened);
  } catch (e) {
    if (e instanceof ErpError) fail(e.code);
    throw e;
  }
  if (x.dryRun) return { committed: false, ...plan };
  if (plan.summary.errors) fail('IMPORT_HAS_ERRORS');
  if (!plan.lines.length) fail('NOTHING_TO_IMPORT');
  await periodOpen(c, x.unit, x.date);
  const id = v7();
  await c.tx.execute(
    sql`insert into erp_opening_stock(id,org_id,created_by,ou_id,site_id,on_date,lines,qty,value)values(${id},${c.org},${c.user},${x.unit},${x.site},${x.date},${plan.lines.length},${plan.summary.qty},${plan.summary.value})`,
  );
  for (const l of plan.lines)
    await receive(c, {
      site: x.site,
      item: l.item,
      date: x.date,
      source: 'opening',
      doc: id,
      qty: l.qty,
      value: l.value,
    });
  await outbox(c, 'opening.posted', id, {
    unit: x.unit,
    site: x.site,
    date: x.date,
    value: plan.summary.value,
  });
  return { committed: true, id, summary: plan.summary };
}

export async function openings(c: Ctx) {
  return {
    openings: await rows(
      c.tx,
      sql`select o.id,o.on_date::text date,s.code site,o.lines,o.qty::text qty,o.value::text value,o.created_at "createdAt"
          from erp_opening_stock o join erp_site s on s.id=o.site_id order by o.created_at desc limit 50`,
    ),
  };
}
