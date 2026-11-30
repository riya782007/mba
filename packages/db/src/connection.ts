import { createHash } from 'node:crypto';

import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';

import { jobExecution } from './schema';

export function createDatabase(connectionString: string) {
  const pool = new Pool({
    connectionString,
    connectionTimeoutMillis: 2500,
    query_timeout: 4000,
  });
  // pg removes broken idle connections. Its default error event otherwise terminates the process.
  pool.on('error', () =>
    process.stderr.write('Idle PostgreSQL connection lost\n'),
  );
  const db = drizzle(pool);
  return {
    async ping(): Promise<void> {
      await pool.query('SELECT 1');
    },
    async recordPing(orgId: string, idempotencyKey: string): Promise<boolean> {
      const key = createHash('sha256')
        .update(JSON.stringify([orgId.toLowerCase(), idempotencyKey]))
        .digest('hex');
      // The ping's entire durable effect is this receipt. One autocommitted INSERT
      // arbitrates concurrent redeliveries, including a crash before SQS acknowledgement.
      const inserted = await db
        .insert(jobExecution)
        .values({ idempotencyKey: key })
        .onConflictDoNothing()
        .returning({ key: jobExecution.idempotencyKey });
      return inserted.length === 1;
    },
    close(): Promise<void> {
      return pool.end();
    },
  };
}
