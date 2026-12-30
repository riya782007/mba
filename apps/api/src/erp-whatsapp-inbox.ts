import { createHmac, timingSafeEqual } from 'node:crypto';

import { type ErpCommand, stopsOffers } from '@mba/contracts';
import { type createDatabase } from '@mba/db';
import { type RawBodyRequest } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { type FastifyRequest } from 'fastify';
import { v7 } from 'uuid';
import { z } from 'zod';

import { fail } from './billing-book';
import { credentialsFor } from './erp-connections';
import { type Ctx, rows } from './erp-stock';
import { lockWhatsAppShop, routeOwner } from './erp-whatsapp-routing';
import { AccountProblem } from './errors';
import { platformId } from './shop';

// WhatsApp inbox. Meta posts every connected shop's messages and delivery
// updates to Newvora's one webhook, signed with Newvora's app secret and
// naming the shop's number by its phone number ID; the route table maps that
// ID to the shop. Customers' messages open Meta's 24-hour window, inside which
// staff answer in their own words from the ERP. Outside it a business may
// only start with an approved template, as bills already do.
// https://developers.facebook.com/docs/whatsapp/cloud-api/webhooks/components
// https://developers.facebook.com/docs/graph-api/webhooks/getting-started

type Cmd<A extends ErpCommand['action']> = Extract<ErpCommand, { action: A }>;
type Db = ReturnType<typeof createDatabase>;

// ---- Webhook ----

/** Meta's subscribe check: echo the challenge when the token matches. */
export function verify(query: unknown) {
  const token = process.env.META_WEBHOOK_VERIFY_TOKEN;
  const q = z
    .object({
      'hub.mode': z.literal('subscribe'),
      'hub.verify_token': z.string().max(200),
      'hub.challenge': z.string().regex(/^[A-Za-z0-9_-]{1,200}$/),
    })
    .safeParse(query);
  if (
    !token ||
    token.length < 16 ||
    !q.success ||
    !same(q.data['hub.verify_token'], token)
  )
    throw new AccountProblem(403, 'FORBIDDEN');
  return q.data['hub.challenge'];
}

function same(a: string, b: string) {
  const x = Buffer.from(a),
    y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

export function signed(raw: Buffer, header: unknown, secret: string) {
  if (typeof header !== 'string' || !header.startsWith('sha256=')) return false;
  const expected =
    'sha256=' + createHmac('sha256', secret).update(raw).digest('hex');
  return same(header, expected);
}

const digits = z.string().regex(/^[0-9]{6,20}$/);
const message = z.object({
  from: digits,
  id: z.string().min(1).max(200),
  timestamp: z.string().regex(/^[0-9]{1,12}$/),
  type: z.string().max(30),
  text: z.object({ body: z.string() }).optional(),
  button: z.object({ text: z.string() }).optional(),
  interactive: z
    .object({
      button_reply: z.object({ title: z.string() }).optional(),
      list_reply: z.object({ title: z.string() }).optional(),
    })
    .optional(),
  image: z.object({ caption: z.string().optional() }).optional(),
  document: z
    .object({
      caption: z.string().optional(),
      filename: z.string().optional(),
    })
    .optional(),
  video: z.object({ caption: z.string().optional() }).optional(),
  location: z
    .object({ name: z.string().optional(), address: z.string().optional() })
    .optional(),
});
const status = z.object({
  id: z.string().min(1).max(200),
  status: z.enum(['sent', 'delivered', 'read', 'failed']),
});
const change = z.object({
  field: z.string(),
  value: z
    .object({
      metadata: z.object({ phone_number_id: digits }).optional(),
      contacts: z
        .array(
          z.object({
            wa_id: digits,
            profile: z.object({ name: z.string() }).optional(),
          }),
        )
        .optional(),
      messages: z.array(z.unknown()).optional(),
      statuses: z.array(z.unknown()).optional(),
    })
    .passthrough(),
});
const event = z.object({
  object: z.string(),
  entry: z.array(z.object({ changes: z.array(change).max(100) })).max(100),
});

const KINDS = new Set([
  'text',
  'image',
  'document',
  'audio',
  'video',
  'sticker',
  'location',
]);
export function read(m: z.infer<typeof message>) {
  const kind =
    m.type === 'button' || m.type === 'interactive'
      ? 'button'
      : KINDS.has(m.type)
        ? m.type
        : 'other';
  const body =
    m.text?.body ??
    m.button?.text ??
    m.interactive?.button_reply?.title ??
    m.interactive?.list_reply?.title ??
    m.image?.caption ??
    m.document?.caption ??
    m.document?.filename ??
    m.video?.caption ??
    ([m.location?.name, m.location?.address].filter(Boolean).join(', ') ||
      null);
  return { kind, body: body ? body.slice(0, 4096) : null };
}

export async function receive(db: Db, req: RawBodyRequest<FastifyRequest>) {
  const secret = process.env.META_APP_SECRET;
  if (!secret) throw new AccountProblem(503, 'WHATSAPP_SIGNUP_OFF');
  if (
    !req.rawBody ||
    !signed(req.rawBody, req.headers['x-hub-signature-256'], secret)
  )
    throw new AccountProblem(401, 'BAD_SIGNATURE');
  const parsed = event.safeParse(req.body);
  // Meta resends anything not answered with 200; a shape this code does not
  // know is acknowledged and dropped.
  if (!parsed.success || parsed.data.object !== 'whatsapp_business_account')
    return { ok: true };
  for (const entry of parsed.data.entry)
    for (const ch of entry.changes) {
      const phone = ch.value.metadata?.phone_number_id;
      if (ch.field !== 'messages' || !phone) continue;
      // The signed callback has no signed-in shop. Do the routing lookup
      // within the platform's user scope with no tenant data visible.
      const org = await db.withUser({ userId: platformId() }, (tx) =>
        routeOwner(tx, phone),
      );
      if (!org) continue;
      await db.withTenant({ orgId: org, userId: org }, async (tx) => {
        // A shop may have disconnected while we were acquiring its scope.
        await lockWhatsAppShop({ tx, org });
        if ((await routeOwner(tx, phone)) === org) await record(tx, ch.value);
      });
    }
  return { ok: true };
}

type Tx = Ctx['tx'];
async function record(tx: Tx, v: z.infer<typeof change>['value']) {
  const names = new Map(
    (v.contacts ?? []).map((k) => [k.wa_id, k.profile?.name?.slice(0, 80)]),
  );
  for (const raw of v.messages ?? []) {
    const m = message.safeParse(raw);
    if (!m.success) continue;
    const { kind, body } = read(m.data);
    const at = new Date(Number(m.data.timestamp) * 1000).toISOString();
    const name = names.get(m.data.from) ?? null;
    const [chat] = await rows<{ id: string }>(
      tx,
      sql`insert into erp_chat(id,org_id,wa_id,name,last_at,last_inbound_at)
        values(${v7()},nullif(current_setting('app.org_id',true),'')::uuid,${m.data.from},${name},${at},${at})
        on conflict(org_id,wa_id) do update set name=coalesce(excluded.name,erp_chat.name)
        returning id`,
    );
    if (!chat) continue;
    const added = await tx.execute(
      sql`insert into erp_chat_message(id,org_id,chat_id,direction,kind,body,provider_id,status,sent_at)
        values(${v7()},nullif(current_setting('app.org_id',true),'')::uuid,${chat.id},'in',${kind},${body},${m.data.id},'received',${at})
        on conflict(org_id,provider_id) do nothing`,
    );
    if (!added.rowCount) continue;
    // Office-side opt-out. Never infer opt-in, never match a foreign number
    // by suffix. The tenant transaction and provider ID also cover retries.
    if (
      (kind === 'text' || kind === 'button') &&
      body &&
      stopsOffers(body) &&
      /^91[6-9]\d{9}$/.test(m.data.from)
    ) {
      await tx.execute(sql`insert into erp_shopper_consent(id,org_id,phone,purpose,granted,source)
        values(${v7()},nullif(current_setting('app.org_id',true),'')::uuid,${m.data.from.slice(2)},'marketing',false,'office')`);
    }
    await tx.execute(
      sql`update erp_chat set unread=unread+1,last_at=greatest(last_at,${at}::timestamptz),
        last_inbound_at=greatest(coalesce(last_inbound_at,${at}::timestamptz),${at}::timestamptz)
        where id=${chat.id}`,
    );
  }
  for (const raw of v.statuses ?? []) {
    const s = status.safeParse(raw);
    if (!s.success) continue;
    // Statuses can arrive out of order; never step back from read.
    await tx.execute(
      s.data.status === 'failed'
        ? sql`update erp_chat_message set status='failed' where provider_id=${s.data.id} and direction='out' and status<>'read'`
        : sql`update erp_chat_message set status=${s.data.status} where provider_id=${s.data.id} and direction='out'
            and coalesce(array_position(array['sent','delivered','read'],status),0)
              < array_position(array['sent','delivered','read'],${s.data.status}::text)`,
    );
  }
}

// ---- Commands ----

export type Chat = {
  id: string;
  waId: string;
  name: string | null;
  lastAt: string;
  unread: number;
  /** When the shop may still answer in its own words. */
  openUntil: string | null;
  preview: string | null;
};

export async function chats(c: Ctx) {
  return {
    chats: await rows<Chat>(
      c.tx,
      sql`select k.id,k.wa_id "waId",k.name,k.last_at::text "lastAt",k.unread,
          case when k.last_inbound_at>now()-interval '24 hours'
            then (k.last_inbound_at+interval '24 hours')::text end "openUntil",
          (select left(coalesce(m.body,m.kind),80) from erp_chat_message m
            where m.chat_id=k.id order by m.sent_at desc limit 1) preview
        from erp_chat k order by k.last_at desc limit 100`,
    ),
  };
}

export async function chatMessages(c: Ctx, x: Cmd<'chatMessages'>) {
  const messages = await rows<{
    id: string;
    direction: 'in' | 'out';
    kind: string;
    body: string | null;
    status: string;
    sentAt: string;
  }>(
    c.tx,
    sql`select * from (select id,direction,kind,body,status,sent_at::text "sentAt"
        from erp_chat_message where chat_id=${x.chat} order by sent_at desc limit 200) t
      order by "sentAt"`,
  );
  return { messages };
}

export async function chatSeen(c: Ctx, x: Cmd<'chatSeen'>) {
  const done = await rows<{ id: string }>(
    c.tx,
    sql`update erp_chat set unread=0 where id=${x.chat} returning id`,
  );
  if (!done[0]) return fail('CHAT_NOT_FOUND', 404);
  return { id: x.chat };
}

export async function chatReply(c: Ctx, x: Cmd<'chatReply'>) {
  const [chat] = await rows<{ waId: string; open: boolean }>(
    c.tx,
    sql`select wa_id "waId",coalesce(last_inbound_at>now()-interval '24 hours',false) open
      from erp_chat where id=${x.chat}`,
  );
  if (!chat) return fail('CHAT_NOT_FOUND', 404);
  if (!chat.open) return fail('WINDOW_CLOSED', 409);
  const keys = await credentialsFor(c, 'whatsapp');
  if (!keys) return fail('WHATSAPP_NOT_CONNECTED', 409);
  let wamid: unknown = null,
    code: unknown = null,
    http = 0;
  try {
    // https://developers.facebook.com/docs/whatsapp/cloud-api/messages/text-messages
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
          to: chat.waId,
          type: 'text',
          text: { body: x.text },
        }),
      },
    );
    http = r.status;
    const b = (await r.json().catch(() => null)) as {
      messages?: { id?: unknown }[];
      error?: { code?: unknown };
    } | null;
    wamid = b?.messages?.[0]?.id;
    code = b?.error?.code;
  } catch {
    /* Never pass upstream errors or the token on. */
  }
  if (typeof wamid !== 'string' || wamid.length > 200)
    return fail(
      http === 0
        ? 'UNREACHABLE'
        : http === 401 || code === 190
          ? 'KEYS_REFUSED'
          : code === 131047
            ? 'WINDOW_CLOSED'
            : code === 131042
              ? 'PAYMENT_METHOD_NEEDED'
              : 'NOT_SENT',
      502,
    );
  const id = v7();
  await c.tx.execute(
    sql`insert into erp_chat_message(id,org_id,chat_id,direction,kind,body,provider_id,status,sent_at,created_by)
      values(${id},${c.org},${x.chat},'out','text',${x.text},${wamid},'sent',now(),${c.user})`,
  );
  await c.tx.execute(
    sql`update erp_chat set last_at=now(),unread=0 where id=${x.chat}`,
  );
  // Counted for Newvora's own WhatsApp bill to Meta. Replies inside the
  // 24-hour window are free service messages, but the count shows the load.
  await c.tx.execute(
    sql`insert into usage_event(id,org_id,created_by,metric,units,provider)values(${v7()},${c.org},${c.user},'whatsapp_reply',1,'meta')`,
  );
  return { id, status: 'sent' };
}
