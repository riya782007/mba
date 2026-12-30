import {
  type Code,
  code,
  type OwnerPlan,
  PAUSE_DAYS_PER_YEAR,
  type ReminderKind,
} from '@mba/contracts';
import { sql } from 'drizzle-orm';
import { z } from 'zod';

import { prepare, razorpayClient, type Remote } from './razorpay';
import { audit, conflict, type Context, planRows } from './shop';

const DAY = 86_400_000;

/** One pause the owner asked for, and when it really ended. */
export type PauseSpan = { from: number; until: number; ended: number | null };

/** Days of pause used in the 365 days before `now`, and when the current one ends. */
export function pauseAllowance(spans: readonly PauseSpan[], now = Date.now()) {
  const since = now - 365 * DAY;
  let used = 0;
  let resumeAt: number | null = null;
  for (const s of spans) {
    const end = Math.min(s.ended ?? s.until, s.until, now);
    const start = Math.max(s.from, since);
    if (end > start) used += Math.ceil((end - start) / DAY);
    if (s.ended === null && s.until > now) resumeAt = s.until;
  }
  used = Math.min(used, PAUSE_DAYS_PER_YEAR);
  return { used, left: PAUSE_DAYS_PER_YEAR - used, resumeAt };
}

export type ReminderSub = {
  code: Code;
  status: string;
  method: string;
  amount: number;
  periodEnd: string | null;
  accessEnd: string | null;
};
export type Reminder = {
  kind: ReminderKind;
  date: string;
  amount?: number;
  code?: Code;
};

/** The reminders an owner should see today, most urgent first. */
export function reminders(
  shop: { status: string; trialEnd: string },
  subs: readonly ReminderSub[],
  resumeAt: number | null,
  now = Date.now(),
): Reminder[] {
  const out: Reminder[] = [];
  const within = (iso: string | null, days: number) =>
    !!iso && Date.parse(iso) > now && Date.parse(iso) - now <= days * DAY;
  const base = subs.filter((s) => s.code !== 'build' && s.code !== 'website');
  const live = base.filter(
    (s) => !['cancelled', 'completed', 'expired', 'failed'].includes(s.status),
  );
  for (const s of live) {
    if (s.status === 'halted' || s.status === 'pending')
      out.push({
        kind: 'payment_failed',
        date: s.accessEnd ?? s.periodEnd ?? new Date(now).toISOString(),
        amount: s.amount,
        code: s.code,
      });
    else if (s.status === 'paused') {
      if (resumeAt)
        out.push({
          kind: resumeAt - now <= 7 * DAY ? 'resuming' : 'paused',
          date: new Date(resumeAt).toISOString(),
          amount: s.amount,
          code: s.code,
        });
    } else if (s.method === 'razorpay' && within(s.periodEnd, 3))
      out.push({
        kind: 'renewal',
        date: s.periodEnd as string,
        amount: s.amount,
        code: s.code,
      });
    else if (s.method !== 'razorpay' && within(s.accessEnd, 7))
      out.push({
        kind: 'pay_manual',
        date: s.accessEnd as string,
        amount: s.amount,
        code: s.code,
      });
  }
  const paying = live.some((s) => s.accessEnd && Date.parse(s.accessEnd) > now);
  if (!paying) {
    if (shop.status === 'trial' && within(shop.trialEnd, 3))
      out.push({ kind: 'trial_ending', date: shop.trialEnd });
    else if (shop.status === 'locked' && Date.parse(shop.trialEnd) <= now)
      out.push({ kind: 'trial_ended', date: shop.trialEnd });
  }
  const rank: ReminderKind[] = [
    'payment_failed',
    'trial_ended',
    'pay_manual',
    'trial_ending',
    'resuming',
    'renewal',
    'paused',
  ];
  return out.sort((a, b) => rank.indexOf(a.kind) - rank.indexOf(b.kind));
}

/** Pauses and resumes on this shop's subscriptions, read in Newvora's scope. */
export async function pauseSpans(c: Context, shop: string) {
  const rows = (
    await c.tx.execute<{
      action: string;
      target: string;
      at: string;
      summary: Record<string, unknown>;
    }>(
      sql`select action,target_id::text target,created_at::text at,summary from audit_log where action in ('plan.pause','plan.resume') and summary->>'shop'=${shop} and created_at>now()-interval '400 days' order by created_at`,
    )
  ).rows;
  const spans: (PauseSpan & { target: string })[] = [];
  for (const r of rows) {
    if (r.action === 'plan.pause') {
      const until = Date.parse(String(r.summary.until));
      if (Number.isFinite(until))
        spans.push({
          target: r.target,
          from: Date.parse(r.at),
          until,
          ended: null,
        });
    } else {
      const open = [...spans]
        .reverse()
        .find((s) => s.target === r.target && s.ended === null);
      if (open) open.ended = Date.parse(r.at);
    }
  }
  return spans;
}

const live = sql`status in ('activated','charged','active') and period_end>now() and next_code is null`;

/** The owner's own pause or resume, checked against the yearly allowance. */
export async function ownerPrepare(c: Context, x: OwnerPlan): Promise<Remote> {
  if (x.action === 'pause') {
    const row = (
      await c.tx.execute(
        sql`select method from subscription where id=${x.id} and shop_id=${x.shop} and version=${x.version} and code not in ('build','website') and ${live}`,
      )
    ).rows[0];
    if (!row) conflict();
    // Plans paid in cash or by bank simply aren't renewed; only autopay is paused.
    if (row.method !== 'razorpay') conflict();
    const allowance = pauseAllowance(await pauseSpans(c, x.shop));
    if (x.days > allowance.left) conflict();
    const until = new Date(Date.now() + x.days * DAY).toISOString();
    const inner = await prepare(c, {
      action: 'pause',
      shop: x.shop,
      id: x.id,
      version: x.version,
    });
    return {
      send: inner.send,
      async complete(ctx, r) {
        const done = await inner.complete(ctx, r);
        await audit(ctx, 'plan.pause', x.id, {
          shop: x.shop,
          days: x.days,
          until,
        });
        return done;
      },
    };
  }
  const row = (
    await c.tx.execute(
      sql`select provider_id,code,period_end from subscription where id=${x.id} and shop_id=${x.shop} and version=${x.version} and method='razorpay' and status='paused' for update`,
    )
  ).rows[0];
  if (!row) conflict();
  await c.tx.execute(
    sql`update subscription set version=version+1,updated_by=${c.user},updated_at=now(),status='changing' where id=${x.id}`,
  );
  return resumeRemote(x.shop, x.id, String(row.provider_id), {
    code: code.parse(row.code),
    periodEnd: row.period_end ? String(row.period_end) : null,
    auto: false,
  });
}

function resumeRemote(
  shop: string,
  id: string,
  provider: string,
  row: { code: Code; periodEnd: string | null; auto: boolean },
): Remote {
  const { call } = razorpayClient();
  return {
    send: () =>
      call('subscriptions/' + provider + '/resume', { resume_at: 'now' }),
    async complete(ctx, r) {
      if (r.id !== provider) conflict();
      if (r.status && r.status !== 'active') conflict();
      const end = row.periodEnd ? new Date(row.periodEnd) : new Date();
      const changed = await ctx.tx.execute(
        sql`update subscription set status='active',access_end=greatest(access_end,period_end),updated_at=now(),version=version+1 where id=${id} and status in ('changing','paused')`,
      );
      if (!changed.rowCount) conflict();
      await planRows(ctx, shop, id, row.code, end, row.auto);
      await audit(
        ctx,
        'plan.resume',
        id,
        { shop, auto: row.auto },
        ctx.platform,
        row.auto,
      );
      return { ok: true };
    },
  };
}

/** Paused plans whose chosen pause has run out; resumed by the daily job. */
export async function duePauses(c: Context) {
  const rows = (
    await c.tx.execute<{
      id: string;
      shop: string;
      provider: string;
      code: string;
      period: string | null;
      until: string;
    }>(
      sql`select s.id,s.shop_id::text shop,s.provider_id provider,s.code,s.period_end::text period,a.summary->>'until' until
      from subscription s join lateral (select summary,created_at from audit_log where action='plan.pause' and target_id=s.id order by created_at desc limit 1) a on true
      where s.status='paused' and s.method='razorpay'
      and not exists(select 1 from audit_log r where r.action='plan.resume' and r.target_id=s.id and r.created_at>a.created_at)
      and (a.summary->>'until')::timestamptz<=now() limit 20`,
    )
  ).rows;
  return rows.map((r) => ({
    shop: r.shop,
    id: r.id,
    remote: resumeRemote(r.shop, r.id, z.string().parse(r.provider), {
      code: code.parse(r.code),
      periodEnd: r.period,
      auto: true,
    }),
  }));
}
