import { createHash } from 'node:crypto';

import { sql } from 'drizzle-orm';
import { z } from 'zod';

import { createAccounts } from './accounts';
import { jobExecution } from './schema';
import { createScopeRunner, type Work } from './scopes';

const userContext = z.strictObject({ userId: z.uuid() });
const tenantContext = userContext.extend({ orgId: z.uuid() });
type Tenant = z.infer<typeof tenantContext>;
type User = z.infer<typeof userContext>;

export function createDatabase(connectionString: string) {
  const runner = createScopeRunner(connectionString, 'mba_app');
  const withTenant = <T>(context: Tenant, work: Work<T>) =>
    runner.run(tenantContext.parse(context), work);
  const withUser = <T>(context: User, work: Work<T>) =>
    runner.run(userContext.parse(context), work);

  return {
    accounts: createAccounts(runner),
    withTenant,
    withUser,
    execute: runner.execute,
    ping: runner.ping,
    close: runner.close,
    async recordPing(
      orgId: string,
      idempotencyKey: string,
      requestedBy: string,
    ): Promise<boolean> {
      const key = createHash('sha256')
        .update(JSON.stringify([orgId.toLowerCase(), idempotencyKey]))
        .digest('hex');
      return withTenant({ orgId, userId: requestedBy }, async (tx) => {
        // Keep the F01 digest so messages replayed after the migration still deduplicate.
        const inserted = await tx
          .insert(jobExecution)
          .values({
            idempotencyKey: key,
            orgId,
            jobType: 'ping',
            status: 'completed',
            completedAt: sql`now()`,
          })
          .onConflictDoNothing({ target: jobExecution.idempotencyKey })
          .returning({ key: jobExecution.idempotencyKey });
        return inserted.length === 1;
      });
    },
  };
}

let shared: ReturnType<typeof createDatabase> | undefined;

function configuredDatabase() {
  if (!shared) {
    const url = process.env.DATABASE_URL;
    if (!url) throw new Error('Missing DATABASE_URL');
    shared = createDatabase(url);
  }
  return shared;
}

export const withTenant = <T>(context: Tenant, work: Work<T>) =>
  configuredDatabase().withTenant(context, work);
export const withUser = <T>(context: User, work: Work<T>) =>
  configuredDatabase().withUser(context, work);
