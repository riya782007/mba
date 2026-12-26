import type { ErpCommand } from '@mba/contracts';
import type { ScopedTransaction } from '@mba/db';
import { sql } from 'drizzle-orm';
import { v7 } from 'uuid';

import { fail } from './billing-book';

// Step C: ERP items on the shop website and shared catalogue. The database
// functions (migration 0041) do the writing; this counts, calls and keeps the
// website's stock in step after every ERP write.

type Ctx = { tx: ScopedTransaction; org: string; user: string; role: string };
type Cmd = Extract<ErpCommand, { action: 'websitePublish' }>;

// The API can deploy before the migration is applied. Until the functions
// exist, ERP writes go on exactly as before.
let ready: { ok: boolean; at: number } | undefined;
async function installed(tx: ScopedTransaction) {
  if (ready?.ok || (ready && Date.now() - ready.at < 300_000)) return ready.ok;
  const r = await tx.execute<{ ok: boolean }>(
    sql`select to_regprocedure('public.erp_website_sync(uuid)') is not null ok`,
  );
  ready = { ok: Boolean(r.rows[0]?.ok), at: Date.now() };
  return ready.ok;
}
export function resetInstalled() {
  ready = undefined;
}

export async function websitePublish(c: Ctx, x: Cmd) {
  const counts = (
    await c.tx.execute<{
      ready: number;
      linked: number;
      unpriced: number;
    }>(
      sql`select count(*) filter(where i.variant_id is null and i.rsp>0)::int ready,
        count(*) filter(where i.variant_id is not null)::int linked,
        count(*) filter(where i.variant_id is null and i.rsp=0)::int unpriced
        from erp_item i join erp_style s on s.id=i.style_id
        where i.active and s.active
        ${x.items ? sql`and i.id=any(${sql.param(x.items)}::uuid[])` : sql``}`,
    )
  ).rows[0] ?? { ready: 0, linked: 0, unpriced: 0 };
  if (x.dryRun) return { ...counts, available: await installed(c.tx) };
  if (!(await installed(c.tx))) return fail('WEBSITE_LINK_NOT_READY', 409);
  const published = (
    await c.tx.execute<{ n: number }>(
      sql`select erp_website_publish(${v7()},${x.items ? sql`${sql.param(x.items)}::uuid[]` : sql`null::uuid[]`}) n`,
    )
  ).rows[0]?.n;
  const synced = await syncWebsiteStock(c);
  return {
    published: published ?? 0,
    synced,
    left: Math.max(counts.ready - (published ?? 0), 0),
  };
}

/** Sets the website's stock for linked items to ERP stock. A no-op for shops
 * with nothing linked, and before migration 0041 is applied. */
export async function syncWebsiteStock(c: Ctx) {
  if (!(await installed(c.tx))) return 0;
  const r = await c.tx.execute<{ n: number }>(
    sql`select erp_website_sync(${v7()}) n`,
  );
  return r.rows[0]?.n ?? 0;
}
