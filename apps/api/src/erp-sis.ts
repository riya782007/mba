import type { ErpCommand } from '@mba/contracts';
import { sitePolicy } from '@mba/contracts';
import {
  ErpError,
  mulDiv,
  planFranchiseSale,
  planSisSale,
  type SisItem,
  type SisRow,
  UNIT,
} from '@mba/erp-core';
import { sql } from 'drizzle-orm';
import { v7 } from 'uuid';

import { fail } from './billing-book';
import { salesRules } from './erp-gst-rates';
import { writeInvoice } from './erp-sales';
import { type Ctx, issue, outbox, periodOpen, rows } from './erp-stock';

// E14: shop-in-shop secondary sales. Rules in @mba/erp-core (sis.ts). Terms
// name the department store (a customer) and its margin from a date. A sales
// report moves the stock out of the counter at FIFO cost and raises one GST
// invoice to the store for the sale value less the margin, in one
// transaction; finance posts the invoice and Dr COGS, Cr Inventory.

type Cmd<A extends ErpCommand['action']> = Extract<ErpCommand, { action: A }>;

async function counter(c: Ctx, id: string) {
  const s = (
    await rows<{
      ou: string;
      kind: string;
      active: boolean;
      policy: unknown;
      state: string;
    }>(
      c.tx,
      sql`select s.ou_id ou,s.kind,s.active,s.policy,u.state_code state from erp_site s join erp_org_unit u on u.id=s.ou_id where s.id=${id}`,
    )
  )[0];
  if (!s) fail('SITE_NOT_FOUND', 404);
  if (s.kind !== 'shop_in_shop') fail('NOT_A_SIS_COUNTER');
  if (!s.active) fail('SITE_INACTIVE');
  return { ...s, policy: sitePolicy.parse(s.policy ?? {}) };
}

export async function sisTerm(c: Ctx, x: Cmd<'sisTerm'>) {
  await counter(c, x.site);
  const cust = (
    await rows<{ active: boolean }>(
      c.tx,
      sql`select active from erp_customer where id=${x.customer}`,
    )
  )[0];
  if (!cust) fail('CUSTOMER_NOT_FOUND', 404);
  if (!cust.active) fail('CUSTOMER_INACTIVE');
  const id = v7();
  await c.tx.execute(
    sql`insert into erp_sis_terms(id,org_id,created_by,site_id,customer_id,margin_bp,valid_from)values(${id},${c.org},${c.user},${x.site},${x.customer},${x.marginBp},${x.from})`,
  );
  return { id };
}

export async function sisTerms(c: Ctx, x: Cmd<'sisTerms'>) {
  return {
    terms: await rows(
      c.tx,
      sql`select t.id,t.site_id site,s.code "siteCode",s.name "siteName",t.customer_id customer,cu.name "customerName",t.margin_bp "marginBp",t.valid_from::text "from"
          from erp_sis_terms t join erp_site s on s.id=t.site_id join erp_customer cu on cu.id=t.customer_id
          where (${x.site ?? null}::uuid is null or t.site_id=${x.site ?? null}::uuid)
          order by s.code,t.valid_from desc limit 200`,
    ),
  };
}

export async function sisSale(c: Ctx, x: Cmd<'sisSale'>) {
  if (x.from > x.to) fail('INVALID_PERIOD');
  const s = await counter(c, x.site);
  // One report at a time per counter, so periods and references stay unique.
  await c.tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(${'erp-sis:' + x.site},0))`,
  );
  const terms = (
    await rows<{ customer: string; margin: number; state: string }>(
      c.tx,
      sql`select t.customer_id customer,t.margin_bp margin,cu.state_code state from erp_sis_terms t join erp_customer cu on cu.id=t.customer_id
          where t.site_id=${x.site} and t.valid_from<=${x.to}::date order by t.valid_from desc limit 1`,
    )
  )[0];
  if (!terms) fail('SIS_TERMS_MISSING');
  const ref = x.reportRef.trim();
  const before = await rows<{ ref: string }>(
    c.tx,
    sql`select report_ref ref from erp_sis_sale where site_id=${x.site} and (report_ref=${ref} or (period_from<=${x.to}::date and period_to>=${x.from}::date)) limit 1`,
  );
  if (before.length)
    fail(
      before[0]?.ref === ref
        ? 'REPORT_ALREADY_ENTERED'
        : 'PERIOD_ALREADY_REPORTED',
      409,
    );
  const items = await reportItems(c, x.rows);
  const onHand = new Map(
    (
      await rows<{ item: string; qty: string }>(
        c.tx,
        sql`select item_id item,sum(qty_left)::bigint::text qty from erp_stock_layer where site_id=${x.site} and qty_left>0 group by item_id`,
      )
    ).map((r) => [r.item, Number(r.qty)]),
  );
  const taxRules = await salesRules(c, s.ou);
  let plan;
  try {
    plan = planSisSale(
      x.rows as SisRow[],
      items,
      onHand,
      {
        marginBp: terms.margin,
        date: x.to,
        supplierState: s.state,
        placeOfSupply: terms.state,
        allowNegative: s.policy.negativeStock,
      },
      taxRules,
    );
  } catch (e) {
    if (e instanceof ErpError) fail(e.code);
    throw e;
  }
  const head = { customer: terms.customer, marginBp: terms.margin };
  if (x.dryRun) return { committed: false, ...head, ...plan };
  if (plan.summary.errors) fail('IMPORT_HAS_ERRORS');
  if (!plan.lines.length) fail('NOTHING_TO_IMPORT');
  await periodOpen(c, s.ou, x.to);
  const id = v7();
  const costs: number[] = [];
  for (const l of plan.lines)
    costs.push(
      (
        await issue(c, {
          site: x.site,
          item: l.item,
          date: x.to,
          docType: 'sale',
          doc: id,
          qty: l.qty,
          allowNegative: s.policy.negativeStock,
        })
      ).cost,
    );
  const cost = costs.reduce((a, v) => a + v, 0);
  const invoice = await writeInvoice(c, {
    unit: s.ou,
    customer: terms.customer,
    date: x.to,
    kind: 'goods',
    lines: plan.lines.map((l, i) => ({
      challanLine: null,
      item: l.item,
      description: null,
      hsn: l.hsn,
      qty: l.qty,
      rate: mulDiv(l.taxable, UNIT, l.qty),
      discountBp: 0,
      cost: costs[i] ?? 0,
      taxable: l.taxable,
      taxBp: l.taxBp,
      cgst: l.cgst,
      sgst: l.sgst,
      igst: l.igst,
    })),
  });
  await c.tx.execute(
    sql`insert into erp_sis_sale(id,org_id,created_by,ou_id,site_id,customer_id,report_ref,period_from,period_to,margin_bp,qty,sale_value,margin,cost,invoice_id)values(${id},${c.org},${c.user},${s.ou},${x.site},${terms.customer},${ref},${x.from},${x.to},${terms.margin},${plan.summary.qty},${plan.summary.saleValue},${plan.summary.margin},${cost},${invoice.id})`,
  );
  for (const [i, l] of plan.lines.entries())
    await c.tx.execute(
      sql`insert into erp_sis_sale_line(id,org_id,sale_id,line_no,item_id,qty,sale_value,margin,cost)values(${v7()},${c.org},${id},${i + 1},${l.item},${l.qty},${l.saleValue},${l.margin},${costs[i] ?? 0})`,
    );
  await outbox(c, 'sis.posted', id, {
    unit: s.ou,
    site: x.site,
    date: x.to,
    cost,
    no: invoice.docNo,
  });
  return {
    committed: true,
    id,
    invoice,
    cost,
    summary: plan.summary,
  };
}

export async function sisSales(c: Ctx, x: Cmd<'sisSales'>) {
  return {
    sales: await rows(
      c.tx,
      sql`select r.id,r.report_ref "reportRef",r.period_from::text "from",r.period_to::text "to",s.code site,cu.name customer,r.margin_bp "marginBp",r.qty::text qty,r.sale_value::text "saleValue",r.margin::text margin,r.cost::text cost,i.doc_no "invoiceNo",i.total::text "invoiceTotal"
          from erp_sis_sale r join erp_site s on s.id=r.site_id join erp_customer cu on cu.id=r.customer_id join erp_sales_invoice i on i.id=r.invoice_id
          where (${x.site ?? null}::uuid is null or r.site_id=${x.site ?? null}::uuid)
          order by r.period_to desc,r.created_at desc limit 100`,
    ),
  };
}

// ---- E15: franchise (unmanaged) store sales reports ------------------------------

async function reportItems(c: Ctx, list: { sku?: string }[]) {
  const codes = JSON.stringify([
    ...new Set(list.map((r) => (r.sku ?? '').trim().toUpperCase())),
  ]);
  return (
    await rows<Omit<SisItem, 'mrp'> & { mrp: string }>(
      c.tx,
      sql`select i.id,i.sku,i.barcode,s.uom,s.hsn,i.mrp from erp_item i join erp_style s on s.id=i.style_id
          where i.sku = any(array(select jsonb_array_elements_text(${codes}::jsonb)))
             or i.barcode = any(array(select jsonb_array_elements_text(${codes}::jsonb)))`,
    )
  ).map((i) => ({ ...i, mrp: Number(i.mrp) }));
}

export async function franchiseSale(c: Ctx, x: Cmd<'franchiseSale'>) {
  if (x.from > x.to) fail('INVALID_PERIOD');
  const s = (
    await rows<{ kind: string; active: boolean }>(
      c.tx,
      sql`select kind,active from erp_site where id=${x.site}`,
    )
  )[0];
  if (!s) fail('SITE_NOT_FOUND', 404);
  if (s.kind !== 'unmanaged') fail('NOT_A_FRANCHISE_STORE');
  if (!s.active) fail('SITE_INACTIVE');
  await c.tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(${'erp-franchise:' + x.site},0))`,
  );
  const ref = x.reportRef.trim();
  const before = await rows<{ ref: string }>(
    c.tx,
    sql`select report_ref ref from erp_franchise_sale where site_id=${x.site} and (report_ref=${ref} or (period_from<=${x.to}::date and period_to>=${x.from}::date)) limit 1`,
  );
  if (before.length)
    fail(
      before[0]?.ref === ref
        ? 'REPORT_ALREADY_ENTERED'
        : 'PERIOD_ALREADY_REPORTED',
      409,
    );
  let plan;
  try {
    plan = planFranchiseSale(x.rows as SisRow[], await reportItems(c, x.rows));
  } catch (e) {
    if (e instanceof ErpError) fail(e.code);
    throw e;
  }
  if (x.dryRun) return { committed: false, ...plan };
  if (plan.summary.errors) fail('IMPORT_HAS_ERRORS');
  if (!plan.lines.length) fail('NOTHING_TO_IMPORT');
  const id = v7();
  await c.tx.execute(
    sql`insert into erp_franchise_sale(id,org_id,created_by,site_id,report_ref,period_from,period_to,qty,sale_value)values(${id},${c.org},${c.user},${x.site},${ref},${x.from},${x.to},${plan.summary.qty},${plan.summary.saleValue})`,
  );
  for (const [i, l] of plan.lines.entries())
    await c.tx.execute(
      sql`insert into erp_franchise_sale_line(id,org_id,sale_id,line_no,item_id,qty,sale_value)values(${v7()},${c.org},${id},${i + 1},${l.item},${l.qty},${l.saleValue})`,
    );
  return { committed: true, id, summary: plan.summary };
}

export async function franchiseSales(c: Ctx, x: Cmd<'franchiseSales'>) {
  return {
    sales: await rows(
      c.tx,
      sql`select r.id,r.report_ref "reportRef",r.period_from::text "from",r.period_to::text "to",s.code site,s.name "siteName",r.qty::text qty,r.sale_value::text "saleValue"
          from erp_franchise_sale r join erp_site s on s.id=r.site_id
          where (${x.site ?? null}::uuid is null or r.site_id=${x.site ?? null}::uuid)
          order by r.period_to desc,r.created_at desc limit 100`,
    ),
  };
}
