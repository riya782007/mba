import { resolve4, resolveCname, resolveTxt } from 'node:dns/promises';
import { request } from 'node:https';

import { hostName } from '@mba/contracts';
import { sql } from 'drizzle-orm';
import { v7 } from 'uuid';
import { z } from 'zod';

import { fail } from './billing-book';
import { first, type Tx } from './website-catalogue';
import { sign } from './website-core';

const domain = z.object({
  verified: z.boolean(),
  name: z.string(),
  verification: z
    .array(
      z.object({
        type: z.string().min(1).max(16),
        domain: z.string(),
        value: z.string(),
      }),
    )
    .optional(),
});
const config = z.object({
  misconfigured: z.boolean(),
  recommendedIPv4: z
    .array(z.object({ rank: z.int(), value: z.array(z.ipv4()) }))
    .default([]),
  recommendedCNAME: z
    .array(z.object({ rank: z.int(), value: z.string() }))
    .default([]),
});
// https://vercel.com/docs/rest-api/projects/add-a-domain-to-a-project
// https://vercel.com/docs/rest-api/projects/verify-project-domain
// https://vercel.com/docs/rest-api/projects/remove-a-domain-from-a-project
// https://vercel.com/docs/rest-api/domains/get-a-domains-configuration
export async function domainApi(
  op: 'add' | 'verify' | 'remove' | 'config' | 'get',
  host: string,
) {
  const team = process.env.STOREFRONT_VERCEL_TEAM,
    project = process.env.STOREFRONT_VERCEL_PROJECT,
    token = process.env.STOREFRONT_VERCEL_TOKEN;
  if (!team || !project || !token) return fail('DOMAIN_UNAVAILABLE', 503);
  const base = '/v9/projects/' + encodeURIComponent(project) + '/domains';
  const path =
    op === 'config'
      ? '/v6/domains/' + host + '/config'
      : op === 'add'
        ? '/v10/projects/' + encodeURIComponent(project) + '/domains'
        : base + '/' + host + (op === 'verify' ? '/verify' : '');
  const params = new URLSearchParams({ teamId: team });
  if (op === 'config') params.set('projectIdOrName', project);
  const res = await fetch(
    'https://api.vercel.com' + path + '?' + params.toString(),
    {
      method:
        op === 'remove'
          ? 'DELETE'
          : op === 'get' || op === 'config'
            ? 'GET'
            : 'POST',
      headers: {
        authorization: 'Bearer ' + token,
        'content-type': 'application/json',
      },
      body: op === 'add' ? JSON.stringify({ name: host }) : undefined,
      signal: AbortSignal.timeout(3500),
      redirect: 'error',
    },
  ).catch(() => null);
  if (op === 'remove' && (res?.ok || res?.status === 404)) return {};
  if (!res?.ok)
    return fail(
      res?.status === 409 ? 'DOMAIN_TAKEN' : 'DOMAIN_UNAVAILABLE',
      res?.status === 409 ? 409 : 503,
    );
  return (await res.json()) as unknown;
}
export function domainStatus(
  d: { verified: boolean },
  cfg: { misconfigured: boolean },
  bound: boolean,
  ssl: boolean,
  ready: boolean,
) {
  if (!bound || !d.verified || cfg.misconfigured) return 'waiting';
  if (!ssl) return 'verified';
  return ready ? 'live' : 'ssl';
}
function probe(host: string, ip: string) {
  // Connect only to the Vercel-recommended edge, never to a user-supplied target.
  return new Promise<{ ssl: boolean; ready: boolean }>((resolve) => {
    const req = request(
      {
        hostname: ip,
        servername: host,
        headers: { Host: host },
        method: 'HEAD',
        path: '/site-health',
        signal: AbortSignal.timeout(3500),
      },
      (res) => {
        res.resume();
        resolve({
          ssl: true,
          ready:
            res.statusCode === 200 &&
            res.headers['x-nej-storefront'] === 'ready',
        });
      },
    );
    req.on('error', () => resolve({ ssl: false, ready: false }));
    req.end();
  });
}
export type Host = {
  id: string;
  hostname: string;
  state: string;
  expired: boolean;
  expected: unknown;
  observed: unknown;
};
export async function ticket(tx: Tx, platform: string, h: Host) {
  await tx.execute(
    sql`insert into website_ticket(id,org_id,host_id,diagnostics) values(${v7()},${platform},${h.id},${JSON.stringify({ expected: h.expected, observed: h.observed })}::jsonb) on conflict do nothing`,
  );
}
export async function checkDomain(
  tx: Tx,
  platform: string,
  h: Host,
  adding = false,
) {
  const host = h.hostname;
  const d = domain.safeParse(await domainApi(adding ? 'add' : 'get', host));
  if (!d.success || d.data.name !== host)
    return fail('DOMAIN_UNAVAILABLE', 503);
  const verifiedParsed =
    d.data.verified || adding
      ? { success: true as const, data: d.data }
      : domain.safeParse(await domainApi('verify', host));
  if (!verifiedParsed.success) return fail('DOMAIN_UNAVAILABLE', 503);
  const verified = verifiedParsed.data;
  const cfgParsed = config.safeParse(await domainApi('config', host));
  if (!cfgParsed.success) return fail('DOMAIN_UNAVAILABLE', 503);
  const cfg = cfgParsed.data;
  const ips =
    cfg.recommendedIPv4.sort((a, b) => a.rank - b.rank)[0]?.value ?? [];
  const cname = cfg.recommendedCNAME.sort((a, b) => a.rank - b.rank)[0]?.value;
  const challenge = sign('ownership:' + h.id + host);
  const expected = [
    { type: 'TXT', domain: '_nej.' + host, value: challenge },
    ...(verified.verification ?? []),
    ...(cname && host.split('.').length > 2
      ? [{ type: 'CNAME', domain: host, value: cname }]
      : ips.map((value) => ({ type: 'A', domain: host, value }))),
  ];
  const [txt, a, aliases, cnameIps] = await Promise.all([
    resolveTxt('_nej.' + host).catch(() => []),
    resolve4(host).catch(() => []),
    resolveCname(host).catch(() => []),
    !ips.length && cname
      ? resolve4(cname.replace(/\.$/, '')).catch(() => [])
      : Promise.resolve([]),
  ]);
  const bound = txt.some((row) => row.join('') === challenge);
  const observed = { bound, a, aliases };
  const edge = ips[0] ?? cnameIps[0];
  const health =
    bound && verified.verified && !cfg.misconfigured && edge
      ? await probe(host, edge)
      : { ssl: false, ready: false };
  const state = domainStatus(verified, cfg, bound, health.ssl, health.ready);
  await tx.execute(
    sql`update website_host set state=${state},expected=${JSON.stringify(expected)}::jsonb,observed=${JSON.stringify(observed)}::jsonb,updated_at=now(),check_at=case when ${state === 'live' || h.expired} then null else least(deadline,now()+interval '10 minutes') end where id=${h.id}`,
  );
  if (state === 'live') {
    await tx.execute(
      sql`update website_ticket set closed_at=now() where host_id=${h.id} and closed_at is null`,
    );
  } else if (h.expired && !adding) {
    await ticket(tx, platform, { ...h, expected, observed });
  }
  return { state };
}
export async function manageDomain(
  tx: Tx,
  platform: string,
  org: string,
  x: { action: string; id?: string; host?: string; channel?: string },
) {
  if (x.action === 'domain' && x.host && x.channel) {
    const base = hostName.safeParse(process.env.STOREFRONT_BASE_DOMAIN);
    if (
      !base.success ||
      x.host === base.data ||
      x.host.endsWith('.' + base.data) ||
      x.host.endsWith('.vercel.app')
    )
      return fail('INVALID_DOMAIN');
    let id = v7();
    const claim = await tx.execute(
      sql`insert into website_host(id,org_id,shop_id,hostname,channel,state,deadline) values(${id},${platform},${org},${x.host},${x.channel},'waiting',now()+interval '48 hours') on conflict do nothing`,
    );
    if (!claim.rowCount) {
      // A shop may add back a domain it removed earlier.
      const back = await first<{ id: string }>(
        tx,
        sql`update website_host set state='waiting',channel=${x.channel},deadline=now()+interval '48 hours',check_at=null,updated_at=now() where hostname=${x.host} and shop_id=${org} and not managed and state='removed' returning id`,
      );
      if (!back) return fail('DOMAIN_TAKEN', 409);
      id = back.id;
    }
    return checkDomain(
      tx,
      platform,
      {
        id,
        hostname: x.host,
        state: 'waiting',
        expired: false,
        expected: [],
        observed: {},
      },
      true,
    );
  }
  const h = await first<Host>(
    tx,
    sql`select *,deadline<=now() expired from website_host where id=${x.id} and shop_id=${org} and not managed and state<>'removed' for update`,
  );
  if (!h) return fail('NOT_FOUND', 404);
  if (x.action === 'help') {
    await ticket(tx, platform, h);
    return { ok: true };
  }
  if (x.action === 'remove') {
    await retireHost(tx, h.id, h.hostname);
    return { ok: true };
  }
  return checkDomain(tx, platform, h);
}
// A shop's own newvora.in address. A wildcard DNS record already points every
// such address at the storefront project, so adding it there is all it takes:
// Vercel then issues the certificate itself. Retries come from the domain job.
export async function registerManaged(tx: Tx, id: string, host: string) {
  const call = async (op: 'add' | 'get' | 'verify') => {
    try {
      const d = domain.safeParse(await domainApi(op, host));
      return d.success && d.data.name === host ? d.data : null;
    } catch {
      return null;
    }
  };
  // Added already (by an earlier try) reads as taken, so look it up then.
  const added = (await call('add')) ?? (await call('get'));
  // Vercel asks for proof only if newvora.in itself is not yet proven to it.
  const ok =
    !!added && (added.verified || (await call('verify'))?.verified === true);
  await tx.execute(
    ok
      ? sql`update website_host set check_at=null,updated_at=now() where id=${id}`
      : sql`update website_host set check_at=now()+interval '10 minutes',updated_at=now() where id=${id}`,
  );
  return ok;
}
export async function retireHost(tx: Tx, id: string, host: string) {
  await domainApi('remove', host).catch(() => undefined);
  await tx.execute(
    sql`update website_host set state='removed',check_at=null,updated_at=now() where id=${id}`,
  );
}
