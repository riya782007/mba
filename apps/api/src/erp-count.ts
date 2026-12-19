import type { ErpCommand } from '@mba/contracts';
import {
  type BookStock,
  type CountItem,
  type CountRow,
  ErpError,
  mulDiv,
  planStockCount,
  UNIT,
} from '@mba/erp-core';
import { sql } from 'drizzle-orm';
import { v7 } from 'uuid';

import { fail } from './billing-book';
import {
  type Ctx,
  issue,
  lockItem,
  outbox,
  periodOpen,
  receive,
  rows,
  site,
} from './erp-stock';

// E16: stock count (physical stock audit) with a dry run. Rules in
// @mba/erp-core (count.ts). One document, its lines, the stock taken out at
// FIFO cost or brought in as a new layer, and the outbox event for the
// journal (against Stock shortage and damage) in one transaction.

type Cmd<A extends ErpCommand['action']> = Extract<ErpCommand, { action: A }>;

// Book stock at a site: FIFO layers on hand less stock sold short.
async function bookStock(c: Ctx, siteId: string, only?: string[]) {
  const ids = only ? JSON.stringify(only) : null;
  const list = await rows<{
    item: string;
    sku: string;
    qty: string;
    value: string;
  }>(
    c.tx,
    sql`select i.id item,i.sku,(coalesce(l.qty,0)-coalesce(d.qty,0))::text qty,coalesce(l.value,0)::text value
        from (select item_id,sum(qty_left) qty,sum(value_left) value from erp_stock_layer where site_id=${siteId} and qty_left>0 group by item_id) l
        full join (select item_id,sum(qty_left) qty from erp_stock_deficit where site_id=${siteId} and qty_left>0 group by item_id) d using(item_id)
        join erp_item i on i.id=item_id
        where ${ids}::jsonb is null or item_id = any(array(select jsonb_array_elements_text(${ids}::jsonb)::uuid))`,
  );
  return list;
}

export async function stockCount(c: Ctx, x: Cmd<'stockCount'>) {
  await site(c, x.site, x.unit);
  // One count at a time per site, so two uploads cannot both adjust it.
  if (!x.dryRun)
    await c.tx.execute(
      sql`select pg_advisory_xact_lock(hashtextextended(${'erp-count:' + x.site},0))`,
    );
  const codes = JSON.stringify([
    ...new Set(x.rows.map((r) => (r.sku ?? '').trim().toUpperCase())),
  ]);
  const items = await rows<CountItem>(
    c.tx,
    sql`select i.id,i.sku,i.barcode,s.uom from erp_item i join erp_style s on s.id=i.style_id
        where i.sku = any(array(select jsonb_array_elements_text(${codes}::jsonb)))
           or i.barcode = any(array(select jsonb_array_elements_text(${codes}::jsonb)))`,
  );
  const held = await bookStock(
    c,
    x.site,
    x.full ? undefined : items.map((i) => i.id),
  );
  const book = new Map<string, BookStock>(
    held.map((r) => [r.item, { qty: Number(r.qty), value: Number(r.value) }]),
  );
  const lastCost = new Map<string, number>();
  if (items.length)
    for (const r of await rows<{ item: string; qty: string; value: string }>(
      c.tx,
      sql`select distinct on (item_id) item_id item,qty_in::text qty,value_in::text value
          from erp_stock_layer where qty_in>0 and item_id in (${sql.join(
            items.map((i) => sql`${i.id}::uuid`),
            sql`,`,
          )}) order by item_id,received_on desc,seq desc`,
    ))
      lastCost.set(r.item, mulDiv(Number(r.value), UNIT, Number(r.qty)));
  let plan;
  try {
    plan = planStockCount(x.rows as CountRow[], items, book, lastCost, {
      full: x.full,
      skus: new Map(held.map((r) => [r.item, r.sku])),
    });
  } catch (e) {
    if (e instanceof ErpError) fail(e.code);
    throw e;
  }
  if (x.dryRun) return { committed: false, ...plan };
  if (plan.summary.errors) fail('IMPORT_HAS_ERRORS');
  if (!plan.lines.length) fail('NOTHING_TO_COUNT');
  await periodOpen(c, x.unit, x.date);
  const id = v7();
  const done: {
    item: string;
    book: number;
    counted: number;
    diff: number;
    value: number;
  }[] = [];
  for (const l of plan.lines) {
    // Re-read the book under the item lock: a bill since the check means the
    // count no longer matches the shelf, so it has to be checked again.
    await lockItem(c, x.site, l.item);
    const now = (await bookStock(c, x.site, [l.item]))[0];
    if (Number(now?.qty ?? 0) !== l.book) fail('STOCK_CHANGED', 409);
    let value = 0;
    if (l.diff < 0) {
      const out = await issue(c, {
        site: x.site,
        item: l.item,
        date: x.date,
        docType: 'adjustment',
        doc: id,
        qty: -l.diff,
      });
      value = -out.slices.reduce((a, s) => a + s.cost, 0);
    } else if (l.diff > 0) {
      await receive(c, {
        site: x.site,
        item: l.item,
        date: x.date,
        source: 'adjustment',
        doc: id,
        qty: l.diff,
        value: l.value,
      });
      value = l.value;
    }
    done.push({
      item: l.item,
      book: l.book,
      counted: l.counted,
      diff: l.diff,
      value,
    });
  }
  const short = done.filter((l) => l.diff < 0);
  const excess = done.filter((l) => l.diff > 0);
  const totals = {
    shortQty: short.reduce((a, l) => a - l.diff, 0),
    shortValue: short.reduce((a, l) => a - l.value, 0),
    excessQty: excess.reduce((a, l) => a + l.diff, 0),
    excessValue: excess.reduce((a, l) => a + l.value, 0),
  };
  await c.tx.execute(
    sql`insert into erp_stock_count(id,org_id,created_by,ou_id,site_id,on_date,full_count,note,lines,short_qty,short_value,excess_qty,excess_value)
        values(${id},${c.org},${c.user},${x.unit},${x.site},${x.date},${x.full},${x.note || null},${done.length},${totals.shortQty},${totals.shortValue},${totals.excessQty},${totals.excessValue})`,
  );
  let n = 0;
  for (const l of done)
    await c.tx.execute(
      sql`insert into erp_stock_count_line(id,org_id,count_id,line_no,item_id,book_qty,counted_qty,diff_qty,value)
          values(${v7()},${c.org},${id},${++n},${l.item},${l.book},${l.counted},${l.diff},${l.value})`,
    );
  if (totals.shortValue || totals.excessValue)
    await outbox(c, 'count.posted', id, {
      unit: x.unit,
      site: x.site,
      date: x.date,
      short: totals.shortValue,
      excess: totals.excessValue,
    });
  return {
    committed: true,
    id,
    summary: { ...plan.summary, ...totals },
  };
}

export async function stockCounts(c: Ctx, x: Cmd<'stockCounts'>) {
  return {
    counts: await rows(
      c.tx,
      sql`select k.id,k.on_date::text date,s.code site,k.full_count "full",k.note,k.lines,
          k.short_qty::text "shortQty",k.short_value::text "shortValue",k.excess_qty::text "excessQty",k.excess_value::text "excessValue",k.created_at "createdAt"
          from erp_stock_count k join erp_site s on s.id=k.site_id
          where ${x.site ?? null}::uuid is null or k.site_id=${x.site ?? null}::uuid
          order by k.created_at desc limit 50`,
    ),
  };
}

export async function stockCountLines(c: Ctx, x: Cmd<'stockCountLines'>) {
  return {
    lines: await rows(
      c.tx,
      sql`select l.line_no line,i.sku,y.name style,l.book_qty::text book,l.counted_qty::text counted,l.diff_qty::text diff,l.value::text value
          from erp_stock_count_line l join erp_item i on i.id=l.item_id join erp_style y on y.id=i.style_id
          where l.count_id=${x.id} order by l.diff_qty,l.line_no`,
    ),
  };
}
