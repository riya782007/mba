import { createHash } from 'node:crypto';

import {
  assertCan,
  type BillingAction,
  billingActions,
  canBill,
} from '@mba/authz';
import {
  type BillingCommand,
  billingCommand,
  type BillingSettings,
  billingSettings,
} from '@mba/contracts';
import {
  type createDatabase,
  type ScopedTransaction,
  writeAudit,
} from '@mba/db';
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
import { sql } from 'drizzle-orm';
import { v7 } from 'uuid';
import { z } from 'zod';

import {
  ACCOUNT,
  type AccountDependencies,
  AccountGuard,
  type AccountRequest,
} from './account-routes';
import { BillingBook, fail } from './billing-book';
import { databaseToken } from './console';
import { AccountProblem, ZodValidationPipe } from './errors';
import { assertFeature } from './plans';
import { platformId, trial } from './shop';

export const initial = (name: string): BillingSettings => ({
  seller: { name, address: '', state: '', phone: '', gstin: '' },
  methods: [{ name: 'Cash', kind: 'cash', upi: '' }],
  grants: {},
  holdDays: 15,
  limit: 0,
  prices: {},
  taxes: {},
  aliases: {},
});
async function session(
  tx: ScopedTransaction,
  user: string,
  org: string,
  request: string,
  key: string,
) {
  const c = { tx, user, platform: platformId(), request };
  if (c.platform.toLowerCase() === org.toLowerCase())
    return fail('FORBIDDEN', 403);
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(${org}::uuid::text,1))`,
  );
  const actor = (
    await tx.execute<{ name: string; role: string }>(
      sql`select o.name,m.role from organization o join org_member m on o.id=m.org_id where o.id=${org} and m.user_id=${user} and o.deleted_at is null for share of m`,
    )
  ).rows[0];
  if (!actor) return fail('FORBIDDEN', 403);
  assertCan({ platformAdmin: false, role: actor.role }, 'access');
  await trial(c, org);
  const row = (
    await tx.execute<{ config: unknown; version: number }>(
      sql`select config,version from billing_settings`,
    )
  ).rows[0];
  const config = row ? billingSettings.parse(row.config) : initial(actor.name);
  const grants = config.grants[actor.role as keyof typeof config.grants] ?? [];
  const actions = billingActions.filter((a) => canBill(actor.role, grants, a));
  if (!actions.length) return fail('FORBIDDEN', 403);
  return new BillingBook({
    tx,
    user,
    org,
    key,
    config,
    actions,
    owner: actor.role === 'owner',
    version: row?.version ?? 0,
    shop: actor.name,
  });
}
function permission(
  x: Exclude<BillingCommand, { action: 'view' }>,
): BillingAction | null {
  switch (x.action) {
    case 'save':
      return x.kind === 'estimate'
        ? 'estimate'
        : x.kind === 'openReturn'
          ? 'openReturn'
          : 'sell';
    case 'edit':
    case 'customer':
    case 'customerCode':
    case 'convert':
    case 'confirm':
      return null;
    case 'resume':
    case 'deny':
      return 'hold';
    case 'replace':
      return 'convert';
    case 'debit':
      return 'credit';
    case 'kachhaCode':
    case 'importParties':
    case 'seriesStart':
    case 'archive':
      return 'settings';
    case 'unlock':
      return 'estimate';
    default:
      return x.action;
  }
}
@Controller('me/billing')
@UseGuards(AccountGuard)
export class Billing {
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
    @Body(new ZodValidationPipe(billingCommand)) x: BillingCommand,
  ) {
    const valid = z.uuid().safeParse(req.headers['idempotency-key']);
    if (!valid.success) return fail('IDEMPOTENCY_KEY_REQUIRED', 400);
    const key = valid.data.toLowerCase();
    const user = (await this.auth.accounts.get(req.principal.identity.sub)).id;
    try {
      return await this.db.withTenant(
        { userId: user, orgId: org },
        async (tx) => {
          const book = await session(tx, user, org, req.id, key);
          if (x.action === 'view') return book.view(x);
          await assertFeature(tx, 'billing');
          const required = permission(x);
          if (required) book.need(required);
          const hash = createHash('sha256')
            .update(JSON.stringify(x))
            .digest('hex');
          const saved = (
            await tx.execute<{ user: string; hash: string; result: unknown }>(
              sql`select created_by as "user",request_hash as hash,result from billing_operation where operation_id=${key}`,
            )
          ).rows[0];
          if (saved) {
            if (saved.user !== user || saved.hash !== hash)
              return fail('IDEMPOTENCY_CONFLICT');
            return saved.result;
          }
          const result = await book.execute(x);
          await book.applyCredits();
          await tx.execute(
            sql`insert into billing_operation(id,org_id,created_by,operation_id,request_hash,result)values(${v7()},${org},${user},${key},${hash},${JSON.stringify(result)}::jsonb)`,
          );
          // A wrong kachha code is already logged as refused.
          if (x.action === 'unlock' && !('opened' in result && result.opened))
            return result;
          // Each archived quote remains traceable even after it leaves the first page.
          const targets =
            x.action === 'archive'
              ? x.estimates.map((e) => e.id)
              : ['id' in result ? result.id : org];
          for (const targetId of targets)
            await writeAudit(tx, {
              orgId: org,
              actorType: 'user',
              actorUserId: user,
              action: 'billing.' + x.action,
              targetType: 'bill',
              targetId,
              requestId: req.id,
              summary: { action: x.action, operation: key },
            });
          return result;
        },
      );
    } catch (e) {
      if (e instanceof AccountProblem) throw e;
      if (e instanceof RangeError) {
        if (e.message === 'ADVANCE_CONFIRMATION')
          return fail('ADVANCE_CONFIRMATION');
        return fail('INVALID_TOTAL');
      }
      const cause = e instanceof Error ? e.cause : null;
      if (cause instanceof Error) {
        if (cause.message === 'INVALID_QUANTITY')
          return fail('INVALID_QUANTITY');
        if (['STOCK_SHORT', 'IMMUTABLE_BILL'].includes(cause.message))
          return fail(cause.message, 409);
        if ('code' in cause && cause.code === '23505')
          return fail('DUPLICATE', 409);
      }
      throw e;
    }
  }
}
