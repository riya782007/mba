import { billingView, TERMS_VERSION } from '@mba/contracts';
import { sql } from 'drizzle-orm';

import { type Context, inShop, member, prices, summary } from './shop';

// A shop member's own Plan and billing page. Payments show to the owner only.
export async function billingPage(c: Context, id: string) {
  const { tx } = c;
  const view = await inShop(c, id, async () => {
    const owner = await member(c, id);
    const shop = await summary(c, id, owner);
    const usage = (
      await tx.execute(
        sql`select metric,sum(units)::int units from usage_event,organization o where o.id=${id} and usage_event.created_at>=date_trunc('month',now(),o.timezone) group by metric order by metric`,
      )
    ).rows;
    const terms = (
      await tx.execute<{ version: string | null; at: string | null }>(
        sql`select summary->>'version' version,created_at::text at from audit_log where action='terms.accept' order by created_at desc limit 1`,
      )
    ).rows[0];
    return { owner, shop, usage, terms };
  });
  // Newvora keeps subscriptions under its own records, so read them back in its scope.
  const subscriptions = (
    await tx.execute(
      sql`select id,code,status,method,amount::int,period_end::text "periodEnd",access_end::text "accessEnd",next_code "next",invoice_id invoice,created_at::text date from subscription where shop_id=${id} order by created_at desc limit 50`,
    )
  ).rows;
  const grace = subscriptions.some(
    (s) =>
      s.code !== 'build' &&
      typeof s.accessEnd === 'string' &&
      new Date(s.accessEnd) > new Date() &&
      (s.status === 'halted' ||
        (typeof s.periodEnd === 'string' &&
          new Date(s.periodEnd) <= new Date())),
  );
  return billingView.parse({
    shop: grace ? { ...view.shop, status: 'grace' } : view.shop,
    subscriptions: view.owner ? subscriptions : [],
    usage: view.usage,
    terms: {
      current: TERMS_VERSION,
      accepted: view.terms?.version ?? null,
      at: view.terms?.at ?? null,
    },
    prices: await prices(c),
  });
}
