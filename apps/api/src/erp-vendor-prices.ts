import type { ErpCommand } from '@mba/contracts';
import type { ScopedTransaction } from '@mba/db';
import { ErpError, purchaseRate, type VendorPrice } from '@mba/erp-core';
import { sql } from 'drizzle-orm';
import { v7 } from 'uuid';

import { fail } from './billing-book';

// E11: vendor price lists. The rule (SKU rate beats style rate, latest
// valid-from on or before the date) is in @mba/erp-core.

type Cmd<A extends ErpCommand['action']> = Extract<ErpCommand, { action: A }>;
type Ctx = { tx: ScopedTransaction; org: string; user: string; role: string };
const rows = async <T extends Record<string, unknown>>(
  tx: ScopedTransaction,
  q: ReturnType<typeof sql>,
) => (await tx.execute<T>(q)).rows as T[];

async function vendorExists(c: Ctx, vendor: string) {
  const v = await rows(c.tx, sql`select 1 from erp_vendor where id=${vendor}`);
  if (!v.length) fail('VENDOR_NOT_FOUND', 404);
}

export async function vendorPrice(c: Ctx, x: Cmd<'vendorPrice'>) {
  await vendorExists(c, x.vendor);
  const item = 'item' in x.target ? x.target.item : null;
  const style = 'style' in x.target ? x.target.style : null;
  const id = v7();
  await c.tx.execute(
    sql`insert into erp_vendor_price(id,org_id,created_by,vendor_id,style_id,item_id,rate,valid_from)values(${id},${c.org},${c.user},${x.vendor},${style},${item},${x.rate},${x.from})`,
  );
  return { id };
}

export async function vendorPrices(c: Ctx, x: Cmd<'vendorPrices'>) {
  return {
    prices: await rows(
      c.tx,
      sql`select p.id,p.valid_from::text "from",p.rate::int rate,
            coalesce(i.sku,s.code) code,coalesce(s2.name,s.name) name,
            case when p.item_id is null then 'style' else 'item' end basis
          from erp_vendor_price p
          left join erp_item i on i.id=p.item_id
          left join erp_style s2 on s2.id=i.style_id
          left join erp_style s on s.id=p.style_id
          where p.vendor_id=${x.vendor}
          order by coalesce(i.sku,s.code),p.valid_from desc
          limit 500`,
    ),
  };
}

/** List rates for items from one vendor on one date (null where none applies). */
export async function listRates(
  c: Ctx,
  vendor: string,
  date: string,
  items: readonly string[],
) {
  const ids = JSON.stringify([...new Set(items)]);
  const meta = await rows<{ id: string; style: string }>(
    c.tx,
    sql`select id,style_id style from erp_item where id = any(array(select jsonb_array_elements_text(${ids}::jsonb)::uuid))`,
  );
  const prices = await rows<VendorPrice>(
    c.tx,
    sql`select id,item_id item,style_id style,rate::int rate,valid_from::text "from" from erp_vendor_price
        where vendor_id=${vendor} and valid_from<=${date}::date
          and (item_id = any(array(select jsonb_array_elements_text(${ids}::jsonb)::uuid))
               or style_id in (select style_id from erp_item where id = any(array(select jsonb_array_elements_text(${ids}::jsonb)::uuid))))`,
  );
  const out = new Map<string, ReturnType<typeof purchaseRate>>();
  for (const m of meta)
    try {
      out.set(m.id, purchaseRate(prices, m, date));
    } catch (e) {
      if (e instanceof ErpError) fail(e.code);
      throw e;
    }
  return out;
}

export async function purchaseRates(c: Ctx, x: Cmd<'purchaseRates'>) {
  await vendorExists(c, x.vendor);
  const rates = await listRates(c, x.vendor, x.date, x.items);
  return {
    rates: x.items.map((item) => ({ item, list: rates.get(item) ?? null })),
  };
}
