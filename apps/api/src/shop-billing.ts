import { billingView, TERMS_VERSION } from '@mba/contracts';
import { sql } from 'drizzle-orm';

import { pauseAllowance, pauseSpans, reminders } from './plan-owner';
import { gstRegistered } from './plans';
import { type Context, inShop, member, prices, summary } from './shop';

/** Newvora as the issuer of receipts; GSTIN only once it is registered. */
export function seller() {
  const gstin = (process.env.NEWVORA_GSTIN ?? '').trim().toUpperCase();
  const pan = (process.env.NEWVORA_PAN ?? '').trim().toUpperCase();
  const udyam = (process.env.NEWVORA_UDYAM ?? '').trim().toUpperCase();
  return {
    name: process.env.NEWVORA_LEGAL_NAME?.trim() || 'Newvora',
    address:
      process.env.NEWVORA_ADDRESS?.trim() ||
      '13-I Pocket 4, Mayur Vihar Phase 3, Delhi 110096',
    gstin: gstRegistered(gstin) ? gstin : null,
    // Shown on receipts until Newvora has a GSTIN; a PAN is 5 letters, 4 digits, 1 letter.
    // The MSME (Udyam) number identifies the business and is preferred: with it
    // set, the owner's personal PAN is not printed (owner, 31 Dec).
    udyam: /^UDYAM-[A-Z]{2}-\d{2}-\d{7}$/.test(udyam) ? udyam : null,
    pan:
      /^UDYAM-[A-Z]{2}-\d{2}-\d{7}$/.test(udyam) ||
      !/^[A-Z]{5}\d{4}[A-Z]$/.test(pan)
        ? null
        : pan,
    email: 'riya@newvora.in',
    phone: '+91 83770 62790',
  };
}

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
    const buyer = (
      await tx.execute<{
        name: string | null;
        address: string | null;
        gstin: string | null;
      }>(
        sql`select coalesce(s.config->'seller'->>'name',o.name) name,s.config->'seller'->>'address' address,s.config->'seller'->>'gstin' gstin from organization o left join billing_settings s on s.org_id=o.id where o.id=${id}`,
      )
    ).rows[0];
    return { owner, shop, usage, terms, buyer };
  });
  // Newvora keeps subscriptions under its own records, so read them back in its scope.
  const subscriptions = (
    await tx.execute(
      sql`select id,code,status,method,amount::int,period_end::text "periodEnd",access_end::text "accessEnd",next_code "next",invoice_id invoice,created_at::text date,version from subscription where shop_id=${id} order by created_at desc limit 50`,
    )
  ).rows;
  const setupOrders = view.owner
    ? (
        await tx.execute(
          sql`select id,amount::int,status,created_at::text date,lines from setup_order where shop_id=${id} and status<>'creating' order by created_at desc limit 20`,
        )
      ).rows
    : [];
  const grace = subscriptions.some(
    (s) =>
      s.code !== 'build' &&
      typeof s.accessEnd === 'string' &&
      new Date(s.accessEnd) > new Date() &&
      (s.status === 'halted' ||
        (typeof s.periodEnd === 'string' &&
          new Date(s.periodEnd) <= new Date())),
  );
  const shop = grace ? { ...view.shop, status: 'grace' } : view.shop;
  const typed = subscriptions as unknown as Parameters<typeof reminders>[1];
  const pause = pauseAllowance(view.owner ? await pauseSpans(c, id) : []);
  return billingView.parse({
    shop,
    subscriptions: view.owner ? subscriptions : [],
    reminders: view.owner ? reminders(view.shop, typed, pause.resumeAt) : [],
    pause: {
      used: pause.used,
      left: pause.left,
      resumeAt: pause.resumeAt ? new Date(pause.resumeAt).toISOString() : null,
    },
    seller: seller(),
    setupOrders,
    buyer: view.owner
      ? {
          name: view.buyer?.name ?? view.shop.name,
          address: view.buyer?.address ?? null,
          gstin: view.buyer?.gstin ?? null,
        }
      : undefined,
    usage: view.usage,
    terms: {
      current: TERMS_VERSION,
      accepted: view.terms?.version ?? null,
      at: view.terms?.at ?? null,
    },
    prices: await prices(c),
  });
}
