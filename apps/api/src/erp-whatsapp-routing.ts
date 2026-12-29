import { sql } from 'drizzle-orm';

import { fail } from './billing-book';
import { type Ctx, rows } from './erp-stock';

// Take the shop lock first on every path, including retests and removals.
// The locks last until the tenant transaction commits or rolls back.
export async function lockWhatsAppShop(c: Pick<Ctx, 'tx' | 'org'>) {
  await c.tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(${'whatsapp-shop:' + c.org.toLowerCase()},0))`,
  );
}

export async function reserveNumber(c: Ctx, phone: string) {
  await lockWhatsAppShop(c);
  // A row lock would miss two shops connecting the same unused number.
  await c.tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(${'whatsapp-phone:' + phone},0))`,
  );
  const owner = await routeOwner(c.tx, phone);
  if (owner !== null && owner !== c.org.toLowerCase())
    return fail('WHATSAPP_NUMBER_IN_USE', 409);
}

export async function routeOwner(tx: Ctx['tx'], phone: string) {
  const [route] = await rows<{ org: string | null }>(
    tx,
    sql`select erp_whatsapp_route_org(${phone}) as org`,
  );
  if (!route) return fail('WHATSAPP_ROUTE_UNAVAILABLE', 503);
  return route.org;
}

/** Only after the provider verifies the credentials for this number. */
export async function routeSet(c: Ctx, phone: string) {
  await reserveNumber(c, phone);
  await c.tx.execute(sql`select erp_whatsapp_route_set(${phone})`);
}

export async function routeClear(c: Ctx) {
  await lockWhatsAppShop(c);
  await c.tx.execute(sql`select erp_whatsapp_route_clear()`);
}
