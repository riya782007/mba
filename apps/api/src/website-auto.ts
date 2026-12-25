import { hostName, siteSettings } from '@mba/contracts';
import { sql } from 'drizzle-orm';
import { v7 } from 'uuid';

import { audit, type Context } from './shop';
import { first } from './website-catalogue';
import { registerManaged } from './website-domains';

const reserved = new Set([
  'www',
  'trade',
  'admin',
  'api',
  'app',
  'auth',
  'mail',
  'cdn',
  'support',
  'newvora',
  'storefront',
]);
// Address choices for a new shop: its name first, then its name with a short
// code taken from its id, so two shops with one name both get an address.
export function siteSlugs(name: string, id: string) {
  const base = name
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 33)
    .replace(/-+$/, '');
  const stem = base.length >= 3 && !reserved.has(base) ? base : 'shop';
  const tail = id.replace(/-/g, '');
  return [
    ...(stem === 'shop' ? [] : [stem]),
    stem + '-' + tail.slice(-4),
    stem + '-' + tail.slice(-6),
  ];
}
async function platformDo<T>(c: Context, org: string, fn: () => Promise<T>) {
  await c.tx.execute(sql`select set_config('app.org_id',${c.platform},true)`);
  const result = await fn();
  await c.tx.execute(sql`select set_config('app.org_id',${org},true)`);
  return result;
}
// Every shop gets a website the moment it exists: its own newvora.in address,
// its name, and every visible product listed. The trader can change any of it.
export async function autoSite(c: Context, org: string) {
  const base = hostName.safeParse(process.env.STOREFRONT_BASE_DOMAIN);
  if (!base.success) return null;
  const { tx, user } = c;
  if (await first(tx, sql`select 1 from website`)) return null;
  const shop = await first<{ name: string }>(
    tx,
    sql`select name from organization where id=${org}`,
  );
  if (!shop) return null;
  for (const slug of siteSlugs(shop.name, org)) {
    const host = hostName.safeParse(slug + '.' + base.data);
    if (!host.success) continue;
    const id = v7();
    const claimed = await platformDo(c, org, async () => {
      const r = await tx.execute(
        sql`insert into website_host(id,org_id,shop_id,hostname,channel,state,managed,check_at) values(${id},${c.platform},${org},${host.data},'both','live',true,now()) on conflict do nothing`,
      );
      return !!r.rowCount;
    });
    if (!claimed) continue;
    const theme = siteSettings.parse({
      slug,
      name: shop.name.slice(0, 100),
      retail: true,
      autoList: true,
    });
    await tx.execute(
      sql`insert into website(id,org_id,theme,retail,trade,shipping_paise,minimum_paise,payment_account,created_by) values(${v7()},${org},${JSON.stringify(theme)}::jsonb,true,false,${theme.shipping},${theme.minimum},${theme.account},${user}) on conflict(org_id) do nothing`,
    );
    await platformDo(c, org, () => registerManaged(tx, id, host.data));
    await audit(c, 'website.auto', id, { host: host.data }, org);
    return { host: host.data };
  }
  return null;
}
