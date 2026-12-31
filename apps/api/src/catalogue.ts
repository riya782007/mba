import { createHash } from 'node:crypto';

import {
  assertCan,
  canCatalogue,
  type CatalogueAction,
  catalogueActions,
} from '@mba/authz';
import {
  type CatalogueCommand,
  catalogueCommand,
  type CatalogueSettings,
  catalogueSettings,
} from '@mba/contracts';
import {
  type createDatabase,
  type ScopedTransaction,
  writeAudit,
} from '@mba/db';
import { DEFAULT_FORMULA } from '@mba/pricing';
import {
  Body,
  Controller,
  HttpCode,
  Inject,
  Param,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import { type SQL, sql } from 'drizzle-orm';
import { v7 } from 'uuid';
import { z } from 'zod';

import {
  ACCOUNT,
  type AccountDependencies,
  AccountGuard,
  type AccountRequest,
} from './account-routes';
import { fail } from './billing-book';
import { runCatalogue } from './catalogue-service';
import { databaseToken } from './console';
import { AccountProblem, ZodValidationPipe } from './errors';
import { assertFeature } from './plans';
import { platformId, trial } from './shop';

export const digest = (x: unknown) =>
  createHash('sha256').update(JSON.stringify(x)).digest('hex');
export const conflict = (code = 'VERSION_CONFLICT'): never => fail(code, 409);
export class CatalogueSession {
  readonly op = v7();
  constructor(
    readonly tx: ScopedTransaction,
    readonly org: string,
    readonly user: string,
    readonly shop: string,
    readonly actions: CatalogueAction[],
    readonly config: CatalogueSettings,
    readonly version: number,
    readonly key: string,
    readonly command: CatalogueCommand,
  ) {}
  need(...actions: CatalogueAction[]) {
    if (actions.some((a) => !this.actions.includes(a))) fail('FORBIDDEN', 403);
  }
  async rows<T extends Record<string, unknown> = Record<string, unknown>>(
    query: SQL,
  ): Promise<T[]> {
    return (await this.tx.execute<T>(query)).rows as T[];
  }
  async record(
    extra: Record<string, unknown> = {},
    result: Record<string, unknown> = { id: this.op },
  ) {
    const payload: Record<string, unknown> = { ...this.command, ...extra };
    delete payload.data;
    await this.tx.execute(
      sql`select post_catalogue(${this.op},${this.key},${digest(this.command)},${JSON.stringify(payload)}::jsonb,${JSON.stringify(result)}::jsonb)`,
    );
    return result;
  }
}
@Controller('me/catalogue')
@UseGuards(AccountGuard)
export class Catalogue {
  constructor(
    @Inject(databaseToken)
    private readonly db: ReturnType<typeof createDatabase>,
    @Inject(ACCOUNT) private readonly auth: AccountDependencies,
  ) {}
  @Post(':org')
  @HttpCode(200)
  async submit(
    @Req() req: AccountRequest,
    @Param('org', new ZodValidationPipe(z.uuid())) org: string,
    @Body(new ZodValidationPipe(catalogueCommand)) x: CatalogueCommand,
  ) {
    const key = z.uuid().safeParse(req.headers['idempotency-key']);
    if (!key.success) return fail('IDEMPOTENCY_KEY_REQUIRED', 400);
    const user = (await this.auth.accounts.get(req.principal.identity.sub)).id;
    const platform = platformId();
    if (platform.toLowerCase() === org.toLowerCase())
      return fail('FORBIDDEN', 403);
    try {
      return await this.db.withTenant(
        { userId: user, orgId: org },
        async (tx) => {
          await tx.execute(
            sql`select pg_advisory_xact_lock(hashtextextended(${org}::uuid::text,1))`,
          );
          const actor = (
            await tx.execute<{
              name: string;
              role: string;
              config: unknown;
              version: number;
            }>(
              sql`select o.name,m.role,s.config,s.version from organization o join org_member m on m.org_id=o.id left join catalogue_settings s on s.org_id=o.id where o.id=${org} and m.user_id=${user} and o.deleted_at is null for share of m`,
            )
          ).rows[0];
          if (!actor) return fail('FORBIDDEN', 403);
          assertCan({ platformAdmin: false, role: actor.role }, 'access');
          await trial({ tx, user, platform, request: req.id }, org);
          if (x.action === 'ledger') {
            const everHad = (
              await tx.execute(
                sql`select 1 from shop_entitlement where feature='catalogue_stock' and revoked_at is null and starts_at<=now() limit 1`,
              )
            ).rowCount;
            if (!everHad) await assertFeature(tx, 'catalogue_stock');
          } else {
            await assertFeature(tx, 'catalogue_stock');
          }
          const config = catalogueSettings.parse(
            actor.config ?? {
              formula: DEFAULT_FORMULA,
              lowQty: 2,
              deadDays: 30,
              grants: {},
            },
          );
          const grants =
            config.grants[actor.role as keyof typeof config.grants] ?? [];
          const actions = catalogueActions.filter((a) =>
            canCatalogue(actor.role, grants, a),
          );
          const s = new CatalogueSession(
            tx,
            org,
            user,
            actor.name,
            actions,
            config,
            actor.version ?? 0,
            key.data,
            x,
          );
          s.need('read');
          const mutating =
            !['view', 'preview', 'purchases', 'image', 'ledger'].includes(
              x.action,
            ) && !(x.action === 'import' && !x.token);
          if (mutating) {
            const saved = (
              await s.rows<{ actor: string; hash: string; result: unknown }>(
                sql`select created_by actor,request_hash hash,result from catalogue_operation where operation_id=${key.data}`,
              )
            )[0];
            if (saved) {
              if (saved.actor !== user || saved.hash !== digest(x))
                return conflict('IDEMPOTENCY_CONFLICT');
              if (
                ['supplierReturn', 'purchase', 'cancel', 'openReturn'].includes(
                  x.action,
                )
              )
                s.need('cost', x.action as CatalogueAction);
              if (x.action === 'print') s.need('print');
              return saved.result;
            }
          }
          const result = await runCatalogue(s, x);
          if (mutating || (x.action === 'ledger' && x.export))
            await writeAudit(tx, {
              orgId: org,
              actorType: 'user',
              actorUserId: user,
              action: 'catalogue.' + x.action,
              targetType: 'catalogue',
              targetId: s.op,
              summary: { action: x.action, operation: key.data },
              requestId: req.id,
            });
          return result;
        },
      );
    } catch (e) {
      if (e instanceof AccountProblem) throw e;
      if (e instanceof RangeError) return fail('INVALID_TOTAL');
      const cause = e instanceof Error ? e.cause : null;
      if (cause instanceof Error && 'code' in cause) {
        if (cause.message === 'OWNER_SETTLES')
          return fail('OWNER_SETTLES', 403);
        if (cause.code === '42501') return fail('FORBIDDEN', 403);
        if (cause.code === '23505') return conflict('DUPLICATE');
        if (['23503', '23514', 'P0002', '22003'].includes(String(cause.code)))
          return conflict('INVALID_REFERENCE');
        if (cause.code === 'P0001') return conflict(cause.message);
      }
      throw e;
    }
  }
}
