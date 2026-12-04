import { and, desc, eq, isNull, sql } from 'drizzle-orm';
import { v7 } from 'uuid';
import { z } from 'zod';

import {
  appUser,
  eventTypes,
  organization,
  orgMember,
  userSecurityEvent,
} from './schema';
import {
  type createScopeRunner,
  type ScopedTransaction,
  type Work,
} from './scopes';

const subject = z.string().min(1).max(128);
const metadata = z.object({
  requestId: z.uuid(),
  ip: z.union([z.ipv4(), z.ipv6()]).nullish(),
  userAgent: z.string().max(1024).nullish(),
});
export type SecurityMetadata = z.infer<typeof metadata>;
const profileChanges = z.strictObject({
  fullName: z.string().trim().min(1).max(128).nullable().optional(),
  locale: z.enum(['en-IN', 'hi-IN']).optional(),
  timezone: z
    .string()
    .max(128)
    .refine((value) => {
      if (!value) return false;
      try {
        new Intl.DateTimeFormat('en', { timeZone: value });
        return true;
      } catch {
        return false;
      }
    })
    .optional(),
  theme: z.enum(['dark', 'light']).optional(),
});
export type ProfileChanges = z.infer<typeof profileChanges>;
const accountDeletion = z.discriminatedUnion('state', [
  z.object({
    state: z.literal('blocked'),
    organizations: z.array(z.object({ slug: z.string(), name: z.string() })),
  }),
  z.object({ state: z.literal('pending'), username: z.string() }),
  z.object({ state: z.literal('complete') }),
]);
export type AccountDeletion = z.infer<typeof accountDeletion>;

function accountError(
  code: 'ACCOUNT_NOT_FOUND' | 'ACCOUNT_DELETED' | 'ACCOUNT_EMAIL_CONFLICT',
) {
  return Object.assign(new Error(code), { code });
}

// RLS binds the only visible account to the verified subject on this connection.
async function active(tx: ScopedTransaction) {
  const [user] = await tx
    .select({
      id: appUser.id,
      email: appUser.email,
      fullName: appUser.fullName,
      locale: appUser.locale,
      timezone: appUser.timezone,
      theme: appUser.theme,
      deletedAt: appUser.deletedAt,
    })
    .from(appUser);
  if (!user) throw accountError('ACCOUNT_NOT_FOUND');
  if (user.deletedAt) throw accountError('ACCOUNT_DELETED');
  return {
    id: user.id,
    fullName: user.fullName,
    email: user.email,
    locale: z.enum(['en-IN', 'hi-IN']).parse(user.locale),
    timezone: user.timezone,
    theme: user.theme,
  };
}

async function accountView(tx: ScopedTransaction) {
  const profile = await active(tx);
  const memberships = await tx
    .select({
      slug: organization.slug,
      name: organization.name,
      role: orgMember.role,
      plan: organization.plan,
    })
    .from(orgMember)
    .innerJoin(organization, eq(orgMember.orgId, organization.id))
    .where(
      and(eq(orgMember.userId, profile.id), isNull(organization.deletedAt)),
    )
    .orderBy(organization.slug);
  const events = await tx
    .select({
      id: userSecurityEvent.id,
      type: userSecurityEvent.eventType,
      createdAt: userSecurityEvent.createdAt,
      ip: userSecurityEvent.ip,
      userAgent: userSecurityEvent.userAgent,
    })
    .from(userSecurityEvent)
    .where(eq(userSecurityEvent.userId, profile.id))
    .orderBy(desc(userSecurityEvent.createdAt), desc(userSecurityEvent.id))
    .limit(100);
  return {
    ...profile,
    memberships,
    securityEvents: events.map((event) => ({
      ...event,
      createdAt: event.createdAt.toISOString(),
    })),
  };
}
export type AccountView = Awaited<ReturnType<typeof accountView>>;
export type SecurityEventType = (typeof eventTypes)[number];

async function appendEvent(
  tx: ScopedTransaction,
  userId: string,
  eventType: SecurityEventType,
  meta: SecurityMetadata,
) {
  const { ip, userAgent, requestId } = metadata.parse(meta);
  await tx
    .insert(userSecurityEvent)
    .values({ id: v7(), userId, eventType, requestId, ip, userAgent });
}

export function createAccounts(runner: ReturnType<typeof createScopeRunner>) {
  const run = <T>(sub: string, work: Work<T>) =>
    runner.run({ subject: subject.parse(sub) }, work);
  return {
    bootstrap(
      identity: { sub: string; email: string; fullName?: string | null },
      meta: SecurityMetadata,
    ) {
      const email = z.email().max(320).parse(identity.email);
      const name =
        z.string().max(2048).nullish().parse(identity.fullName) ?? null;
      return run(identity.sub, async (tx) => {
        await tx.execute(
          sql`SELECT set_config('app.new_user_id',${v7()},true)`,
        );
        try {
          await tx.execute(
            sql`SELECT set_config('app.user_id',public.app_upsert_user(${identity.sub},${email},${name})::text,true)`,
          );
        } catch (error) {
          const cause = error instanceof Error ? error.cause : undefined;
          if (cause instanceof Error && cause.message === 'ACCOUNT_DELETED')
            throw accountError('ACCOUNT_DELETED');
          if (
            cause instanceof Error &&
            'constraint' in cause &&
            cause.constraint === 'app_user_email_unique'
          )
            throw accountError('ACCOUNT_EMAIL_CONFLICT');
          throw error;
        }
        const user = await active(tx);
        await appendEvent(tx, user.id, 'sign_in', meta);
        return accountView(tx);
      });
    },
    get(sub: string) {
      return run(sub, accountView);
    },
    update(sub: string, changes: ProfileChanges) {
      const values = profileChanges.parse(changes);
      return run(sub, async (tx) => {
        const user = await active(tx);
        await tx
          .update(appUser)
          .set({ ...values, updatedAt: new Date() })
          .where(eq(appUser.id, user.id));
        return accountView(tx);
      });
    },
    recordEvent(sub: string, type: SecurityEventType, meta: SecurityMetadata) {
      return run(sub, async (tx) =>
        appendEvent(
          tx,
          (await active(tx)).id,
          z.enum(eventTypes).parse(type),
          meta,
        ),
      );
    },
    beginDeletion(
      sub: string,
      meta: SecurityMetadata,
      username: string,
    ): Promise<AccountDeletion> {
      const info = metadata.parse(meta);
      const upstream = z.string().min(1).max(128).parse(username);
      return run(sub, async (tx) => {
        // Holding this row lock prevents a membership from being inserted after
        // the org list is read, including during the audit/cleanup statement.
        await tx.execute(
          sql`SELECT id FROM public.app_user WHERE deleted_at IS NULL FOR UPDATE`,
        );
        const [account] = await tx
          .select({ id: appUser.id, deletedAt: appUser.deletedAt })
          .from(appUser);
        if (!account) throw accountError('ACCOUNT_NOT_FOUND');
        const memberships = await tx
          .select({ orgId: orgMember.orgId })
          .from(orgMember)
          .where(eq(orgMember.userId, account.id));
        const ids = Object.fromEntries(
          memberships.map((member) => [member.orgId, v7()]),
        );
        const result = await tx.execute(
          sql`SELECT public.app_begin_account_deletion(${upstream},${JSON.stringify(ids)}::jsonb,${info.requestId}::uuid,${info.ip ?? null}::inet,${info.userAgent ?? null}) AS outcome`,
        );
        const outcome = accountDeletion.parse(result.rows[0]?.outcome);
        if (!account.deletedAt && outcome.state === 'pending')
          await appendEvent(tx, account.id, 'account_deleted', info);
        return outcome;
      });
    },
    completeDeletion(sub: string) {
      return run(sub, async (tx) => {
        await tx.execute(sql`SELECT public.app_complete_account_deletion()`);
      });
    },
  };
}
