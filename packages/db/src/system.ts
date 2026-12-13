import { and, asc, eq, inArray, isNotNull, lte, sql } from 'drizzle-orm';
import { v7 } from 'uuid';
import { z } from 'zod';

import { writeAudit } from './audit';
import { appUser } from './schema';
import { createScopeRunner, type Work } from './scopes';

const systemContext = z.strictObject({
  reason: z.enum([
    'scheduler.fan_out',
    'photo.expire',
    'estimate.expire',
    'entitlement.expire',
    'usage.roll_up',
    'account.delete_reconcile',
  ]),
});
type System = z.infer<typeof systemContext>;

export function createSystemDatabase(connectionString: string) {
  const runner = createScopeRunner(connectionString, 'mba_system');
  async function withSystem<T>(context: System, work: Work<T>): Promise<T> {
    const { reason } = systemContext.parse(context);
    process.stdout.write(
      JSON.stringify({ event: 'db.withSystem', reason }) + '\n',
    );
    return runner.run({ system: true }, work);
  }
  const reconcile = <T>(work: Work<T>) =>
    withSystem({ reason: 'account.delete_reconcile' }, work);
  return {
    withSystem,
    // A single locked row prevents a concurrent keep request racing deletion.
    // If deletion fails, roll back and retry on the next worker tick.
    expirePhoto(remove: (org: string, key: string) => Promise<void>) {
      return withSystem({ reason: 'photo.expire' }, async (tx) => {
        const row = (
          await tx.execute<{ org_id: string; id: string; object_key: string }>(
            sql`select org_id,id,object_key from purchase_photo where not keep and purged_at is null and expires_at<=now() order by expires_at limit 1 for update skip locked`,
          )
        ).rows[0];
        if (!row) return false;
        await remove(row.org_id, row.object_key);
        await tx.execute(
          sql`update purchase_photo set ready=false,purged_at=now() where id=${row.id}`,
        );
        return true;
      });
    },
    expireEstimate() {
      return withSystem({ reason: 'estimate.expire' }, async (tx) => {
        const row = (
          await tx.execute<{ id: string; org_id: string }>(
            sql`select org_id,id from bill where state='held' and kind='estimate' and expires_at<=now() order by expires_at,id limit 1`,
          )
        ).rows[0];
        if (!row) return false;
        await tx.execute(
          sql`select set_config('app.org_id',${row.org_id},true),pg_advisory_xact_lock(hashtextextended(${row.org_id}::uuid::text,1))`,
        );
        const changed = await tx.execute(
          sql`update bill set state='expired',updated_at=now(),updated_by=null,version=version+1 where org_id=${row.org_id} and id=${row.id} and state='held' and kind='estimate' and expires_at<=now()`,
        );
        if (!changed.rowCount) return false;
        await writeAudit(tx, {
          orgId: row.org_id,
          actorType: 'system',
          action: 'billing.expire',
          targetType: 'bill',
          targetId: row.id,
          summary: { state: 'expired' },
          requestId: v7(),
        });
        return true;
      });
    },
    expireGrants() {
      return withSystem({ reason: 'entitlement.expire' }, async (tx) => {
        const expired = await tx.execute<{
          id: string;
          org_id: string;
        }>(sql`update shop_entitlement set expired_at=now(),updated_at=now(),version=version+1 where id in
          (select id from shop_entitlement where source='grant' and ends_at<=now() and revoked_at is null and expired_at is null order by ends_at limit 500 for update skip locked) returning id,org_id`);
        for (const row of expired.rows)
          await writeAudit(tx, {
            action: 'grant.expired',
            targetType: 'shop_entitlement',
            targetId: row.id,
            orgId: row.org_id,
            actorType: 'system',
            summary: { active: false },
            requestId: v7(),
          });
        return expired.rows.length;
      });
    },
    pendingAccountDeletions() {
      return reconcile(async (tx) => {
        // Lease rows to one worker. A stopped worker releases the lease by expiry.
        const candidates = await tx
          .select({
            sub: appUser.cognitoSub,
            username: appUser.deletionUsername,
          })
          .from(appUser)
          .where(
            and(
              isNotNull(appUser.deletedAt),
              lte(appUser.deletionRetryAt, new Date()),
            ),
          )
          .orderBy(asc(appUser.deletionRetryAt), appUser.id)
          .limit(50)
          .for('update', { skipLocked: true });
        if (candidates.length > 0)
          await tx
            .update(appUser)
            .set({ deletionRetryAt: sql`now() + interval '5 minutes'` })
            .where(
              inArray(
                appUser.cognitoSub,
                candidates.map((row) => row.sub),
              ),
            );
        return candidates.flatMap((row) =>
          row.username ? [{ sub: row.sub, username: row.username }] : [],
        );
      });
    },
    completeAccountDeletion(sub: string) {
      return reconcile(async (tx) => {
        await tx
          .update(appUser)
          .set({ deletionUsername: null, deletionRetryAt: null })
          .where(
            and(eq(appUser.cognitoSub, sub), isNotNull(appUser.deletedAt)),
          );
      });
    },
    deferAccountDeletion(sub: string) {
      return reconcile(async (tx) => {
        await tx
          .update(appUser)
          .set({ deletionRetryAt: sql`now() + interval '5 minutes'` })
          .where(
            and(
              eq(appUser.cognitoSub, sub),
              isNotNull(appUser.deletionUsername),
            ),
          );
      });
    },
    close: runner.close,
  };
}

let shared: ReturnType<typeof createSystemDatabase> | undefined;
export function withSystem<T>(context: System, work: Work<T>): Promise<T> {
  if (!shared) {
    const url = process.env.SYSTEM_DATABASE_URL;
    if (!url) throw new Error('Missing SYSTEM_DATABASE_URL');
    shared = createSystemDatabase(url);
  }
  return shared.withSystem(context, work);
}
