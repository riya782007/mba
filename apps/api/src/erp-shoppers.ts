import { randomBytes } from 'node:crypto';

import { type ErpCommand } from '@mba/contracts';
import {
  consentByPhone,
  profileShoppers,
  SHOPPER_RULES,
  type ShopperRow,
} from '@mba/erp-core';
import { sql } from 'drizzle-orm';
import { v7 } from 'uuid';

import { fail } from './billing-book';
import { billLines } from './erp-retail';
import { type Ctx, guard, outbox, periodOpen, rows } from './erp-stock';

// Store customer profiles: every mobile number on a store bill, with its
// bills, spend, visits, returns and points, sorted into groups a store can act
// on, with each shopper's consent to offers and erasure on request (India's
// DPDP rules). Rules in @mba/erp-core (shoppers.ts, consent.ts).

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
  const consent = await consentOf(c);
  const q = x.q.toLowerCase();
  const picked = all
    .map((s) => ({ ...s, consent: consent.get(s.phone)?.granted ?? null }))
    .filter(
      (s) =>
        (!q ||
          s.phone.includes(q) ||
          (s.name ?? '').toLowerCase().includes(q)) &&
        (!x.group || (x.group === 'top' ? s.top : s.group === x.group)) &&
        (x.consented === undefined || (s.consent === true) === x.consented),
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
  const history = await rows(
    c.tx,
    sql`select k.granted,k.source,k.created_at at,st.code site from erp_shopper_consent k left join erp_site st on st.id=k.site_id where k.phone=${x.phone} order by k.created_at desc limit 20`,
  );
  return {
    phone: x.phone,
    profile: profile ?? null,
    consent: history,
    points: points.map((p) => ({ ...p, value: Number(p.value) })),
    bills,
  };
}

async function consentOf(c: Ctx) {
  const log = await rows<{ phone: string; granted: boolean; at: string }>(
    c.tx,
    sql`select phone,granted,to_char(created_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') at from erp_shopper_consent where purpose='marketing' order by created_at,id`,
  );
  return consentByPhone(log.map((r) => ({ ...r, purpose: 'marketing' })));
}

/** Records a shopper's yes or no to offers, at the counter or the office. */
export async function shopperConsent(c: Ctx, x: Cmd<'shopperConsent'>) {
  const id = v7();
  const counter = c.role === 'manager' || c.role === 'member';
  await c.tx.execute(
    sql`insert into erp_shopper_consent(id,org_id,created_by,phone,purpose,granted,source,site_id)values(${id},${c.org},${c.user},${x.phone},'marketing',${x.granted},${counter ? 'counter' : 'office'},${x.site ?? null})`,
  );
  return { id, phone: x.phone, granted: x.granted };
}

/**
 * Erases a shopper on request: their mobile number and name come off store
 * bills (amounts and GST stay), points left are closed as expired, and points
 * and consent history keep a random reference in place of the number.
 */
export async function shopperErase(c: Ctx, x: Cmd<'shopperErase'>) {
  if (x.confirm !== x.phone) fail('CONFIRM_DOES_NOT_MATCH');
  if (x.request) {
    const r = (
      await rows<{ phone: string; status: string }>(
        c.tx,
        sql`select phone,status from erp_shopper_request where id=${x.request} for update`,
      )
    )[0];
    if (!r) fail('REQUEST_NOT_FOUND', 404);
    if (r.phone !== x.phone) fail('REQUEST_OTHER_SHOPPER');
    if (r.status !== 'open') fail('REQUEST_CLOSED', 409);
  }
  const out = await eraseShopper(c, x.phone, x.reason, 'request');
  if (x.request)
    await c.tx.execute(
      sql`update erp_shopper_request set status='done',closed_at=now(),closed_by=${c.user},outcome=${'Erased: number removed from ' + out.bills + ' bills'} where id=${x.request}`,
    );
  return out;
}

/**
 * Takes a shopper's mobile number and name off every store bill (amounts and
 * GST stay), closes points left, and swaps the number for a random reference
 * in points, consent and request records, keeping a record of the erasure.
 */
export async function eraseShopper(
  c: Ctx,
  phone: string,
  reason: string,
  cause: 'request' | 'retention',
) {
  const x = { phone, reason };
  const on = today();
  const ref = 'x' + randomBytes(16).toString('hex');
  const live = await rows<{
    id: string;
    ou: string;
    points: number;
    value: string;
  }>(
    c.tx,
    sql`select id,ou_id ou,points_left points,(points_left::bigint*point_value) value from erp_loyalty_lot where phone=${x.phone} and points_left>0 for update`,
  );
  const units = new Map<string, number>();
  for (const l of live) {
    await periodOpen(c, l.ou, on);
    await c.tx.execute(
      sql`update erp_loyalty_lot set points_left=0 where id=${l.id}`,
    );
    await c.tx.execute(
      sql`insert into erp_loyalty_entry(id,org_id,created_by,ou_id,phone,lot_id,kind,on_date,points,value)values(${v7()},${c.org},${c.user},${l.ou},${x.phone},${l.id},'expire',${on},${-l.points},${-Number(l.value)})`,
    );
    units.set(l.ou, (units.get(l.ou) ?? 0) + Number(l.value));
  }
  for (const [unit, value] of units)
    await outbox(c, 'loyalty.expired', v7(), {
      unit,
      date: on,
      points: 0,
      value,
    });
  const bills = await c.tx.execute(
    sql`update erp_bill set customer_phone=null,customer_name=null where customer_phone=${x.phone}`,
  );
  await c.tx.execute(
    sql`update erp_loyalty_lot set phone=${ref} where phone=${x.phone}`,
  );
  await c.tx.execute(
    sql`update erp_loyalty_entry set phone=${ref} where phone=${x.phone}`,
  );
  await c.tx.execute(
    sql`update erp_shopper_consent set phone=${ref} where phone=${x.phone}`,
  );
  await c.tx.execute(
    sql`update erp_shopper_request set phone=${ref} where phone=${x.phone}`,
  );
  const points = live.reduce((a, l) => a + Number(l.points), 0);
  const value = live.reduce((a, l) => a + Number(l.value), 0);
  const count = bills.rowCount ?? 0;
  await c.tx.execute(
    sql`insert into erp_shopper_erasure(id,org_id,created_by,ref,reason,bills,points,value,cause)values(${v7()},${c.org},${c.user},${ref},${x.reason},${count},${points},${value},${cause})`,
  );
  return { bills: count, points, value };
}
