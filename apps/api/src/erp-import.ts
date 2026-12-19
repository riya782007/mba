import type { ErpCommand } from '@mba/contracts';
import type { ScopedTransaction } from '@mba/db';
import {
  ErpError,
  type ExistingMaster,
  type ExistingStyle,
  type ImportRow,
  planItemImport,
  skuFor,
} from '@mba/erp-core';
import { sql } from 'drizzle-orm';
import { v7 } from 'uuid';

import { fail } from './billing-book';

// E10: style x size x colour item master import with a dry run. The plan and
// every rule live in @mba/erp-core; this loads what already exists and writes
// the new styles and items in the request's one transaction.

type Ctx = { tx: ScopedTransaction; org: string; user: string; role: string };
type Cmd = Extract<ErpCommand, { action: 'importItems' }>;

const json = (values: Iterable<string>) => JSON.stringify([...new Set(values)]);

async function existing(tx: ScopedTransaction, rows: readonly ImportRow[]) {
  const up = (v: string | undefined) => (v ?? '').trim().toUpperCase();
  const codes = json(rows.map((r) => up(r.styleCode)).filter(Boolean));
  const barcodes = json(rows.map((r) => up(r.barcode)).filter(Boolean));
  const skus: string[] = [];
  for (const r of rows)
    try {
      skus.push(
        skuFor(up(r.styleCode), r.size?.trim() ?? '', r.colour?.trim() ?? ''),
      );
    } catch {
      /* the plan reports the row */
    }
  const styles = (
    await tx.execute<ExistingStyle>(
      sql`select code,name,hsn,uom,department,category,brand from erp_style where code = any(array(select jsonb_array_elements_text(${codes}::jsonb)))`,
    )
  ).rows;
  // Items of those styles, plus any item holding a SKU the file will generate
  // or a barcode in the file.
  const items = (
    await tx.execute<ExistingMaster['items'][number]>(
      sql`select s.code "styleCode",i.size,i.colour,i.sku,i.barcode from erp_item i join erp_style s on s.id=i.style_id
          where s.code = any(array(select jsonb_array_elements_text(${codes}::jsonb)))
             or i.sku = any(array(select jsonb_array_elements_text(${json(skus)}::jsonb)))
             or i.barcode = any(array(select jsonb_array_elements_text(${barcodes}::jsonb)))`,
    )
  ).rows;
  return { styles, items };
}

export async function importItems(c: Ctx, x: Cmd) {
  const rows = x.rows as ImportRow[];
  let plan;
  try {
    plan = planItemImport(rows, await existing(c.tx, rows));
  } catch (e) {
    if (e instanceof ErpError) fail(e.code);
    throw e;
  }
  if (x.dryRun) return { committed: false, ...plan };
  // The screen only offers Import after a clean dry run; anything that
  // changed since then is reported, never half-imported.
  if (plan.summary.errors) fail('IMPORT_HAS_ERRORS');
  if (!plan.newItems.length) fail('NOTHING_TO_IMPORT');

  const styleIds = new Map<string, string>(
    (
      await c.tx.execute<{ code: string; id: string }>(
        sql`select code,id from erp_style where code = any(array(select jsonb_array_elements_text(${json(plan.newItems.map((i) => i.styleCode))}::jsonb)))`,
      )
    ).rows.map((r) => [r.code, r.id]),
  );
  for (const s of plan.newStyles) {
    const id = v7();
    styleIds.set(s.code, id);
    await c.tx.execute(
      sql`insert into erp_style(id,org_id,created_by,updated_by,code,name,hsn,uom,department,category,brand)values(${id},${c.org},${c.user},${c.user},${s.code},${s.name},${s.hsn},${s.uom},${s.department},${s.category},${s.brand})`,
    );
  }
  for (let at = 0; at < plan.newItems.length; at += 200) {
    const values = plan.newItems.slice(at, at + 200).map((i) => {
      const style = styleIds.get(i.styleCode);
      if (!style) throw new Error('style missing for planned item');
      return sql`(${v7()},${c.org},${c.user},${c.user},${style},${i.size},${i.colour},${i.sku},${i.barcode},${i.mrp},${i.rsp},${i.wsp})`;
    });
    await c.tx.execute(
      sql`insert into erp_item(id,org_id,created_by,updated_by,style_id,size,colour,sku,barcode,mrp,rsp,wsp)values${sql.join(values, sql`,`)}`,
    );
  }
  return { committed: true, summary: plan.summary };
}
