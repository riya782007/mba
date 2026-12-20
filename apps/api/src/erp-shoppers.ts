import { type ErpCommand } from '@mba/contracts';
import { profileShoppers, SHOPPER_RULES, type ShopperRow } from '@mba/erp-core';
import { sql } from 'drizzle-orm';

import { billLines } from './erp-retail';
import { type Ctx, guard, rows } from './erp-stock';

// Store customer profiles: every mobile number on a store bill, with its
// bills, spend, visits, returns and points, sorted into groups a store can act
// on. Rules in @mba/erp-core (shoppers.ts). Read only.

type Cmd<A extends ErpCommand['action']> = Extract<ErpCommand, { action: A }>;

const LIST_MAX = 2000;
const today = () =>
  new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());

export async function shoppers(c: Ctx, x: Cmd<'shoppers'>) {
  const asOf = x.asOf ?? today();
  const site = x.site ? sql`and b.site_id=${x.site}` : sql``;
  const found = await rows<Record<string, string | number | null>>(
    c.tx,
    sql`select b.customer_phone phone,
      (array_agg(b.customer_name order by b.created_at desc) filter (where b.customer_name is not null))[1] name,
      count(*) filter (where b.payable>0)::int bills,
      count(*) filter (where b.payable<0)::int returns,
      coalesce(sum(b.payable),0)::bigint spend,
      min(b.bill_date)::text first, max(b.bill_date)::text last,
      (array_agg(st.code order by b.bill_date desc, b.created_at desc))[1] store,
      coalesce((select sum(l.points_left) from erp_loyalty_lot l where l.phone=b.customer_phone and l.points_left>0 and (l.expires_on is null or l.expires_on>=${asOf}::date)),0)::int points
      from erp_bill b join erp_site st on st.id=b.site_id
      where b.customer_phone is not null and b.bill_date<=${asOf}::date ${site}
      group by b.customer_phone`,
  );
  const input: (ShopperRow & { store: string })[] = found.map((r) => ({
    phone: String(r.phone),
    name: r.name === null ? null : String(r.name),
    bills: Number(r.bills),
    returns: Number(r.returns),
    spend: Number(r.spend),
    first: String(r.first),
    last: String(r.last),
    points: Number(r.points),
    store: String(r.store),
  }));
  const { shoppers: all, summary } = guard(() =>
    profileShoppers(input, asOf, { ...SHOPPER_RULES, lapseDays: x.lapseDays }),
  );
  const q = x.q.toLowerCase();
  const picked = all.filter(
    (s) =>
      (!q || s.phone.includes(q) || (s.name ?? '').toLowerCase().includes(q)) &&
      (!x.group || (x.group === 'top' ? s.top : s.group === x.group)),
  );
  return {
    asOf,
    lapseDays: x.lapseDays,
    summary,
    matched: picked.length,
    truncated: picked.length > LIST_MAX,
    shoppers: picked.slice(0, LIST_MAX),
  };
}

/** One shopper: the profile, recent bills and points per company. */
export async function shopper(c: Ctx, x: Cmd<'shopper'>) {
  const asOf = today();
  const bills = await rows(
    c.tx,
    sql`${billLines(sql`b.customer_phone=${x.phone}`)} order by b.created_at desc limit 50`,
  );
  const points = await rows<Record<string, unknown>>(
    c.tx,
    sql`select u.code unit,coalesce(sum(l.points_left),0)::int points,coalesce(sum(l.points_left::bigint*l.point_value),0)::bigint value,min(l.expires_on)::text "nextExpiry"
      from erp_loyalty_lot l join erp_org_unit u on u.id=l.ou_id
      where l.phone=${x.phone} and l.points_left>0 and (l.expires_on is null or l.expires_on>=${asOf}::date)
      group by u.code order by u.code`,
  );
  const profile = (
    await shoppers(c, {
      action: 'shoppers',
      q: x.phone,
      asOf,
      lapseDays: SHOPPER_RULES.lapseDays,
    })
  ).shoppers.find((s) => s.phone === x.phone);
  return {
    phone: x.phone,
    profile: profile ?? null,
    points: points.map((p) => ({ ...p, value: Number(p.value) })),
    bills,
  };
}
