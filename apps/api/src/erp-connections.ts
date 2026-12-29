import { type ErpCommand } from '@mba/contracts';
import { sql } from 'drizzle-orm';
import { v7 } from 'uuid';

import { fail } from './billing-book';
import { type Ctx, rows } from './erp-stock';
import { lockWhatsAppShop, routeClear, routeSet } from './erp-whatsapp-routing';
import { seal, unseal } from './website-core';

// Connections: a shop links outside services to the ERP with its own keys,
// the way Ginesys asks each retailer for their own portal credentials. The
// keys are sealed at rest and never returned; the screen sees a masked hint
// and whether the last test worked. Saving tests straight away, so the
// owner knows at once whether the key is right.

type Cmd<A extends ErpCommand['action']> = Extract<ErpCommand, { action: A }>;
type Provider = Cmd<'connectionTest'>['provider'];
type Credentials = Cmd<'connectionSave'>['credentials'];

export const PROVIDERS: Provider[] = ['razorpay', 'shiprocket', 'whatsapp'];

const context = (c: Ctx, p: Provider) => c.org + ':erp-connection:' + p;
const tail = (s: string, n = 4) => '…' + s.slice(-n);

function hintFor(x: Credentials) {
  switch (x.provider) {
    case 'razorpay':
      return x.keyId.slice(0, 9) + tail(x.keyId);
    case 'shiprocket':
      return x.email;
    case 'whatsapp':
      return 'Phone number ID ' + tail(x.phoneNumberId);
  }
}

type Check = { ok: true; hint?: string } | { ok: false; problem: string };

async function call(url: string, init: RequestInit) {
  try {
    return await fetch(url, {
      ...init,
      redirect: 'error',
      signal: AbortSignal.timeout(8000),
    });
  } catch {
    /* Never pass upstream errors or credentials on. */
    return null;
  }
}
const refused = (status: number) =>
  status === 400 || status === 401 || status === 403;

// Each test is the provider's cheapest authenticated read.
export async function check(x: Credentials): Promise<Check> {
  switch (x.provider) {
    case 'razorpay': {
      // https://razorpay.com/docs/api/payments/fetch-all-payments/
      const r = await call('https://api.razorpay.com/v1/payments?count=1', {
        headers: {
          authorization:
            'Basic ' +
            Buffer.from(x.keyId + ':' + x.keySecret).toString('base64'),
        },
      });
      if (r?.ok) return { ok: true };
      return {
        ok: false,
        problem: r && refused(r.status) ? 'KEYS_REFUSED' : 'UNREACHABLE',
      };
    }
    case 'shiprocket': {
      // https://apidocs.shiprocket.in/ : Authentication > Login
      const r = await call(
        'https://apiv2.shiprocket.in/v1/external/auth/login',
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ email: x.email, password: x.password }),
        },
      );
      if (r?.ok) {
        const body = (await r.json().catch(() => null)) as {
          token?: unknown;
        } | null;
        if (typeof body?.token === 'string') return { ok: true };
      }
      return {
        ok: false,
        problem:
          r && (refused(r.status) || r.ok) ? 'KEYS_REFUSED' : 'UNREACHABLE',
      };
    }
    case 'whatsapp': {
      // https://developers.facebook.com/docs/whatsapp/cloud-api/reference/phone-numbers
      const r = await call(
        'https://graph.facebook.com/' +
          x.phoneNumberId +
          '?fields=display_phone_number,verified_name',
        { headers: { authorization: 'Bearer ' + x.accessToken } },
      );
      if (r?.ok) {
        const body = (await r.json().catch(() => null)) as {
          display_phone_number?: unknown;
          verified_name?: unknown;
        } | null;
        const phone =
          typeof body?.display_phone_number === 'string'
            ? body.display_phone_number.slice(0, 30)
            : '';
        const name =
          typeof body?.verified_name === 'string'
            ? body.verified_name.slice(0, 40)
            : '';
        if (phone)
          return { ok: true, hint: name ? phone + ' · ' + name : phone };
      }
      return {
        ok: false,
        problem:
          r && (refused(r.status) || r.ok) ? 'KEYS_REFUSED' : 'UNREACHABLE',
      };
    }
  }
}

export type Connection = {
  provider: Provider;
  hint: string;
  status: 'saved' | 'ok' | 'failed';
  problem: string | null;
  checkedAt: string | null;
};

export async function connections(c: Ctx) {
  return {
    connections: await rows<Connection>(
      c.tx,
      sql`select provider,hint,status,problem,checked_at::text "checkedAt"
        from erp_connection order by provider`,
    ),
  };
}

async function record(c: Ctx, provider: Provider, result: Check) {
  const [row] = await rows<{ id: string }>(
    c.tx,
    sql`update erp_connection set status=${result.ok ? 'ok' : 'failed'},
      problem=${result.ok ? null : result.problem},
      ${result.ok && result.hint ? sql`hint=${result.hint},` : sql``}
      checked_at=now(),updated_at=now(),updated_by=${c.user},version=version+1
      where provider=${provider} returning id`,
  );
  if (!row) return fail('CONNECTION_NOT_FOUND', 404);
  return {
    id: row.id,
    provider,
    status: result.ok ? 'ok' : 'failed',
    problem: result.ok ? null : result.problem,
  };
}

export async function connectionSave(c: Ctx, x: Cmd<'connectionSave'>) {
  const p = x.credentials.provider;
  const sealed = seal(JSON.stringify(x.credentials), context(c, p));
  // An unsuccessful replacement must leave a working connection intact.
  let verified: Check | undefined;
  if (x.credentials.provider === 'whatsapp') {
    verified = await check(x.credentials);
    if (!verified.ok)
      return fail(
        verified.problem,
        verified.problem === 'UNREACHABLE' ? 502 : 422,
      );
    await routeSet(c, x.credentials.phoneNumberId);
  }
  await c.tx.execute(
    sql`insert into erp_connection(id,org_id,provider,encrypted_credentials,hint,created_by,updated_by)
      values(${v7()},${c.org},${p},${sealed},${hintFor(x.credentials)},${c.user},${c.user})
      on conflict(org_id,provider) do update set
        encrypted_credentials=excluded.encrypted_credentials,hint=excluded.hint,
        status='saved',problem=null,checked_at=null,
        updated_at=now(),updated_by=excluded.updated_by,version=erp_connection.version+1`,
  );
  return record(c, p, verified ?? (await check(x.credentials)));
}

/** The shop's saved keys for one provider, unsealed for one call. */
export async function credentialsFor<P extends Provider>(
  c: Ctx,
  provider: P,
): Promise<Extract<Credentials, { provider: P }> | null> {
  const row = (
    await rows<{ sealed: Buffer }>(
      c.tx,
      sql`select encrypted_credentials sealed from erp_connection where provider=${provider}`,
    )
  )[0];
  if (!row) return null;
  return JSON.parse(unseal(row.sealed, context(c, provider))) as Extract<
    Credentials,
    { provider: P }
  >;
}

export async function connectionTest(c: Ctx, x: Cmd<'connectionTest'>) {
  if (x.provider === 'whatsapp') await lockWhatsAppShop(c);
  const credentials = await credentialsFor(c, x.provider);
  if (!credentials) return fail('CONNECTION_NOT_FOUND', 404);
  const result = await check(credentials);
  // Include older connections that predate the inbox.
  if (credentials.provider === 'whatsapp' && result.ok)
    await routeSet(c, credentials.phoneNumberId);
  return record(c, x.provider, result);
}

export async function connectionRemove(c: Ctx, x: Cmd<'connectionRemove'>) {
  if (x.provider === 'whatsapp') await routeClear(c);
  const gone = await rows<{ id: string }>(
    c.tx,
    sql`delete from erp_connection where provider=${x.provider} returning id`,
  );
  const [row] = gone;
  if (!row) return fail('CONNECTION_NOT_FOUND', 404);
  return { id: row.id };
}
