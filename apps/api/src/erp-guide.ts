import type { ScopedTransaction } from '@mba/db';
import { type SetupCounts, setupGuide } from '@mba/erp-core';
import { sql } from 'drizzle-orm';

// What the shop has set up so far, for the first-day guide on the ERP page.

type Ctx = { tx: ScopedTransaction; org: string; user: string; role: string };

export async function setupProgress(c: Ctx) {
  const r = (
    await c.tx.execute<SetupCounts>(
      sql`select
        (select count(*)::int from erp_org_unit where gstin is not null) "gstUnits",
        (select count(*)::int from erp_site where active and kind in ('store_coco','store_fofo','shop_in_shop')) stores,
        (select count(*)::int from erp_number_series where doc_type='pos_bill'
           and fiscal_year=erp_fiscal_year((now() at time zone 'Asia/Kolkata')::date)) "billSeries",
        (select count(*)::int from (select 1 from erp_item limit 1) x) items,
        (select count(*)::int from (select 1 from erp_stock_layer limit 1) x) "stockLots",
        (select count(*)::int from counter_printer) "labelPrinters",
        (select count(*)::int from (select 1 from erp_bill limit 1) x) bills,
        (select count(*)::int from (select 1 from erp_pos_day where status='closed' limit 1) x) "closedDays"`,
    )
  ).rows[0];
  return setupGuide(r as SetupCounts);
}
