import { type SetupCheckout, setupQuote } from '@mba/contracts';
import { sql } from 'drizzle-orm';
import { v7 } from 'uuid';

import { gross } from './plans';
import { razorpayClient, type Remote } from './razorpay';
import {
  audit,
  available,
  conflict,
  type Context,
  lockShopOrders,
  prices,
} from './shop';

/**
 * The owner's one-time setup fee. Newvora prices the picked items itself, so a
 * stale or edited page can't change the amount, and anything that needs an
 * expert (over ₹40,000) is refused here and priced by a person.
 */
export async function setupPrepare(
  c: Context,
  x: SetupCheckout,
): Promise<Remote> {
  const build = (await prices(c)).find((p) => p.code === 'build');
  const q = setupQuote(
    x.picked,
    build ? { website: Math.round(build.net / 100) } : {},
  );
  if (q.needsExpert || q.totalInr !== x.total) conflict();
  const amount = gross(q.totalInr * 100);
  const items = Object.fromEntries(
    q.lines.filter((l) => l.id !== 'base').map((l) => [l.id, l.units]),
  );
  // The standalone website link and itemised checkout share a shop lock.
  // Never replace a pending website payment with a second, different link.
  await lockShopOrders(c, x.shop);
  if (items.website) await available(c, x.shop, 'build');
  else if (
    (
      await c.tx.execute(
        sql`select 1 from setup_order where shop_id=${x.shop} and status in ('creating','created') and items @> '{"website":1}'::jsonb limit 1`,
      )
    ).rowCount
  )
    conflict();
  const { call } = razorpayClient();
  // A new quote replaces an unpaid one, so a shop never holds two open links.
  await c.tx.execute(
    sql`update setup_order set status='cancelled',updated_at=now(),updated_by=${c.user},version=version+1 where shop_id=${x.shop} and status in ('creating','created')`,
  );
  const id = v7();
  await c.tx.execute(
    sql`insert into setup_order(id,org_id,shop_id,items,lines,amount,created_by)values(${id},${c.platform},${x.shop},${JSON.stringify(items)}::jsonb,${JSON.stringify(q.lines)}::jsonb,${amount},${c.user})`,
  );
  await audit(c, 'setup.start', id, {
    shop: x.shop,
    total: q.totalInr,
    items,
  });
  return {
    send: () =>
      call('payment_links', {
        amount,
        currency: 'INR',
        reference_id: id,
        accept_partial: false,
        description: 'Newvora one-time setup',
        notes: { kind: 'setup', reference: id },
      }),
    async complete(ctx, r) {
      if (!r.short_url) conflict();
      const changed = await ctx.tx.execute(
        sql`update setup_order set provider_id=${r.id},checkout_url=${r.short_url},status='created',updated_at=now(),version=version+1 where id=${id} and status='creating'`,
      );
      if (!changed.rowCount) conflict();
      await audit(ctx, 'setup.created', id, { shop: x.shop });
      return { ok: true, url: r.short_url };
    },
  };
}
