import { assertCan } from '@mba/authz';
import { billingSettings, hostName, type WebsiteCommand } from '@mba/contracts';
import { sql } from 'drizzle-orm';
import { v7 } from 'uuid';

import { fail } from './billing-book';
import { assertFeature } from './plans';
import { audit, type Context, inShop } from './shop';
import { autoSite } from './website-auto';
import {
  first,
  isPreviewMode,
  live,
  lock,
  rows,
  settings,
} from './website-catalogue';
import { project, seal, sign } from './website-core';
import { manageDomain, registerManaged, retireHost } from './website-domains';
import { decide, inbox } from './website-orders';
import {
  attributionReport,
  deletePage,
  listPages,
  savePage,
} from './website-pages';
import { createShare } from './website-share';

export async function asPlatform<T>(
  c: Context,
  org: string,
  fn: () => Promise<T>,
) {
  await c.tx.execute(sql`select set_config('app.org_id',${c.platform},true)`);
  const result = await fn();
  await c.tx.execute(sql`select set_config('app.org_id',${org},true)`);
  return result;
}
type Registry = {
  id: string;
  hostname: string;
  channel: string;
  state: string;
  expected: unknown;
  observed: unknown;
  managed: boolean;
};
export async function hosts(c: Context, org: string) {
  return rows<Registry>(
    c.tx,
    sql`select id,hostname,channel,state,expected,observed,managed from website_host where shop_id=${org} and state<>'removed' order by managed desc,hostname`,
  );
}
export async function administer(
  c: Context,
  org: string,
  x: WebsiteCommand,
  key: string,
) {
  const { tx, user } = c;
  return inShop(c, org, async () => {
    const actor = await first<{ role: string }>(
      tx,
      sql`select role from org_member where user_id=${user} for share`,
    );
    try {
      assertCan({ platformAdmin: false, role: actor?.role }, 'website');
    } catch {
      return fail('FORBIDDEN', 403);
    }
    await lock(tx, org);
    const active = await rows<{ feature: string }>(
      tx,
      sql`select feature from shop_entitlement where feature in ('website_retail','website_trade') and starts_at<=now() and ends_at>now() and revoked_at is null`,
    );
    let s = await settings(tx);
    if (x.action === 'view') {
      // Shops that had no website yet get one as soon as they open this page.
      if (!s && active.length && (await autoSite(c, org)))
        s = await settings(tx);
      const designs = active.length
        ? await rows(
            tx,
            sql`select p.id,p.name,p.visible,coalesce(l.retail,w.auto) retail,coalesce(l.trade,false) trade,p.article,coalesce(p.details->>'category','') category from product p left join website_listing l on p.id=l.product_id cross join (select coalesce(bool_or((theme->>'autoList')::boolean),false) auto from website) w order by p.name,p.id`,
          )
        : [];
      const billingRow = await first<{ config: unknown }>(
        tx,
        sql`select config from billing_settings`,
      );
      const parsedBilling = billingRow
        ? billingSettings.safeParse(billingRow.config)
        : null;
      const accounts = [
        ...new Set([
          'Razorpay',
          ...(parsedBilling?.success
            ? parsedBilling.data.methods.map((m) => m.name)
            : []),
        ]),
      ];
      return {
        settings: s,
        preview: await isPreviewMode(tx),
        accounts,
        active: active.map((a) => a.feature),
        orders: await inbox(tx, org),
        designs,
        hosts: await asPlatform(c, org, () => hosts(c, org)),
        key:
          (
            await first<{ id: string }>(
              tx,
              sql`select id from website_key where retired_at is null`,
            )
          )?.id ?? null,
        dealers: await rows(
          tx,
          sql`select id,application,state from website_dealer order by created_at desc`,
        ),
        quotes: await rows(
          tx,
          sql`select q.id,q.state,q.snapshot,d.application->>'name' buyer from website_quote q join website_dealer d on d.id=q.dealer_id order by q.created_at desc`,
        ),
        shares: await rows(
          tx,
          sql`select id,expires_at::text expiry,coalesce(jsonb_array_length(selection),0)::int count,config,views::int views from website_share where revoked_at is null and expires_at>now() order by created_at desc`,
        ),
        pages: await listPages(tx),
        analytics: await attributionReport(tx),
      };
    }
    if (
      ![
        'accept',
        'reject',
        'revokeShare',
        'remove',
        'help',
        'deletePage',
      ].includes(x.action)
    ) {
      if (!active.length) await assertFeature(tx, 'website_retail');
      if (
        x.action === 'keys' ||
        x.action === 'savePage' ||
        ((x.action === 'publish' || x.action === 'settings') &&
          (x.action === 'settings' ? x.settings : x).retail)
      )
        await assertFeature(tx, 'website_retail');
      if (
        ['dealer', 'quote'].includes(x.action) ||
        (x.action === 'share' && x.channel === 'trade') ||
        ((x.action === 'publish' || x.action === 'settings') &&
          (x.action === 'settings' ? x.settings : x).trade)
      )
        await assertFeature(tx, 'website_trade');
      if (x.action === 'share' && x.channel === 'retail')
        await assertFeature(tx, 'website_retail');
    }
    const digest = sign('operation:' + org + JSON.stringify(x));
    const saved = await first<{
      request_hash: string;
      response_body: Record<string, unknown>;
    }>(
      tx,
      sql`select request_hash,response_body from idempotency_record where user_id=${user} and key=${key}`,
    );
    if (saved) {
      if (saved.request_hash !== digest) return fail('IDEMPOTENCY_CONFLICT');
      return saved.response_body;
    }
    const id = v7();
    const apply = async (): Promise<Record<string, unknown>> => {
      switch (x.action) {
        case 'settings': {
          const b = x.settings;
          if (x.version !== (s?.version ?? 0))
            return fail('VERSION_CONFLICT', 409);
          if (b.logo) {
            const exists = await first<{ id: string }>(
              tx,
              sql`select id from product where id=${b.logo}`,
            );
            if (!exists) return fail('NOT_FOUND', 404);
          }
          const host = hostName.safeParse(
            b.slug + '.' + (process.env.STOREFRONT_BASE_DOMAIN ?? ''),
          );
          if (!host.success) return fail('DOMAIN_UNAVAILABLE', 503);
          await asPlatform(c, org, async () => {
            const mine = await hosts(c, org);
            if (mine.some((h) => h.managed && h.hostname === host.data)) return;
            const claim = await tx.execute(
              sql`insert into website_host(id,org_id,shop_id,hostname,channel,state,managed,check_at) values(${id},${c.platform},${org},${host.data},'both','live',true,now()) on conflict(org_id,hostname) do nothing`,
            );
            if (!claim.rowCount) return fail('DOMAIN_TAKEN', 409);
            // A new free address replaces the old one, which stops working.
            for (const old of mine.filter((h) => h.managed))
              await retireHost(tx, old.id, old.hostname);
            await registerManaged(tx, id, host.data);
          });
          await tx.execute(sql`insert into website(id,org_id,theme,retail,trade,shipping_paise,minimum_paise,payment_account,created_by) values(${v7()},${org},${JSON.stringify(b)}::jsonb,${b.retail},${b.trade},${b.shipping},${b.minimum},${b.account},${user})
 on conflict(org_id) do update set theme=excluded.theme,retail=excluded.retail,trade=excluded.trade,shipping_paise=excluded.shipping_paise,minimum_paise=excluded.minimum_paise,payment_account=excluded.payment_account,version=website.version+1,revision=website.revision+1,updated_by=${user},updated_at=now()`);
          return { host: host.data };
        }
        case 'keys':
          await tx.execute(
            sql`update website_key set retired_at=now() where retired_at is null`,
          );
          await tx.execute(
            sql`insert into website_key(id,org_id,key_version,encrypted_credentials,created_by) values(${id},${org},1,${seal(JSON.stringify(x.merchant), org + id)},${user})`,
          );
          return { id };
        case 'publish': {
          // A trade-only purchase must preserve retail listings inherited from
          // autoList. A previous explicit opt-out still takes precedence.
          if (x.keep && ((x.retail && !s?.retail) || (x.trade && !s?.trade)))
            return fail('CHANNEL_DISABLED', 409);
          const defaultRetail = x.retail || !!(x.keep && s?.autoList);
          for (const p of new Set(x.products)) {
            const r =
              await tx.execute(sql`insert into website_listing(id,org_id,product_id,retail,trade,created_by) select ${v7()},${org},id,${defaultRetail},${x.trade},${user} from product where id=${p}
 on conflict(org_id,product_id) do update set ${
   x.keep
     ? sql`retail=website_listing.retail or ${x.retail},trade=website_listing.trade or excluded.trade`
     : sql`retail=excluded.retail,trade=excluded.trade`
 },updated_by=${user},updated_at=now(),version=website_listing.version+1`);
            if (!r.rowCount) return fail('NOT_FOUND', 404);
          }
          if (!x.keep || (!x.retail && !x.trade)) return { ok: true };
          // Use the same stock, visibility and pricing rules as the storefront,
          // including shop overrides. Count designs, not colour variants.
          const items = await live(tx, undefined, x.products);
          const count = (channel: 'retail' | 'trade') => {
            const offered = items.filter((i) => project(i, channel));
            const designs = new Set(offered.map((i) => i.product));
            const withPhoto = new Set(
              offered.filter((i) => i.photo).map((i) => i.product),
            );
            const available = new Set(
              items.filter((i) => i.available > 0).map((i) => i.product),
            );
            return {
              ready: designs.size,
              missingPrice: available.size - designs.size,
              hiddenOrEmpty: new Set(x.products).size - available.size,
              missingPhoto: designs.size - withPhoto.size,
            };
          };
          return {
            ok: true,
            listing: {
              preview: await isPreviewMode(tx),
              ...(x.retail ? { retail: count('retail') } : {}),
              ...(x.trade ? { trade: count('trade') } : {}),
            },
          };
        }
        case 'accept':
        case 'reject':
          return decide(tx, org, user, x.id, x.action === 'accept');
        case 'dealer':
        case 'quote': {
          const table =
            x.action === 'dealer' ? sql`website_dealer` : sql`website_quote`;
          const r = await tx.execute(
            sql`update ${table} set state=${x.state},updated_by=${user},updated_at=now(),version=version+1 where id=${x.id}`,
          );
          if (!r.rowCount) return fail('NOT_FOUND', 404);
          return { ok: true };
        }
        case 'share':
          return createShare(tx, org, user, id, x);
        case 'revokeShare':
          await tx.execute(
            sql`update website_share set revoked_at=now() where id=${x.id}`,
          );
          return { ok: true };
        case 'savePage':
          return savePage(tx, org, user, x.page);
        case 'deletePage':
          return deletePage(tx, x.id);
        default:
          if (x.action === 'domain') {
            await assertFeature(
              tx,
              x.channel === 'trade' ? 'website_trade' : 'website_retail',
            );
            if (await isPreviewMode(tx))
              return fail('WEBSITE_BUILD_REQUIRED', 402);
          }
          return asPlatform(c, org, () => manageDomain(tx, c.platform, org, x));
      }
    };
    const result = await apply();
    await audit(
      c,
      'website.' + x.action,
      'id' in x ? x.id : id,
      { action: x.action },
      org,
    );
    await tx.execute(
      sql`insert into idempotency_record(org_id,user_id,key,request_hash,response_status,response_body) values(${org},${user},${key},${digest},200,${JSON.stringify(result)}::jsonb)`,
    );
    return result;
  });
}
