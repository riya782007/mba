import type { ShopLinks } from '@mba/contracts';
import { sql } from 'drizzle-orm';

import { fail } from './billing-book';
import { type Ctx, rows } from './erp-stock';

// Take a single snapshot under the existing tenant RLS. This read must never
// post sales, mirror stock, create a trial or change a price. The entitlement
// check also hides cross-module document references when a plan expires.
export async function shopLinks({ tx, org, role }: Ctx) {
  if (role !== 'owner' && role !== 'admin') return fail('FORBIDDEN', 403);
  const [review] = await rows<ShopLinks>(
    tx,
    sql`
    with access as (
      select distinct feature::text as feature from shop_entitlement
       where org_id=${org} and starts_at<=now() and ends_at>now() and revoked_at is null
    ), stock_total as (
      select item_id, sum(qty) as qty from (
        select item_id, qty_left as qty from erp_stock_layer where org_id=${org}
        union all
        select item_id, -qty_left as qty from erp_stock_deficit where org_id=${org}
      ) movements group by item_id
    ), shop_total as (
      select variant_id, sum(pieces::bigint + held) as qty from catalogue_positions
       where org_id=${org} group by variant_id
    ), paired as (
      select v.sku, i.sku as "erpSku",
        coalesce(t.qty,0)::text as "shopQty",
        greatest(floor(coalesce(s.qty,0)/1000::numeric),0)::text as "erpQty",
        coalesce((v.pricing->>'rate')::bigint,v.rate_paise)::text as "shopPrice",
        i.rsp::text as "erpPrice"
      from erp_item i join variant v on v.org_id=i.org_id and v.id=i.variant_id
      left join stock_total s on s.item_id=i.id
      left join shop_total t on t.variant_id=v.id
      where i.org_id=${org}
    ), permissions as (
      select exists(select 1 from access where feature in ('ai_labels','catalogue_stock'))
        and ${role === 'owner'} as bills,
        exists(select 1 from access where feature='billing') and ${role === 'owner'} as customers
    ), possible as (
      -- Supplier spelling plus invoice reference is only a lead. A receipt
      -- can arrive later, so compare fiscal years and show its actual date.
      select p.bill, g.doc_no as receipt, g.doc_date as date
        from purchase p join supplier s on s.org_id=p.org_id and s.id=p.supplier_id
        join erp_grc g on g.org_id=p.org_id and lower(trim(g.vendor_ref))=lower(trim(p.bill))
          and g.fiscal_year=erp_fiscal_year(p.bill_date)
        join erp_vendor v on v.org_id=g.org_id and v.id=g.vendor_id and lower(trim(v.name))=lower(trim(s.name))
        where (select bills from permissions) and p.org_id=${org} and trim(p.bill)<>''
          and not exists (select 1 from catalogue_operation o where o.org_id=p.org_id
            and o.action='cancel' and o.payload->>'purchase'=p.id::text)
    )
    select
      array(select feature from access order by feature) as features,
      array(select channel from erp_channel where org_id=${org} and active order by channel) as channels,
      (select count(*)::int from erp_channel_sale where org_id=${org} and status='failed') as failed,
      (select count(*)::int from erp_channel_sale where org_id=${org} and status='skipped') as skipped,
      (select count(*)::int from paired) as linked,
      (select count(*)::int from variant v where v.org_id=${org}
        and not exists(select 1 from erp_item i where i.org_id=v.org_id and i.variant_id=v.id)) as "catalogueOnly",
      (select count(*)::int from erp_item i join erp_style s on s.org_id=i.org_id and s.id=i.style_id
        where i.org_id=${org} and i.variant_id is null and i.active and s.active) as "erpOnly",
      (select count(*)::int from paired where "shopQty"<>"erpQty") as "stockGaps",
      (select count(*)::int from paired where "shopPrice"<>"erpPrice") as "priceGaps",
      coalesce((select jsonb_agg(x) from (select * from paired where "shopQty"<>"erpQty" or "shopPrice"<>"erpPrice"
         order by ("shopQty"<>"erpQty") desc,sku,"erpSku" limit 25) x),'[]') as differences,
      case when (select bills from permissions) then (select count(*)::int from possible) end as "billMatches",
      coalesce((select jsonb_agg(x) from (select * from possible order by date desc,receipt,bill limit 10) x),'[]') as "references",
      case when (select customers from permissions) then (
        select count(distinct c.gstin)::int from erp_customer c
        join billing_customer b on b.org_id=c.org_id and upper(trim(b.gstin))=c.gstin
        where c.org_id=${org} and c.active and c.gstin is not null
      ) end as "sharedGstins"
  `,
  );
  return review;
}
