import type { Vision } from '@mba/ai';
import type { ScopedTransaction } from '@mba/db';
import { sql } from 'drizzle-orm';
import { v7 } from 'uuid';

import { AccountProblem } from './errors';

export function paidAllowance(configLimit: number) {
  const serverCap = Math.max(
    1,
    Math.min(10000, Number(process.env.AI_PAID_MONTHLY_LIMIT ?? 300) || 300),
  );
  return configLimit > 0 ? Math.min(configLimit, serverCap) : serverCap;
}

// The caller holds the same per-shop lock as label settings. Commit both
// reservations before sending anything. A failed request still uses its slot.
export async function reserveAttempt(
  context: { org: string; user: string; tx: ScopedTransaction },
  p: Vision,
  model: string,
  feature: 'erp' | 'ai_labels',
  paidLimit: number,
) {
  const { org, user, tx } = context;
  const period = (
    await tx.execute<{ trial: boolean; used: number }>(sql`
 with entitlement as (select source,starts_at from shop_entitlement where feature=${feature} and revoked_at is null and starts_at<=now() and ends_at>now() order by (source='trial'),starts_at limit 1)
 select source='trial' as trial,(select count(*)::int from ai_call where created_at>=case when source='trial' then starts_at else date_trunc('month',now() at time zone 'Asia/Kolkata') at time zone 'Asia/Kolkata' end) as used from entitlement`)
  ).rows[0];
  if (!period || period.used >= (period.trial ? 30 : paidAllowance(paidLimit)))
    throw new AccountProblem(429, 'AI_ALLOWANCE_EXHAUSTED');
  return startAttempt(
    tx,
    org,
    user,
    p,
    model,
    feature === 'erp' ? 'ai_brief' : 'ai',
  );
}
export async function startAttempt(
  tx: ScopedTransaction,
  org: string,
  user: string | null,
  p: Vision,
  model: string,
  metric: 'ai_brief' | 'ai' | 'ai_health',
) {
  const id = v7();
  try {
    await tx.execute(
      sql`insert into ai_call(id,org_id,created_by,provider,model,status)values(${id},${org},${user},${p},${model},'pending')`,
    );
  } catch (error) {
    const cause = error instanceof Error ? error.cause : undefined;
    if (cause instanceof Error && cause.message === 'AI_DAILY_LIMIT')
      throw new AccountProblem(429, 'AI_DAILY_LIMIT');
    throw error;
  }
  await tx.execute(
    sql`insert into usage_event(id,org_id,created_by,metric,units,provider)values(${id},${org},${user},${metric},1,${p})`,
  );
  return id;
}

export async function finishAttempt(
  tx: ScopedTransaction,
  id: string,
  status: string,
  tokens: number,
  started: number,
  price: number | null,
) {
  const cost =
    price === null || !tokens
      ? null
      : Number((BigInt(tokens) * BigInt(price) + 999999n) / 1000000n);
  await tx.execute(
    sql`update ai_call set status=${status},tokens=${tokens},ms=${Date.now() - started},cost_paise=${cost} where id=${id}`,
  );
  await tx.execute(
    sql`update usage_event set cost_paise=${cost} where id=${id}`,
  );
}
