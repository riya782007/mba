import { assertCan } from '@mba/authz';
import {
  access,
  type Code,
  type Command,
  listPrices,
  price,
  type StartShop,
} from '@mba/contracts';
import { type ScopedTransaction, writeAudit } from '@mba/db';
import { type SQL, sql } from 'drizzle-orm';
import { v7 } from 'uuid';
import { z } from 'zod';

import { AccountProblem } from './errors';
import { features, gross } from './plans';

export type Context = {
  tx: ScopedTransaction;
  platform: string;
  user: string;
  request: string;
};
export function platformId() {
  const id = z.uuid().safeParse(process.env.NEWVORA_ORG_ID);
  if (!id.success) throw new AccountProblem(503, 'PLATFORM_NOT_CONFIGURED');
  return id.data;
}
export function conflict(): never {
  throw new AccountProblem(409, 'VERSION_OR_PERIOD_CONFLICT');
}
export async function staff({ tx, user }: Context) {
  const admin = await tx.execute(
    sql`select 1 from platform_admin where user_id=${user} and revoked_at is null`,
  );
  try {
    assertCan({ platformAdmin: !!admin.rowCount }, 'console');
  } catch {
    throw new AccountProblem(403, 'FORBIDDEN');
  }
}
export async function audit(
  c: Context,
  action: string,
  targetId: string,
  summary: Record<string, unknown> = {},
  orgId = c.platform,
  system = false,
) {
  await writeAudit(c.tx, {
    orgId,
    actorType: system ? 'system' : 'user',
    actorUserId: system ? null : c.user,
    action,
    targetId,
    targetType: 'shop_access',
    summary,
    requestId: c.request,
  });
}
// Enter one previously authorized shop at a time. Restore Newvora scope before any platform query.
export async function inShop<T>(
  c: Context,
  id: string,
  work: () => Promise<T>,
) {
  if (id.toLowerCase() === c.platform.toLowerCase())
    throw new AccountProblem(403, 'FORBIDDEN');
  await c.tx.execute(sql`select set_config('app.org_id',${id},true)`);
  const shop = await c.tx.execute(
    sql`select 1 from organization where id=${id} and deleted_at is null`,
  );
  if (!shop.rowCount) throw new AccountProblem(403, 'FORBIDDEN');
  const value = await work();
  await c.tx.execute(sql`select set_config('app.org_id',${c.platform},true)`);
  return value;
}
export async function member(c: Context, id: string, checkout = false) {
  const role = (
    await c.tx.execute<{ role: string }>(
      sql`select role from org_member where org_id=${id} and user_id=${c.user}`,
    )
  ).rows[0]?.role;
  try {
    assertCan({ platformAdmin: false, role }, checkout ? 'checkout' : 'access');
  } catch {
    throw new AccountProblem(403, 'FORBIDDEN');
  }
  return role === 'owner';
}
const seeds = listPrices;
export async function prices(c: Context) {
  const { tx } = c;
  const rows = async () =>
    (
      await tx.execute(
        sql`select distinct on(code) code,version,net_paise::int net from plan order by code,version desc`,
      )
    ).rows;
  let all = await rows();
  // Seed every plan that has no price yet. A count check missed plans added later (ERP).
  const missing = Object.entries(seeds).filter(
    ([key]) => !all.some((row) => row.code === key),
  );
  // The original starter and site were both seeded at ₹2,000. Publish a
  // new version only for those untouched launch defaults. An old open tab
  // must re-quote, and a later custom price must never be overwritten.
  let refresh = false;
  for (const key of ['labels', 'website'] as const) {
    if (
      !all.some(
        (row) => row.code === key && row.version === 1 && row.net === 200000,
      )
    )
      continue;
    const id = v7();
    const result =
      await tx.execute(sql`insert into plan(id,org_id,created_by,code,version,net_paise)
      values(${id},${c.platform},${c.user},${key},2,${seeds[key]}) on conflict do nothing`);
    if (result.rowCount)
      await audit(c, 'price.seed', id, {
        code: key,
        version: 2,
        net: seeds[key],
      });
    refresh = true;
  }
  if (missing.length || refresh) {
    for (const [key, value] of missing) {
      const id = v7();
      const created = await tx.execute(
        sql`insert into plan(id,org_id,created_by,code,net_paise)values(${id},${c.platform},${c.user},${key},${value})on conflict do nothing`,
      );
      if (created.rowCount)
        await audit(c, 'price.seed', id, { code: key, net: value });
    }
    all = await rows();
  }
  return all.map((row) =>
    price.parse({ ...row, amount: gross(z.int().parse(row.net)) }),
  );
}
export async function quote(c: Context, code: Code, version: number) {
  const p = (await prices(c)).find(
    (p) => p.code === code && p.version === version,
  );
  if (!p) conflict();
  return p;
}
export async function trial(c: Context, id: string) {
  const added = await c.tx
    .execute(sql`insert into shop_entitlement(id,org_id,feature,source,starts_at,ends_at,origin,created_by)
 select v.id,o.id,v.f::feature,'trial',o.created_at,o.created_at+interval '14 days',o.id,${c.user}
 from organization o cross join (values (${v7()}::uuid,'ai_labels'),(${v7()}::uuid,'billing'),(${v7()}::uuid,'catalogue_stock'),(${v7()}::uuid,'website_retail'),(${v7()}::uuid,'erp')) v(id,f)
 where o.id=${id} and not exists(select 1 from shop_entitlement where source='trial') on conflict do nothing`);
  if (added.rowCount) {
    await audit(c, 'trial.start', id, { days: 14 }, id);
    return;
  }
  // Shops whose trial began before ERP joined it get ERP for the rest of that same trial.
  const erp = await c.tx
    .execute(sql`insert into shop_entitlement(id,org_id,feature,source,starts_at,ends_at,origin,created_by,version)
 select ${v7()},t.org_id,'erp','trial',t.starts_at,t.ends_at,t.origin,${c.user},t.version from shop_entitlement t
 where t.source='trial' and t.revoked_at is null and t.ends_at>now()
 and not exists(select 1 from shop_entitlement where source='trial' and feature='erp')
 order by t.ends_at desc limit 1 on conflict do nothing`);
  if (erp.rowCount) await audit(c, 'trial.erp', id, {}, id);
}
export async function summary(c: Context, id: string, owner = false) {
  await trial(c, id);
  const row = (
    await c.tx
      .execute(sql`select o.id,o.name,max(e.ends_at) filter(where source='trial') "trialEnd",
 max(e.version) filter(where source='trial') version,
 coalesce(array_agg(distinct e.feature::text) filter(where starts_at<=now() and ends_at>now() and revoked_at is null),'{}') features,
 o.suspended_at is not null suspended,
 case when bool_or(source<>'trial' and revoked_at is null and starts_at<=now() and ends_at>now()) then 'active'
 when bool_or(source='trial' and ends_at>now()) then 'trial' else 'locked' end status
 from organization o join shop_entitlement e on e.org_id=o.id where o.id=${id} group by o.id`)
  ).rows[0];
  const end = z.coerce.date().parse(row?.trialEnd);
  return access.parse({
    ...row,
    trialEnd: end.toISOString(),
    days: Math.max(0, Math.ceil((end.getTime() - Date.now()) / 86400000)),
    owner,
  });
}
export async function list(c: Context) {
  await staff(c);
  const { tx } = c;
  const ids = await tx.execute<{ id: string }>(sql`select nej_shops() id`);
  const shops = [];
  for (const { id } of ids.rows) {
    const money = (
      await tx.execute(sql`select coalesce(sum(amount) filter(where method='razorpay' and status in ('activated','charged','active','pending') and period_end>now()),0)::int mrr,
 bool_or((period_end<=now() or status='halted') and access_end>now()) grace from subscription where shop_id=${id} and code<>'build'`)
    ).rows[0];
    shops.push(
      await inShop(c, id, async () => {
        const base = await summary(c, id);
        const details = (
          await tx.execute(
            sql`select business_kind kind,city,phone,created_at::text created from organization where id=${id}`,
          )
        ).rows[0];
        const usage = (
          await tx.execute(
            sql`select metric,provider,sum(units)::int units,sum(cost_paise)::int cost from usage_event,organization o where o.id=${id} and usage_event.created_at>=date_trunc('month',now(),o.timezone) group by metric,provider`,
          )
        ).rows;
        const grants = (
          await tx.execute(
            sql`select id,version,feature,ends_at::text "end",note from shop_entitlement where source='grant' and revoked_at is null and ends_at>now() order by ends_at`,
          )
        ).rows;
        const last = (
          await tx.execute(
            sql`select max(created_at)::text last from audit_log where actor_type='user' and action not like 'trial.%' and action not like 'console.%'`,
          )
        ).rows[0]?.last;
        return {
          ...base,
          ...details,
          status: money?.grace ? 'grace' : base.status,
          mrr: money?.mrr,
          usage,
          grants,
          last,
        };
      }),
    );
  }
  const payments = (
    await tx.execute(
      sql`select id,version,shop_id shop,code,status,method,amount::int,invoice_id invoice,created_at::text date,array(select kind from razorpay_event e where e.subscription_id=s.id order by created_at desc) events from subscription s order by created_at desc`,
    )
  ).rows;
  const leads = (
    await tx.execute(
      sql`select id,version,shop_name name,phone,area,status,follow_up::text "followUp",notes from lead order by follow_up,id`,
    )
  ).rows;
  const accounts = (
    await tx.execute(
      sql`select user_id id,email,full_name "name",joined::text joined,last_sign_in::text "lastSignIn",sign_ins::int "signIns",shop_id shop from nej_accounts()`,
    )
  ).rows;
  await audit(c, 'console.list', c.platform);
  return { accounts, shops, prices: await prices(c), payments, leads };
}
export async function planRows(
  c: Context,
  id: string,
  origin: string,
  code: Code,
  end: Date,
  system = false,
) {
  await inShop(c, id, async () => {
    await c.tx.execute(
      sql`update shop_entitlement set revoked_at=now(),updated_at=now(),version=version+1 where origin=${origin} and source='plan' and revoked_at is null`,
    );
    if (end.getTime() > Date.now())
      for (const f of features[code])
        await c.tx
          .execute(sql`insert into shop_entitlement(id,org_id,feature,source,ends_at,origin) values(${v7()},${id},${f},'plan',${end},${origin})
 on conflict(org_id,feature,origin) do update set ends_at=excluded.ends_at,revoked_at=null,updated_at=now(),version=shop_entitlement.version+1`);
    await audit(c, 'subscription.access', origin, { code, end }, id, system);
  });
}
export async function local(
  c: Context,
  x: Exclude<Command, { action: 'pause' | 'change' }>,
) {
  const { tx, user, platform } = c;
  const id = v7();
  if (x.action === 'price') {
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtextextended(${'price:' + x.code},0))`,
    );
    const before = await quote(c, x.code, x.version);
    await tx.execute(
      sql`insert into plan(id,org_id,code,version,net_paise,created_by)values(${id},${platform},${x.code},${x.version + 1},${x.net},${user})`,
    );
    await audit(c, 'console.price', id, { before, after: x.net });
  } else if (x.action === 'lead') {
    const previous = x.id
      ? (
          await tx.execute(
            sql`select status,follow_up from lead where id=${x.id} for update`,
          )
        ).rows[0]
      : null;
    const changed = await tx.execute(
      x.id
        ? sql`update lead set shop_name=${x.name},phone=${x.phone},area=${x.area},status=${x.status},follow_up=${x.followUp},notes=${x.notes},updated_at=now(),updated_by=${user},version=version+1 where id=${x.id} and version=${x.version ?? 0}`
        : sql`insert into lead(id,org_id,shop_name,phone,area,status,follow_up,notes,created_by)values(${id},${platform},${x.name},${x.phone},${x.area},${x.status},${x.followUp},${x.notes},${user})`,
    );
    if (!changed.rowCount) conflict();
    await audit(c, 'console.lead', x.id ?? id, {
      before: previous,
      after: { status: x.status, followUp: x.followUp },
    });
  } else if (x.action === 'manual') {
    const p = await quote(c, x.code, x.version);
    if (p.amount !== x.amount) conflict();
    await available(c, x.shop, x.code);
    const inserted = await tx.execute<{
      period_end: Date;
    }>(sql`insert into subscription(id,org_id,shop_id,code,amount,method,status,period_end,access_end,created_by)
 values(${id},${platform},${x.shop},${x.code},${p.amount},${x.method},'completed',now()+interval '1 month',now()+interval '1 month',${user}) returning period_end`);
    await planRows(
      c,
      x.shop,
      id,
      x.code,
      z.coerce.date().parse(inserted.rows[0]?.period_end ?? conflict()),
    );
    await audit(c, 'console.manual', id, {
      shop: x.shop,
      amount: p.amount,
      method: x.method,
    });
  } else if (x.action === 'suspend' || x.action === 'resume') {
    const suspend = x.action === 'suspend';
    return inShop(c, x.shop, async () => {
      const changed = await tx.execute(
        suspend
          ? sql`update organization set suspended_at=now(),suspended_note=${x.note},updated_by=${user},updated_at=now(),version=version+1 where id=${x.shop} and suspended_at is null`
          : sql`update organization set suspended_at=null,suspended_note=null,updated_by=${user},updated_at=now(),version=version+1 where id=${x.shop} and suspended_at is not null`,
      );
      if (!changed.rowCount) conflict();
      await audit(
        c,
        'console.' + x.action,
        x.shop,
        suspend ? { note: x.note } : {},
        x.shop,
      );
      return { ok: true as const };
    });
  } else
    return inShop(c, x.shop, async () => {
      await trial(c, x.shop);
      await audit(
        c,
        'console.' + x.action,
        x.action === 'grant' ? id : 'id' in x ? x.id : x.shop,
        x.action === 'grant'
          ? { feature: x.feature, end: x.end }
          : x.action === 'trial'
            ? { days: x.days, version: x.version }
            : x.action === 'revoke'
              ? { before: 'granted', after: 'revoked' }
              : {},
        x.shop,
      );
      if (x.action === 'view')
        return { ok: true, view: await summary(c, x.shop) };
      let query: SQL;
      if (x.action === 'grant') {
        if (Date.parse(x.end) <= Date.now()) conflict();
        query = sql`insert into shop_entitlement(id,org_id,feature,source,ends_at,granted_by,note,created_by)values(${id},${x.shop},${x.feature},'grant',${x.end},${user},${x.note},${user})`;
      } else if (x.action === 'trial')
        query = sql`update shop_entitlement set ends_at=greatest(now(),ends_at)+make_interval(days=>${x.days}),updated_by=${user},updated_at=now(),version=version+1 where source='trial' and version=${x.version}`;
      else
        query = sql`update shop_entitlement set revoked_at=now(),updated_by=${user},updated_at=now(),version=version+1 where source='grant' and id=${x.id} and version=${x.version} and revoked_at is null`;
      // A trial covers three or four features, depending on when the shop began.
      const changed = (await tx.execute(query)).rowCount ?? 0;
      if (x.action === 'trial' ? changed < 1 : changed !== 1) conflict();
      return { ok: true };
    });
  return { ok: true };
}
export async function lockShopOrders(c: Context, shop: string) {
  await c.tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(${shop},0))`,
  );
}
export async function available(c: Context, shop: string, code: Code) {
  await lockShopOrders(c, shop);
  // Both paths pay for the same website setup. A paid setup only
  // unlocks the subscription checkout, never the monthly entitlement.
  if (
    code === 'build' &&
    (
      await c.tx.execute(
        sql`select 1 from setup_order where shop_id=${shop} and items @> '{"website":1}'::jsonb and status in ('creating','created','paid') limit 1`,
      )
    ).rowCount
  )
    conflict();
  if (
    code === 'website' &&
    !(
      await c.tx.execute(
        sql`select 1 from subscription where shop_id=${shop} and code='build' and status='paid'
        union all select 1 from setup_order where shop_id=${shop} and status='paid' and items @> '{"website":1}'::jsonb`,
      )
    ).rowCount
  )
    conflict();
  const group =
    code === 'build' || code === 'website'
      ? sql`code=${code}`
      : sql`code not in ('website','build')`;
  if (
    (
      await c.tx.execute(
        sql`select 1 from subscription where shop_id=${shop} and ${group} and (status not in ('cancelled','completed','failed','expired') or period_end>now())`,
      )
    ).rowCount
  )
    conflict();
}

// One sign-up = one shop: create it with its owner and a 14-day trial.
// Runs in a tenant transaction scoped to the new shop's id.
export function shopSlug(name: string, suffix: string) {
  const base = name
    .normalize('NFKD')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 30)
    .replace(/-+$/, '');
  return (base.length >= 2 ? base : 'shop') + '-' + suffix;
}
export async function startShop(c: Context, id: string, x: StartShop) {
  const { tx, user } = c;
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(${'shop-owner:' + user},0))`,
  );
  const existing = (
    await tx.execute<{ id: string | null }>(sql`select nej_my_shop() id`)
  ).rows[0]?.id;
  if (existing) return { id: existing, created: false };
  await tx.execute(
    sql`insert into organization(id,slug,name,business_kind,city,phone,created_by,updated_by)values(${id},${shopSlug(x.name, id.slice(-6))},${x.name},${x.kind},${x.city},${x.phone},${user},${user})`,
  );
  await tx.execute(
    sql`insert into org_member(org_id,user_id,role,created_by,updated_by)values(${id},${user},'owner',${user},${user})`,
  );
  await audit(c, 'shop.start', id, { kind: x.kind, city: x.city }, id);
  await trial(c, id);
  return { id, created: true };
}
