import { sitePolicy } from '@mba/contracts';
import { parseGstin } from '@mba/erp-core';
import { sql } from 'drizzle-orm';
import { v7 } from 'uuid';

import { istToday } from './erp-counters';
import { seed } from './erp-finance';
import { type Ctx, rows } from './erp-stock';

// One book, step 1 (docs/plans/ONE-BOOK.md): every shop gets an ERP company
// and store, whatever its plan, built from the seller details already on its
// bills. Nothing is posted here and no shop's figures change; later steps
// point counter, website and stock into this book.

type Seller = {
  name?: string;
  address?: string;
  state?: string;
  gstin?: string;
};
export type Provisioned =
  | { status: 'exists' }
  | { status: 'needs_state' }
  | { status: 'created'; unit: string; site: string };

/** The Indian financial year a date falls in, as 2026-27. */
export function fiscalYear(date: string) {
  const y = Number(date.slice(0, 4));
  const start = Number(date.slice(5, 7)) >= 4 ? y : y - 1;
  return `${start}-${String(start + 1).slice(2)}`;
}

export async function provision(c: Ctx): Promise<Provisioned> {
  // One shop provisions once, even if two screens open together.
  await c.tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(${'erp-provision:' + c.org},0))`,
  );
  if ((await rows(c.tx, sql`select 1 from erp_org_unit limit 1`)).length)
    return { status: 'exists' };
  const shop = (
    await rows<{ name: string; city: string | null; seller: Seller | null }>(
      c.tx,
      sql`select o.name,o.city,s.config->'seller' seller from organization o left join billing_settings s on s.org_id=o.id where o.id=${c.org}`,
    )
  )[0];
  if (!shop) return { status: 'needs_state' };
  const seller = shop.seller ?? {};
  let gstin: string | null = null;
  let state = seller.state || null;
  if (seller.gstin) {
    try {
      const parsed = parseGstin(seller.gstin);
      gstin = parsed.gstin;
      state = parsed.state;
    } catch {
      // A GSTIN the GST rules reject is left off; the owner can add it later.
    }
  }
  if (!state) return { status: 'needs_state' };
  const fit = (s: string, max: number) => {
    const t = s.trim().slice(0, max);
    return t.length >= 2 ? t : 'My shop';
  };
  const unit = v7();
  const site = v7();
  await c.tx.execute(
    sql`insert into erp_org_unit(id,org_id,created_by,updated_by,code,legal_name,gstin,state_code,address,city,gst_scheme)values(${unit},${c.org},${c.user},${c.user},'MAIN',${fit(seller.name || shop.name, 100)},${gstin},${state},${seller.address?.slice(0, 300) || null},${shop.city?.slice(0, 60) || null},${gstin ? 'regular' : 'none'})`,
  );
  await c.tx.execute(
    sql`insert into erp_site(id,org_id,created_by,updated_by,ou_id,code,name,kind,state_code,city,active,policy)values(${site},${c.org},${c.user},${c.user},${unit},'SHOP1',${fit(shop.name, 80)},'store_coco',${state},${shop.city?.slice(0, 60) || null},true,${JSON.stringify(sitePolicy.parse({}))}::jsonb)`,
  );
  await seed(c);
  const year = fiscalYear(istToday());
  const short = year.slice(2, 4) + year.slice(5);
  for (const [docType, prefix] of [
    ['pos_bill', `SHOP1/${short}/`],
    ['credit_note', `CN/${short}/`],
  ] as const)
    await c.tx.execute(
      sql`insert into erp_number_series(id,org_id,created_by,updated_by,ou_id,doc_type,fiscal_year,prefix,width,next_no)values(${v7()},${c.org},${c.user},${c.user},${unit},${docType},${year},${prefix},5,1)`,
    );
  return { status: 'created', unit, site };
}
