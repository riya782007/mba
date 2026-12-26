import { type ErpCommand } from '@mba/contracts';
import { sql } from 'drizzle-orm';
import { v7 } from 'uuid';

import { fail } from './billing-book';
import { credentialsFor } from './erp-connections';
import { istToday } from './erp-counters';
import { receipt } from './erp-sales';
import { type Ctx, rows } from './erp-stock';

// Payment links: the shop sends a customer a Razorpay link for a GST
// invoice, made with the shop's own Razorpay keys from Connections. The
// money goes straight to the shop's Razorpay account; the ERP never holds
// it. When a check finds the link paid, the ERP books an ordinary customer
// receipt into the bank account chosen when the link was made, once.

type Cmd<A extends ErpCommand['action']> = Extract<ErpCommand, { action: A }>;
type Keys = { keyId: string; keySecret: string };

const API = 'https://api.razorpay.com/v1/payment_links';

type Remote = {
  id?: unknown;
  short_url?: unknown;
  status?: unknown;
  amount?: unknown;
  amount_paid?: unknown;
  payments?: unknown;
};

async function razorpay(
  keys: Keys,
  path: string,
  init: RequestInit = {},
): Promise<Remote> {
  let r: Response;
  try {
    r = await fetch(API + path, {
      ...init,
      redirect: 'error',
      signal: AbortSignal.timeout(10000),
      headers: {
        'content-type': 'application/json',
        authorization:
          'Basic ' +
          Buffer.from(keys.keyId + ':' + keys.keySecret).toString('base64'),
      },
    });
  } catch {
    /* Never pass upstream errors or keys on. */
    return fail('RAZORPAY_UNREACHABLE', 502);
  }
  if (r.status === 401 || r.status === 403)
    return fail('RAZORPAY_KEYS_REFUSED', 409);
  if (!r.ok) return fail('RAZORPAY_REFUSED', 502);
  return ((await r.json().catch(() => null)) ?? {}) as Remote;
}

async function keys(c: Ctx): Promise<Keys> {
  const k = await credentialsFor(c, 'razorpay');
  if (!k) return fail('RAZORPAY_NOT_CONNECTED', 409);
  return k;
}

type Invoice = {
  unit: string;
  customer: string;
  docNo: string;
  total: string;
  name: string;
};

async function invoiceRow(c: Ctx, id: string) {
  const inv = (
    await rows<Invoice>(
      c.tx,
      sql`select i.ou_id unit,i.customer_id customer,i.doc_no "docNo",i.total::text total,k.name
        from erp_sales_invoice i join erp_customer k on k.id=i.customer_id where i.id=${id}`,
    )
  )[0];
  if (!inv) return fail('INVOICE_NOT_FOUND', 404);
  return inv;
}

export type PaymentLink = {
  id: string;
  url: string;
  amount: number;
  status: 'created' | 'paid' | 'cancelled' | 'expired';
  receiptNo: string | null;
  createdAt: string;
};

const LIST = sql`select l.id,l.url,l.amount::int amount,l.status,r.doc_no "receiptNo",l.created_at::text "createdAt"
  from erp_payment_link l left join erp_receipt r on r.id=l.receipt_id`;

export async function paymentLinks(c: Ctx, x: Cmd<'paymentLinks'>) {
  return {
    links: await rows<PaymentLink>(
      c.tx,
      sql`${LIST} where l.invoice_id=${x.invoice} order by l.created_at desc`,
    ),
  };
}

export async function paymentLink(c: Ctx, x: Cmd<'paymentLink'>) {
  const inv = await invoiceRow(c, x.invoice);
  const amount = x.amount ?? Number(inv.total);
  if (amount < 100) fail('AMOUNT_TOO_SMALL');
  if (amount > Number(inv.total)) fail('MORE_THAN_INVOICE');
  const acc = (
    await rows<{ cash: boolean; active: boolean; key: string | null }>(
      c.tx,
      sql`select is_cash cash,active,system_key key from erp_account where id=${x.account}`,
    )
  )[0];
  if (!acc) fail('ACCOUNT_NOT_FOUND', 404);
  if (!acc.cash || !acc.active || acc.key === 'CASH')
    fail('NOT_A_BANK_ACCOUNT');
  const open = await rows<{ id: string }>(
    c.tx,
    sql`select id from erp_payment_link where invoice_id=${x.invoice} and status='created'`,
  );
  if (open.length) fail('LINK_ALREADY_OPEN', 409);
  const k = await keys(c);
  const id = v7();
  // https://razorpay.com/docs/api/payments/payment-links/create-standard/
  // The shop sends the link itself, so Razorpay sends no SMS or email.
  const made = await razorpay(k, '', {
    method: 'POST',
    body: JSON.stringify({
      amount,
      currency: 'INR',
      reference_id: id.replace(/-/g, ''),
      description: ('Invoice ' + inv.docNo).slice(0, 2048),
      customer: { name: inv.name.slice(0, 100) },
      notify: { sms: false, email: false },
      reminder_enable: false,
      notes: { invoice: inv.docNo },
    }),
  });
  if (
    typeof made.id !== 'string' ||
    !/^plink_[A-Za-z0-9]{6,30}$/.test(made.id) ||
    typeof made.short_url !== 'string' ||
    !/^https:\/\/[^\s]{1,190}$/.test(made.short_url)
  )
    return fail('RAZORPAY_REFUSED', 502);
  await c.tx.execute(
    sql`insert into erp_payment_link(id,org_id,invoice_id,account_id,provider_id,url,amount,created_by,updated_by)
      values(${id},${c.org},${x.invoice},${x.account},${made.id},${made.short_url},${amount},${c.user},${c.user})`,
  );
  return { id, url: made.short_url, amount, status: 'created' as const };
}

type Stored = {
  invoice: string;
  account: string;
  remote: string;
  amount: string;
  status: PaymentLink['status'];
};

async function stored(c: Ctx, id: string) {
  const l = (
    await rows<Stored>(
      c.tx,
      sql`select invoice_id invoice,account_id account,provider_id remote,amount::text amount,status
        from erp_payment_link where id=${id}`,
    )
  )[0];
  if (!l) return fail('LINK_NOT_FOUND', 404);
  return l;
}

async function setStatus(
  c: Ctx,
  id: string,
  status: PaymentLink['status'],
  receiptId: string | null = null,
) {
  await c.tx.execute(
    sql`update erp_payment_link set status=${status},receipt_id=${receiptId},
      updated_at=now(),updated_by=${c.user},version=version+1 where id=${id} and status='created'`,
  );
}

function firstPayment(r: Remote): string | null {
  if (!Array.isArray(r.payments)) return null;
  for (const p of r.payments as { payment_id?: unknown; status?: unknown }[])
    if (
      typeof p?.payment_id === 'string' &&
      /^pay_[A-Za-z0-9]{6,30}$/.test(p.payment_id) &&
      (p.status === 'captured' || p.status === undefined)
    )
      return p.payment_id;
  return null;
}

export async function paymentLinkCheck(c: Ctx, x: Cmd<'paymentLinkCheck'>) {
  const l = await stored(c, x.id);
  if (l.status !== 'created') return { id: x.id, status: l.status };
  // https://razorpay.com/docs/api/payments/payment-links/fetch-id-standard/
  const r = await razorpay(await keys(c), '/' + l.remote);
  if (r.status === 'paid') {
    const paid = Number(r.amount_paid ?? 0);
    // Book only what Razorpay says arrived, never more than the link asked.
    if (!Number.isInteger(paid) || paid < 1 || paid > Number(l.amount))
      return fail('RAZORPAY_REFUSED', 502);
    const inv = await invoiceRow(c, l.invoice);
    const rec = await receipt(c, {
      action: 'receipt',
      unit: inv.unit,
      customer: inv.customer,
      account: l.account,
      date: istToday(),
      amount: paid,
      mode: 'upi',
      reference: firstPayment(r) ?? l.remote,
    });
    await setStatus(c, x.id, 'paid', rec.id);
    return { id: x.id, status: 'paid' as const, receiptNo: rec.docNo };
  }
  if (r.status === 'cancelled' || r.status === 'expired') {
    await setStatus(c, x.id, r.status);
    return { id: x.id, status: r.status };
  }
  return { id: x.id, status: 'created' as const };
}

export async function paymentLinkCancel(c: Ctx, x: Cmd<'paymentLinkCancel'>) {
  const l = await stored(c, x.id);
  if (l.status !== 'created') fail('LINK_NOT_OPEN', 409);
  // https://razorpay.com/docs/api/payments/payment-links/cancel-standard/
  const r = await razorpay(await keys(c), '/' + l.remote + '/cancel', {
    method: 'POST',
  });
  // Someone may have paid in the meantime: book that instead.
  if (r.status === 'paid')
    return paymentLinkCheck(c, { action: 'paymentLinkCheck', id: x.id });
  await setStatus(c, x.id, 'cancelled');
  return { id: x.id, status: 'cancelled' as const };
}
