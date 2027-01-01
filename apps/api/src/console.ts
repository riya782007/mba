import { createHash } from 'node:crypto';

import {
  type Checkout,
  checkout,
  type Command,
  command,
  dashboard,
  type Feature,
  feature,
  membership,
  type OwnerPlan,
  ownerPlan,
  result,
  type SetupCheckout,
  setupCheckout,
  type StartShop,
  startShop,
} from '@mba/contracts';
import type { createDatabase } from '@mba/db';
import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  Inject,
  Param,
  Post,
  Query,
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
import { finishAttempt, startAttempt } from './ai-meter';
import * as whatsappInbox from './erp-whatsapp-inbox';
import { AccountProblem, ZodValidationPipe } from './errors';
import { duePauses, ownerPrepare } from './plan-owner';
import { assertFeature } from './plans';
import { prepare, receive, type Remote } from './razorpay';
import { setupPrepare } from './setup-order';
import {
  audit,
  type Context,
  inShop,
  list,
  local,
  member,
  platformId,
  prices,
  staff,
  startShop as createShop,
  summary,
  trial,
} from './shop';
import {
  candidates,
  checkDeepseekModel,
  externalConfig,
  invokeShopAi,
  ProviderFailure,
} from './shop-ai';
import { billingPage } from './shop-billing';
import { equal } from './website-core';
export const databaseToken = Symbol('databaseProbe');
type Database = ReturnType<typeof createDatabase>;
@Controller('me')
@UseGuards(AccountGuard)
export class ConsoleController {
  constructor(
    @Inject(databaseToken) private readonly db: Database,
    @Inject(ACCOUNT) private readonly auth: AccountDependencies,
  ) {}
  private async run<T>(req: AccountRequest, work: (c: Context) => Promise<T>) {
    const user = (await this.auth.accounts.get(req.principal.identity.sub)).id,
      platform = platformId();
    return this.db.withTenant({ userId: user, orgId: platform }, (tx) =>
      work({ tx, user, platform, request: req.id }),
    );
  }
  // The signed-in account's own shop, or null when onboarding is still needed.
  @Get('shop') async mine(@Req() req: AccountRequest) {
    const user = (await this.auth.accounts.get(req.principal.identity.sub)).id;
    const id = await this.db.withUser(
      { userId: user },
      async (tx) =>
        (await tx.execute<{ id: string | null }>(sql`select nej_my_shop() id`))
          .rows[0]?.id ?? null,
    );
    return { id };
  }
  @Post('shop') @HttpCode(200) async start(
    @Req() req: AccountRequest,
    @Body(new ZodValidationPipe(startShop)) x: StartShop,
  ) {
    const user = (await this.auth.accounts.get(req.principal.identity.sub)).id,
      platform = platformId(),
      id = v7();
    return this.db.withTenant({ userId: user, orgId: id }, async (tx) => {
      const c = { tx, user, platform, request: req.id };
      const shop = await createShop(c, id, x);
      // A new shop opens with its own website already live.
      // Loaded here: the website modules import this file's database token.
      if (shop.created) await (await import('./website-auto')).autoSite(c, id);
      return shop;
    });
  }
  @Get('console') index(@Req() req: AccountRequest) {
    return this.run(req, async (c) => dashboard.parse(await list(c)));
  }
  @Get('access/:id/:feature')
  async gate(
    @Req() req: AccountRequest,
    @Param('id', new ZodValidationPipe(z.uuid())) id: string,
    @Param('feature', new ZodValidationPipe(feature)) selected: Feature,
  ) {
    return this.run(req, (c) =>
      inShop(c, id, async () => {
        await member(c, id);
        await trial(c, id);
        await assertFeature(c.tx, selected);
        return { ok: true };
      }),
    );
  }
  @Get('access') async access(@Req() req: AccountRequest) {
    const user = (await this.auth.accounts.get(req.principal.identity.sub)).id,
      platform = platformId();
    const ids = await this.db.withUser(
      { userId: user },
      async (tx) =>
        (
          await tx.execute<{ id: string }>(
            sql`select id from organization where deleted_at is null and id<>${platform}`,
          )
        ).rows,
    );
    return this.db.withTenant({ userId: user, orgId: platform }, async (tx) => {
      const c = { user, platform, tx, request: req.id };
      const shops = [];
      for (const { id } of ids)
        shops.push(
          await inShop(c, id, async () => summary(c, id, await member(c, id))),
        );
      // Filter by verified owner memberships before returning any order
      // state. Never expose invoices, amounts or provider IDs here.
      const owners = shops.filter((s) => s.owner).map((s) => s.id);
      const ownerIds = sql.join(
        owners.map((id) => sql`${id}`),
        sql`,`,
      );
      const orders = owners.length
        ? (
            await tx.execute<{
              shop: string;
              code: string;
              built: boolean;
            }>(sql`
        select distinct shop_id shop,code,code='build' and status='paid' built from subscription
        where shop_id in (${ownerIds})
        and (status not in ('cancelled','completed','failed','expired') or period_end>now())
        union
        select shop_id shop,'build',status='paid' from setup_order
        where shop_id in (${ownerIds}) and items @> '{"website":1}'::jsonb
        and status in ('creating','created','paid')`)
          ).rows
        : [];
      return membership.parse({
        shops: shops.map((s) => {
          if (!s.owner) return s;
          const mine = orders.filter((o) => o.shop === s.id);
          return {
            ...s,
            orders: mine.map((o) => o.code),
            built: mine.some((o) => o.built),
          };
        }),
        prices: shops.length ? await prices(c) : [],
      });
    });
  }
  // One shop's plan, payments, this month's usage and the terms its owner agreed to.
  @Get('plan/:id') plan(
    @Req() req: AccountRequest,
    @Param('id', new ZodValidationPipe(z.uuid())) id: string,
  ) {
    return this.run(req, (c) => billingPage(c, id));
  }
  @Post('console') @HttpCode(200) change(
    @Req() req: AccountRequest,
    @Body(new ZodValidationPipe(command)) x: Command,
  ) {
    return this.submit(req, x);
  }
  @Post('checkout') @HttpCode(200) checkout(
    @Req() req: AccountRequest,
    @Body(new ZodValidationPipe(checkout)) x: Checkout,
  ) {
    return this.submit(req, x);
  }
  // The owner pays the one-time setup fee picked on the Plans page.
  @Post('setup-checkout') @HttpCode(200) setupCheckout(
    @Req() req: AccountRequest,
    @Body(new ZodValidationPipe(setupCheckout)) x: SetupCheckout,
  ) {
    return this.submit(req, x, true);
  }
  // The shop owner's own pause and resume, from Plan and billing.
  @Post('plan-action') @HttpCode(200) planAction(
    @Req() req: AccountRequest,
    @Body(new ZodValidationPipe(ownerPlan)) x: OwnerPlan,
  ) {
    return this.submit(req, x, true);
  }
  private async submit(
    req: AccountRequest,
    x: Command | Checkout | OwnerPlan | SetupCheckout,
    self = false,
  ) {
    const key = z.uuid().safeParse(req.headers['idempotency-key']);
    if (!key.success) throw new AccountProblem(400, 'IDEMPOTENCY_KEY_REQUIRED');
    const digest = createHash('sha256').update(JSON.stringify(x)).digest('hex');
    const pending = await this.run(req, async (c) => {
      const { tx, user, platform } = c;
      let owner = false;
      if (self) {
        const mineShop = (x as OwnerPlan | SetupCheckout).shop;
        owner = await inShop(c, mineShop, async () => {
          await member(c, mineShop, true);
          const mine = await tx.execute(
            sql`select 1 from org_member where user_id=${user} and role='owner'`,
          );
          if (!mine.rowCount) throw new AccountProblem(403, 'FORBIDDEN');
          return true;
        });
      } else if ('action' in x) await staff(c);
      else
        owner = await inShop(c, x.shop, async () => {
          const allowed = await tx.execute(
            sql`select 1 from org_member where user_id=${user} and role='owner'`,
          );
          if (allowed.rowCount) await member(c, x.shop, true);
          return !!allowed.rowCount;
        }).then(async (mine) => {
          if (!mine) await staff(c);
          return mine;
        });
      await tx.execute(
        sql`select pg_advisory_xact_lock(hashtextextended(${key.data},0))`,
      );
      const existing = (
        await tx.execute(
          sql`select request_hash,response_status,response_body from idempotency_record where user_id=${user} and key=${key.data}`,
        )
      ).rows[0];
      if (existing) {
        if (existing.request_hash !== digest)
          throw new AccountProblem(422, 'IDEMPOTENCY_CONFLICT');
        if (existing.response_status !== 200)
          throw new AccountProblem(409, 'RECONCILIATION_REQUIRED');
        return result.parse(existing.response_body);
      }
      // The owner's tick on the plans page, kept once per checkout with the shop's own records.
      if (!self && !('action' in x) && owner)
        await inShop(c, x.shop, () =>
          audit(c, 'terms.accept', x.shop, { version: x.terms }, x.shop),
        );
      if (self && 'picked' in x)
        await inShop(c, x.shop, () =>
          audit(c, 'terms.accept', x.shop, { version: x.terms }, x.shop),
        );
      const op = self
        ? 'picked' in x
          ? await setupPrepare(c, x)
          : await ownerPrepare(c, x as OwnerPlan)
        : 'action' in x && x.action !== 'pause' && x.action !== 'change'
          ? await local(
              c,
              x as Exclude<Command, { action: 'pause' | 'change' }>,
            )
          : await prepare(
              c,
              x as Checkout | Extract<Command, { action: 'pause' | 'change' }>,
            );
      const remote = 'send' in op;
      await tx.execute(
        sql`insert into idempotency_record(org_id,user_id,key,request_hash,response_status,response_body)values(${platform},${user},${key.data},${digest},${remote ? 202 : 200},${JSON.stringify(remote ? {} : op)}::jsonb)`,
      );
      return op;
    });
    if (!('send' in pending)) return result.parse(pending);
    // The reservation commits before contacting Razorpay. An ambiguous failure must never resend.
    const remote: Remote = pending;
    const response = await remote.send();
    return this.run(req, async (c) => {
      const value = result.parse(await remote.complete(c, response));
      await c.tx.execute(
        sql`update idempotency_record set response_status=200,response_body=${JSON.stringify(value)}::jsonb where user_id=${c.user} and key=${key.data}`,
      );
      return value;
    });
  }
}
@Controller('webhooks')
export class Webhooks {
  constructor(@Inject(databaseToken) private readonly db: Database) {}
  @Post('razorpay')
  @HttpCode(200)
  webhook(@Req() req: RawBodyRequest<FastifyRequest>) {
    return receive(this.db, req);
  }
  // Meta's WhatsApp webhook for every connected shop.
  @Get('whatsapp')
  @Header('content-type', 'text/plain')
  whatsappVerify(@Query() query: Record<string, unknown>) {
    return whatsappInbox.verify(query);
  }
  @Post('whatsapp')
  @HttpCode(200)
  whatsapp(@Req() req: RawBodyRequest<FastifyRequest>) {
    return whatsappInbox.receive(this.db, req);
  }
}
// Vercel Cron, once a day: resumes plans whose chosen pause has ended.
// https://vercel.com/docs/cron-jobs/manage-cron-jobs#securing-cron-jobs
@Controller('jobs')
export class PlanJobs {
  constructor(@Inject(databaseToken) private readonly db: Database) {}
  @Get('plan-resume')
  @HttpCode(200)
  async resume(@Req() req: FastifyRequest) {
    const secret = process.env.CRON_SECRET;
    if (
      !secret ||
      secret.length < 16 ||
      !equal(req.headers.authorization ?? '', 'Bearer ' + secret)
    )
      throw new AccountProblem(403, 'FORBIDDEN');
    const platform = platformId();
    const scope = { orgId: platform, userId: platform };
    const due = await this.db.withTenant(scope, (tx) =>
      duePauses({ tx, user: platform, platform, request: v7() }),
    );
    let resumed = 0;
    for (const d of due) {
      try {
        const r = await d.remote.send();
        await this.db.withTenant(scope, (tx) =>
          d.remote.complete({ tx, user: platform, platform, request: v7() }, r),
        );
        resumed++;
      } catch {
        // Left paused; tomorrow's run tries again and the owner can resume.
      }
    }
    return { due: due.length, resumed };
  }
  // Once a day: asks each of the first two AI readers one tiny question with
  // no shop data, and records the answer under the platform account, so the
  // owner sees early when a reader (or the Google Cloud credit) stops working.
  @Get('ai-health')
  @HttpCode(200)
  async aiHealth(@Req() req: FastifyRequest) {
    const secret = process.env.CRON_SECRET;
    if (
      !secret ||
      secret.length < 16 ||
      !equal(req.headers.authorization ?? '', 'Bearer ' + secret)
    )
      throw new AccountProblem(403, 'FORBIDDEN');
    const platform = platformId();
    const scope = { orgId: platform, userId: platform };
    const checked: { provider: string; status: string; ms: number }[] = [];
    for (const provider of candidates('bill').slice(0, 2)) {
      const cfg = externalConfig(provider);
      if (!cfg) continue;
      // A repeated cron delivery should not spend twice. Record the reservation
      // before the request, including when a provider never returns.
      const id = await this.db
        .withTenant(scope, async (tx) => {
          await tx.execute(
            sql`select pg_advisory_xact_lock(hashtextextended(${platform}::uuid::text,421))`,
          );
          // Once a day, except that a failed check may be run again by hand
          // (Vercel → Cron Jobs → Run): at most 5 a day, 10 minutes apart, and
          // never after one passed, so a repeated delivery cannot spend twice.
          const today = (
            await tx.execute<{ n: number; ok: boolean; recent: boolean }>(
              sql`select count(*)::int n,coalesce(bool_or(a.status='health:ok'),false) ok,coalesce(bool_or(u.created_at>now()-interval '10 minutes'),false) recent from usage_event u left join ai_call a on a.id=u.id where u.metric='ai_health' and u.provider=${provider} and u.created_at>=date_trunc('day',now() at time zone 'Asia/Kolkata') at time zone 'Asia/Kolkata'`,
            )
          ).rows[0];
          if (today && (today.ok || today.recent || today.n >= 5)) return null;
          return startAttempt(
            tx,
            platform,
            null,
            provider,
            cfg.model,
            'ai_health',
          );
        })
        .catch((error: unknown) => {
          if (
            error instanceof AccountProblem &&
            error.problemCode === 'AI_DAILY_LIMIT'
          )
            return null;
          throw error;
        });
      if (!id) continue;
      const start = Date.now();
      let status = 'ok',
        tokens = 0;
      try {
        const signal = AbortSignal.timeout(20000);
        if (provider === 'deepseek') await checkDeepseekModel(signal);
        const r = await invokeShopAi(provider, {
          prompt: 'Reply with exactly this JSON and nothing else: {"ok":true}',
          maxTokens: 256,
          signal,
        });
        tokens = r.tokens;
        let answer: unknown;
        try {
          answer = JSON.parse(r.text);
        } catch {
          answer = null;
        }
        if (!z.strictObject({ ok: z.literal(true) }).safeParse(answer).success)
          status = 'failed:wrong_answer';
      } catch (error) {
        if (error instanceof ProviderFailure) tokens = error.tokens;
        status =
          'failed:' +
          (error instanceof ProviderFailure
            ? error.reason
            : error instanceof Error && error.name === 'TimeoutError'
              ? 'timed_out'
              : 'network_error');
      }
      const ms = Date.now() - start;
      await this.db.withTenant(scope, (tx) =>
        finishAttempt(tx, id, 'health:' + status, tokens, start, cfg.price),
      );
      checked.push({ provider, status, ms });
    }
    return { checked };
  }
}
