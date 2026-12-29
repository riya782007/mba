import { type ErpCommand } from '@mba/contracts';
import { sql } from 'drizzle-orm';
import { v7 } from 'uuid';

import { fail } from './billing-book';
import { credentialsFor } from './erp-connections';
import { billScope } from './erp-retail';
import { type Ctx, rows } from './erp-stock';

// Bills and GST invoices on WhatsApp, from the shop's own number with the
// keys saved under Connections. Meta allows a business to start a chat only
// with a message template it has approved, so the shop names its template
// (bill_ready by default) and the ERP fills its four body values:
// {{1}} customer, {{2}} shop, {{3}} bill or invoice number, {{4}} amount.
// Every send is recorded, with Meta's message ID or the reason it failed.

type Cmd<A extends ErpCommand['action']> = Extract<ErpCommand, { action: A }>;

const rupees = (paise: number) =>
  '₹' +
  (paise / 100).toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });

type Doc = {
  no: string;
  amount: string;
  phone: string | null;
  name: string | null;
  shop: string;
};

async function doc(c: Ctx, kind: 'bill' | 'invoice', id: string) {
  if (kind === 'bill') {
    const b = (
      await rows<Doc>(
        c.tx,
        sql`select b.doc_no no,b.payable::text amount,b.customer_phone phone,b.customer_name name,st.name shop
          from erp_bill b join erp_site st on st.id=b.site_id where b.id=${id} and ${billScope(c)}`,
      )
    )[0];
    if (!b) return fail('BILL_NOT_FOUND', 404);
    return b;
  }
  // GST invoices are back-office documents.
  if (c.role !== 'owner' && c.role !== 'admin') return fail('FORBIDDEN', 403);
  const i = (
    await rows<Doc>(
      c.tx,
      sql`select i.doc_no no,i.total::text amount,k.phone,k.name,u.legal_name shop
        from erp_sales_invoice i join erp_customer k on k.id=i.customer_id
        join erp_org_unit u on u.id=i.ou_id where i.id=${id}`,
    )
  )[0];
  if (!i) return fail('INVOICE_NOT_FOUND', 404);
  return i;
}

// Meta's error codes that the owner can act on.
// https://developers.facebook.com/docs/whatsapp/cloud-api/support/error-codes
function problemFor(status: number, code: unknown) {
  if (status === 401 || code === 190) return 'KEYS_REFUSED';
  if (code === 131042) return 'PAYMENT_METHOD_NEEDED';
  if (code === 131030) return 'NOT_AN_ALLOWED_NUMBER';
  if (code === 132000 || code === 132001 || code === 132012)
    return 'TEMPLATE_REFUSED';
  if (code === 131026) return 'NOT_ON_WHATSAPP';
  return 'NOT_SENT';
}

export async function whatsappSend(c: Ctx, x: Cmd<'whatsappSend'>) {
  const d = await doc(c, x.kind, x.id);
  if (!d.phone || !/^[6-9][0-9]{9}$/.test(d.phone)) fail('NO_PHONE');
  const keys = await credentialsFor(c, 'whatsapp');
  if (!keys) return fail('WHATSAPP_NOT_CONNECTED', 409);
  const recent = await rows<{ id: string }>(
    c.tx,
    sql`select id from erp_message where kind=${x.kind} and doc_id=${x.id}
      and status='sent' and created_at>now()-interval '2 minutes'`,
  );
  if (recent.length) fail('ALREADY_SENT', 409);
  const text = (t: string) => ({ type: 'text', text: t.slice(0, 60) });
  type Reply = { messages?: { id?: unknown }[]; error?: { code?: unknown } };
  const res: { status: number; body: Reply | null } = {
    status: 0,
    body: null,
  };
  try {
    // https://developers.facebook.com/docs/whatsapp/cloud-api/guides/send-message-templates
    const r = await fetch(
      'https://graph.facebook.com/' + keys.phoneNumberId + '/messages',
      {
        method: 'POST',
        redirect: 'error',
        signal: AbortSignal.timeout(10000),
        headers: {
          'content-type': 'application/json',
          authorization: 'Bearer ' + keys.accessToken,
        },
        body: JSON.stringify({
          messaging_product: 'whatsapp',
          to: '91' + d.phone,
          type: 'template',
          template: {
            name: keys.billTemplate ?? 'bill_ready',
            language: { code: keys.language ?? 'en' },
            components: [
              {
                type: 'body',
                parameters: [
                  text(d.name?.trim() || 'Customer'),
                  text(d.shop),
                  text(d.no),
                  text(rupees(Number(d.amount))),
                ],
              },
            ],
          },
        }),
      },
    );
    res.status = r.status;
    res.body = (await r.json().catch(() => null)) as Reply | null;
  } catch {
    /* Never pass upstream errors or the token on. */
  }
  const { status, body } = res;
  const wamid = body?.messages?.[0]?.id;
  const sent =
    status >= 200 &&
    status < 300 &&
    typeof wamid === 'string' &&
    wamid.length <= 200;
  const problem = sent
    ? null
    : status === 0
      ? 'UNREACHABLE'
      : problemFor(status, body?.error?.code);
  const id = v7();
  await c.tx.execute(
    sql`insert into erp_message(id,org_id,kind,doc_id,status,provider_id,problem,created_by)
      values(${id},${c.org},${x.kind},${x.id},${sent ? 'sent' : 'failed'},${sent ? wamid : null},${problem},${c.user})`,
  );
  // Each bill sent is a paid utility message on the WhatsApp account that
  // Newvora pays Meta for; counted per shop so the plan price covers it.
  if (sent)
    await c.tx.execute(
      sql`insert into usage_event(id,org_id,created_by,metric,units,provider)values(${v7()},${c.org},${c.user},'whatsapp',1,'meta')`,
    );
  return {
    id,
    status: sent ? ('sent' as const) : ('failed' as const),
    problem,
    to: '…' + d.phone.slice(-4),
  };
}

export async function whatsappSent(c: Ctx, x: Cmd<'whatsappSent'>) {
  await doc(c, x.kind, x.id);
  return {
    messages: await rows<{
      id: string;
      status: 'sent' | 'failed';
      problem: string | null;
      at: string;
    }>(
      c.tx,
      sql`select id,status,problem,created_at::text at from erp_message
        where kind=${x.kind} and doc_id=${x.id} order by created_at desc limit 10`,
    ),
  };
}
