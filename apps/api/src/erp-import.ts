import type { ErpCommand } from '@mba/contracts';
import type { ScopedTransaction } from '@mba/db';
import {
  type CatalogueBinding,
  catalogueBindings,
  catalogueRows,
  type CatalogueVariant,
  ErpError,
  type ExistingMaster,
  type ExistingStyle,
  type ImportRow,
  planCatalogue,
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
type CatalogueCmd = Extract<ErpCommand, { action: 'catalogueImport' }>;

const IMPORT_MAX = 1000;
const json = (values: Iterable<string>) => JSON.stringify([...new Set(values)]);

async function existing(
  tx: ScopedTransaction,
  rows: readonly ImportRow[],
  shelf?: string[],
) {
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
  const identifiers = shelf ? json([...skus, ...shelf.map(up)]) : null;
  const items = (
    await tx.execute<
      ExistingMaster['items'][number] & {
        variant: string | null;
        active: boolean;
      }
    >(
      sql`select s.code "styleCode",i.size,i.colour,i.sku,i.barcode,i.variant_id variant,(i.active and s.active) active from erp_item i join erp_style s on s.id=i.style_id
          where s.code = any(array(select jsonb_array_elements_text(${codes}::jsonb)))
             or i.sku = any(array(select jsonb_array_elements_text(${identifiers ?? json(skus)}::jsonb)))
             or i.barcode = any(array(select jsonb_array_elements_text(${identifiers ?? barcodes}::jsonb)))`,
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

// One item list: the shop's catalogue variants (made from supplier bills and
// used by billing and labels) become ERP items, 1,000 at a time, each linked
// to its variant. Rows with a problem are listed and skipped (their style
// waits whole); the rest come in. A variant whose item is already in the
// master is linked to it. Running it again picks up the next ones.
export async function catalogueImport(c: Ctx, x: CatalogueCmd) {
  const billingHsn = (
    await c.tx.execute<{ hsn: string | null }>(
      sql`select config->'tax'->>'hsn' hsn from billing_settings limit 1`,
    )
  ).rows[0]?.hsn;
  const hsn = x.hsn ?? billingHsn ?? null;
  if (!hsn || !/^[0-9]{4}([0-9]{2}){0,2}$/.test(hsn))
    fail('DEFAULT_HSN_REQUIRED');
  // Serialize with website publication and other catalogue imports for this shop.
  if (!x.dryRun)
    await c.tx.execute(
      sql`select pg_advisory_xact_lock(hashtextextended(${c.org}::uuid::text,1))`,
    );
  const waiting =
    (
      await c.tx.execute<{ n: number }>(
        sql`select count(*)::int n from variant v where not exists(select 1 from erp_item i where i.variant_id=v.id)`,
      )
    ).rows[0]?.n ?? 0;
  const variants = (
    await c.tx.execute<CatalogueVariant>(
      sql`select v.id variant,p.id product,p.article,p.name,p.unit,v.size,v.colour,v.sku,v.rate_paise::int rate,p.details->>'hsn' hsn
          from variant v join product p on p.id=v.product_id
          where not exists(select 1 from erp_item i where i.variant_id=v.id)
          order by p.article,p.id,v.colour,v.size,v.id limit ${IMPORT_MAX}`,
    )
  ).rows;
  if (!variants.length)
    return { committed: false, waiting: 0, hsn, summary: null, results: [] };
  const bindings = catalogueBindings(
    (
      await c.tx.execute<CatalogueBinding>(
        sql`select distinct v.product_id product, s.code "styleCode"
          from erp_item i join variant v on v.org_id=i.org_id and v.id=i.variant_id
          join erp_style s on s.org_id=i.org_id and s.id=i.style_id
          where i.org_id=${c.org} and i.variant_id is not null`,
      )
    ).rows,
  );
  const rows = catalogueRows(variants, hsn, bindings);
  let plan;
  try {
    plan = planCatalogue(
      variants,
      rows,
      await existing(
        c.tx,
        rows,
        variants.map((v) => v.sku),
      ),
      bindings,
    );
  } catch (e) {
    if (e instanceof ErpError) fail(e.code);
    throw e;
  }
  const variantAt = (line: number) => variants[line - 2]?.variant as string;
  const newItems = plan.newItems;
  // Cells already in the master: link the item to its variant if it has none.
  const links = plan.results
    .filter((r) => r.status === 'exists' && r.sku)
    .map((r) => ({
      sku: r.sku as string,
      variant: variantAt(r.line),
      barcode: rows[r.line - 2]?.barcode || null,
    }));
  const results = plan.results
    .filter((r) => r.status === 'error' || r.warnings.length)
    .slice(0, 200)
    .map((r) => ({
      ...r,
      article: variants[r.line - 2]?.article ?? '',
      name: variants[r.line - 2]?.name ?? '',
    }));
  const summary = {
    ...plan.summary,
    newItems: newItems.length,
    newStyles: plan.newStyles.length,
  };
  if (x.dryRun) return { committed: false, waiting, hsn, summary, results };
  if (!newItems.length && !links.length) fail('NOTHING_TO_IMPORT');

  const styleIds = new Map<string, string>(
    (
      await c.tx.execute<{ code: string; id: string }>(
        sql`select code,id from erp_style where code = any(array(select jsonb_array_elements_text(${json(newItems.map((i) => i.styleCode))}::jsonb)))`,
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
  for (let at = 0; at < newItems.length; at += 200) {
    const values = newItems.slice(at, at + 200).map((i) => {
      const style = styleIds.get(i.styleCode);
      if (!style) throw new Error('style missing for planned item');
      return sql`(${v7()},${c.org},${c.user},${c.user},${style},${i.size},${i.colour},${i.sku},${i.barcode},${i.mrp},${i.rsp},${i.wsp},${variantAt(i.row)})`;
    });
    await c.tx.execute(
      sql`insert into erp_item(id,org_id,created_by,updated_by,style_id,size,colour,sku,barcode,mrp,rsp,wsp,variant_id)values${sql.join(values, sql`,`)}`,
    );
  }
  let linked = 0;
  for (const l of links)
    linked +=
      (
        await c.tx.execute(
          sql`update erp_item set variant_id=${l.variant},barcode=coalesce(barcode,${l.barcode}),version=version+1,updated_at=now(),updated_by=${c.user}
            where sku=${l.sku} and variant_id is null and active and (barcode is null or barcode=${l.barcode} or sku=${l.barcode})`,
        )
      ).rowCount ?? 0;
  if (linked !== links.length) fail('VERSION_CONFLICT', 409);
  return {
    committed: true,
    waiting: waiting - newItems.length - linked,
    hsn,
    summary: { ...summary, linked, notLinked: links.length - linked },
    results,
  };
}
