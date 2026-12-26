import {
  hostName,
  type StorefrontCommand,
  storefrontCommand,
  type WebsiteCommand,
  websiteCommand,
} from '@mba/contracts';
import type { createDatabase } from '@mba/db';
import {
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
  Param,
  Post,
  type RawBodyRequest,
  Req,
  UseGuards,
} from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { FastifyRequest } from 'fastify';
import { v7 } from 'uuid';
import { z } from 'zod';

import {
  ACCOUNT,
  type AccountDependencies,
  AccountGuard,
  type AccountRequest,
} from './account-routes';
import { fail } from './billing-book';
import { databaseToken } from './console';
import { ZodValidationPipe } from './errors';
import { assertFeature } from './plans';
import { type Context, inShop, platformId, staff } from './shop';
import { administer } from './website-admin';
import {
  branding,
  browse,
  first,
  isPreviewMode,
  live,
  lock,
  logoUrl,
  rows,
  settings,
} from './website-catalogue';
import { equal, hash, seal, sign, tradeRequest, unseal } from './website-core';
import {
  checkDomain,
  type Host,
  registerManaged,
  ticket,
} from './website-domains';
import { retailQuote } from './website-orders';
import {
  loadLinksHub,
  loadPublicPage,
  recordAttribution,
} from './website-pages';
import { prepareCheckout, track, webhook } from './website-razorpay';
import { loadSharedCatalog, parseShareConfig } from './website-share';

type Database = ReturnType<typeof createDatabase>;
const idPipe = new ZodValidationPipe(z.uuid());
async function resolve(c: Context, host: string) {
  const site = await first<{
    org: string;
    channel: 'both' | 'trade' | 'retail';
  }>(
    c.tx,
    sql`select shop_id org,channel from website_host where hostname=${host} and state='live'`,
  );
  if (!site) return fail('NOT_FOUND', 404);
  return site;
}
const dealerEntry = z.strictObject({
  host: hostName,
  application: storefrontCommand.options[2].optional(),
});
const ticketAction = z
  .strictObject({ action: z.literal('close'), id: z.uuid() })
  .optional();
@Controller('me')
@UseGuards(AccountGuard)
export class Website {
  constructor(
    @Inject(databaseToken) private readonly db: Database,
    @Inject(ACCOUNT) private readonly auth: AccountDependencies,
  ) {}
  private async run<T>(req: AccountRequest, fn: (c: Context) => Promise<T>) {
    const user = (await this.auth.accounts.get(req.principal.identity.sub)).id,
      platform = platformId();
    return this.db.withTenant({ orgId: platform, userId: user }, (tx) =>
      fn({ tx, user, platform, request: req.id }),
    );
  }
  @Post('website/:org')
  @HttpCode(200)
  async command(
    @Req() req: AccountRequest,
    @Param('org', idPipe) org: string,
    @Body(new ZodValidationPipe(websiteCommand)) x: WebsiteCommand,
  ) {
    const key = z.uuid().safeParse(req.headers['idempotency-key']);
    if (!key.success) return fail('IDEMPOTENCY_KEY_REQUIRED', 400);
    const result = await this.run(req, (c) => administer(c, org, x, key.data));
    if (x.action === 'share' && 'id' in result && typeof result.id === 'string')
      return { ...result, token: sign('share:' + org + result.id) };
    return result;
  }
  @Post('website-tickets')
  @HttpCode(200)
  tickets(
    @Req() req: AccountRequest,
    @Body(new ZodValidationPipe(ticketAction))
    body?: z.infer<typeof ticketAction>,
  ) {
    return this.run(req, async (c) => {
      await staff(c);
      if (body?.action === 'close') {
        const closed = await c.tx.execute(
          sql`update website_ticket set closed_at=now(),updated_at=now(),updated_by=${c.user} where id=${body.id} and closed_at is null`,
        );
        if (!closed.rowCount) return fail('NOT_FOUND', 404);
        return { ok: true };
      }
      return rows(
        c.tx,
        sql`select t.id,h.hostname,h.shop_id,t.diagnostics,t.created_at from website_ticket t join website_host h on h.id=t.host_id where closed_at is null order by t.created_at`,
      );
    });
  }
  @Post('dealer')
  @HttpCode(200)
  dealer(
    @Req() req: AccountRequest,
    @Body(new ZodValidationPipe(dealerEntry)) x: z.infer<typeof dealerEntry>,
  ) {
    return this.run(req, async (c) => {
      const { org, channel } = await resolve(c, x.host);
      if (channel === 'retail') return fail('NOT_FOUND', 404);
      const { tx, user } = c;
      return inShop(c, org, async () => {
        await assertFeature(tx, 'website_trade');
        const s = await settings(tx);
        if (!s?.trade) return fail('NOT_FOUND', 404);
        if (x.application)
          await tx.execute(
            sql`insert into website_dealer(id,org_id,user_id,application,state,created_by)values(${v7()},${org},${user},${JSON.stringify(x.application.application)}::jsonb,'pending',${user}) on conflict(org_id,user_id) do nothing`,
          );
        const row = await first<{ id: string; state: string; version: number }>(
          tx,
          sql`select id,state,version from website_dealer where user_id=${user}`,
        );
        return {
          name: s.name,
          state: row?.state ?? 'new',
          pass:
            row?.state === 'approved'
              ? seal(
                  JSON.stringify({
                    id: row.id,
                    version: row.version,
                    expiry: Date.now() + 1800000,
                  }),
                  org + x.host,
                ).toString('base64url')
              : undefined,
        };
      });
    });
  }
}
function dealerPass(value: unknown, context: string) {
  try {
    const token = z.string().max(1024).parse(value);
    const data = z
      .object({ id: z.uuid(), version: z.int(), expiry: z.int() })
      .parse(JSON.parse(unseal(Buffer.from(token, 'base64url'), context)));
    if (data.expiry > Date.now()) return data;
  } catch {
    /* Unauthorized, expired and malformed passes are indistinguishable. */
  }
  return fail('DEALER_REQUIRED', 403);
}
@Controller()
export class Storefront {
  constructor(@Inject(databaseToken) private readonly db: Database) {}
  @Post('webhooks/website/:org/:key')
  @HttpCode(200)
  receive(
    @Req() req: RawBodyRequest<FastifyRequest>,
    @Param('org', idPipe) org: string,
    @Param('key', idPipe) key: string,
  ) {
    return webhook(
      this.db,
      org,
      key,
      req.rawBody,
      req.headers['x-razorpay-signature'],
    );
  }
  @Post('jobs/website-domains')
  @HttpCode(200)
  async poll(@Req() req: FastifyRequest) {
    const secret = process.env.WEBSITE_JOB_SECRET;
    if (
      !secret ||
      secret.length < 32 ||
      !equal(req.headers.authorization ?? '', 'Bearer ' + secret)
    )
      return fail('FORBIDDEN', 403);
    return { processed: await this.checkOne() };
  }
  // Vercel Cron calls this with the project's CRON_SECRET.
  // https://vercel.com/docs/cron-jobs/manage-cron-jobs#securing-cron-jobs
  @Get('jobs/website-domains')
  @HttpCode(200)
  async cron(@Req() req: FastifyRequest) {
    const secret = process.env.CRON_SECRET;
    if (
      !secret ||
      secret.length < 16 ||
      !equal(req.headers.authorization ?? '', 'Bearer ' + secret)
    )
      return fail('FORBIDDEN', 403);
    const until = Date.now() + 20000;
    let done = 0;
    while (done < 40 && Date.now() < until && (await this.checkOne())) done++;
    return { processed: done };
  }
  private checkOne() {
    const platform = platformId();
    return this.db.withTenant(
      { orgId: platform, userId: platform },
      async (tx) => {
        const h = await first<Host & { managed: boolean }>(
          tx,
          sql`select *,deadline<=now() expired from website_host where check_at<=now() and state<>'removed' and (managed or state<>'live') order by check_at limit 1 for update skip locked`,
        );
        if (!h) return false;
        if (h.managed) {
          await registerManaged(tx, h.id, h.hostname);
        } else if (h.expired) {
          await ticket(tx, platform, h);
          await tx.execute(
            sql`update website_host set check_at=null where id=${h.id}`,
          );
        } else {
          try {
            await checkDomain(tx, platform, h);
          } catch {
            await tx.execute(
              sql`update website_host set check_at=least(deadline,now()+interval '10 minutes') where id=${h.id}`,
            );
          }
        }
        return true;
      },
    );
  }
  @Post('storefront')
  @HttpCode(200)
  async submit(
    @Req() req: FastifyRequest,
    @Body(new ZodValidationPipe(storefrontCommand)) x: StorefrontCommand,
  ) {
    const token = req.headers['x-site-service'],
      secret = process.env.STOREFRONT_SERVICE_SECRET;
    if (
      !secret ||
      secret.length < 32 ||
      typeof token !== 'string' ||
      !equal(secret, token)
    )
      return fail('FORBIDDEN', 403);
    const host = hostName.safeParse(req.headers['x-site-host']);
    if (!host.success) return fail('NOT_FOUND', 404);
    const platform = platformId();
    const result = await this.db.withTenant(
      { orgId: platform, userId: platform },
      async (tx) => {
        const c = { tx, user: platform, platform, request: req.id };
        const { org, channel } = await resolve(c, host.data);
        return inShop(c, org, async () => {
          if (x.action === 'track' || x.action === 'confirm')
            return track(tx, org, x);
          if (['checkout', 'price', 'quote'].includes(x.action))
            await lock(tx, org);
          const s = await settings(tx);
          if (!s) return fail('NOT_FOUND', 404);
          if (x.action === 'resolve') {
            const active = await rows<{ feature: string }>(
              tx,
              sql`select feature from shop_entitlement where starts_at<=now() and ends_at>now() and revoked_at is null`,
            );
            const retail =
              channel !== 'trade' &&
              s.retail &&
              active.some((f) => f.feature === 'website_retail');
            const trade =
              channel !== 'retail' &&
              s.trade &&
              active.some((f) => f.feature === 'website_trade');
            if (!retail && !trade) return fail('NOT_FOUND', 404);
            const logo = s.logo ? await logoUrl(tx, org, s.logo) : undefined;
            const preview = await isPreviewMode(tx);
            return {
              ...branding(s),
              ...(logo ? { logo } : {}),
              retail,
              trade,
              preview,
            };
          }
          if (x.action === 'sharedCatalog') {
            return loadSharedCatalog(tx, org, host.data, channel, s, x.share);
          }
          const trade =
            x.action === 'catalogue'
              ? x.channel === 'trade'
              : x.action === 'quote' || x.action === 'sheet';
          if (
            trade
              ? channel === 'retail' || !s.trade
              : channel === 'trade' || !s.retail
          )
            return fail('NOT_FOUND', 404);
          await assertFeature(tx, trade ? 'website_trade' : 'website_retail');
          if (x.action === 'page') return loadPublicPage(tx, org, x.slug);
          if (x.action === 'links') return loadLinksHub(tx, org, s);
          if (x.action === 'trackEvent')
            return recordAttribution(tx, org, x.event, x.attribution);
          if (x.action === 'price') return (await retailQuote(tx, s, x)).totals;
          if (x.action === 'checkout') {
            if (await isPreviewMode(tx))
              return fail('WEBSITE_BUILD_REQUIRED', 402);
            return prepareCheckout(tx, org, s, x);
          }
          if (x.action === 'apply') return fail('DEALER_REQUIRED', 403);
          if (!trade && x.action === 'catalogue') return browse(tx, org, x);
          if (x.action === 'catalogue' && x.share) {
            const share = await first<{ selection: string[]; config: unknown }>(
              tx,
              sql`select selection,config from website_share where token_hash=${hash(x.share)} and revoked_at is null and expires_at>now()`,
            );
            if (!share || parseShareConfig(share.config).channel !== 'trade')
              return fail('NOT_FOUND', 404);
            return browse(tx, org, x, share.selection);
          }
          const pass = dealerPass(
            req.headers['x-dealer-pass'],
            org + host.data,
          );
          const dealer = await first<{ id: string }>(
            tx,
            sql`select id from website_dealer where id=${pass.id} and version=${pass.version} and state='approved' for share`,
          );
          if (!dealer) return fail('DEALER_REQUIRED', 403);
          if (x.action === 'quote') {
            const snapshot = tradeRequest(
              await live(
                tx,
                x.lines.map((l) => l.variant),
              ),
              x.lines,
              s.minimum,
            );
            const inserted = await tx.execute(
              sql`insert into website_quote(id,org_id,dealer_id,snapshot,state)values(${x.key},${org},${dealer.id},${JSON.stringify(snapshot)}::jsonb,'new') on conflict do nothing`,
            );
            if (
              !inserted.rowCount &&
              !(await first(
                tx,
                sql`select 1 from website_quote where id=${x.key} and dealer_id=${dealer.id} and snapshot=${JSON.stringify(snapshot)}::jsonb`,
              ))
            )
              return fail('IDEMPOTENCY_CONFLICT');
            return { total: snapshot.total };
          }
          return browse(tx, org, x);
        });
      },
    );
    return typeof result === 'function' ? result(this.db) : result;
  }
}
