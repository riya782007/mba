import { AsyncLocalStorage } from 'node:async_hooks';

import { type SQL } from 'drizzle-orm';
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import { Pool, type PoolClient } from 'pg';

export type ScopedTransaction = Pick<
  NodePgDatabase,
  'select' | 'insert' | 'update' | 'delete' | 'execute'
>;
export type Work<T> = (tx: ScopedTransaction) => Promise<T>;

function contextRequired(): Error {
  return Object.assign(new Error('TENANT_CONTEXT_REQUIRED'), {
    code: 'TENANT_CONTEXT_REQUIRED',
  });
}

/** Pin every query to the connection that owns the context. A retained
 * builder or an async callback cannot use it after commit or pool reuse. */
function transactionView(
  client: PoolClient,
  assertActive: () => void,
): ScopedTransaction {
  const guarded = new Proxy(client, {
    get(target, key, receiver) {
      if (key !== 'query') return Reflect.get(target, key, receiver);
      return (...args: Parameters<PoolClient['query']>) => {
        assertActive();
        return target.query(...args);
      };
    },
  });
  const db = drizzle(guarded);
  return {
    select: db.select.bind(db),
    insert: db.insert.bind(db),
    update: db.update.bind(db),
    delete: db.delete.bind(db),
    execute: (query) => {
      assertActive();
      return db.execute(query);
    },
  };
}

type Scope =
  { orgId?: string; userId: string } | { system: true } | { subject: string };

export function createScopeRunner(
  connectionString: string,
  expectedRole: 'mba_app' | 'mba_system',
) {
  const pool = new Pool({
    connectionString,
    connectionTimeoutMillis: 2500,
    query_timeout: 4000,
  });
  pool.on('error', () =>
    process.stderr.write('Idle PostgreSQL connection lost\n'),
  );
  const active = new AsyncLocalStorage<{
    tx: ScopedTransaction;
    open: boolean;
  }>();

  async function run<T>(scope: Scope, work: Work<T>): Promise<T> {
    const client = await pool.connect();
    let discard = false;
    try {
      await client.query('BEGIN');
      // Incorrectly wiring a migrator or superuser login would silently disable policies.
      const role = await client.query(
        'SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = current_user AND rolname = $1 AND NOT rolsuper AND rolbypassrls = $2',
        [expectedRole, expectedRole === 'mba_system'],
      );
      if (role.rowCount !== 1) throw new Error('UNSAFE_DATABASE_ROLE');
      if ('userId' in scope) {
        await client.query(
          "SELECT set_config('app.org_id', $1, true), set_config('app.user_id', $2, true)",
          [scope.orgId ?? '', scope.userId],
        );
      }
      if ('subject' in scope) {
        await client.query(
          "SELECT set_config('app.cognito_sub',$1,true), set_config('app.org_id','',true)",
          [scope.subject],
        );
        await client.query(
          "SELECT set_config('app.user_id',COALESCE(public.app_account_id()::text,''),true)",
        );
      }
      const tx = transactionView(client, () => {
        const current = active.getStore();
        if (!current?.open || current.tx !== tx) throw contextRequired();
      });
      const lease = { tx, open: true };
      let result: T;
      try {
        // Drizzle queries are lazy thenables. Resolve them before leaving this
        // async context even if the callback returns its query directly.
        result = await active.run(lease, async () => await work(tx));
      } finally {
        lease.open = false;
      }
      // PostgreSQL returns ROLLBACK when a statement failed and its error was
      // caught by application code. Never report a rolled-back change as saved.
      const committed = await client.query('COMMIT');
      if (committed.command !== 'COMMIT')
        throw new Error('TRANSACTION_ROLLED_BACK');
      return result;
    } catch (error) {
      try {
        await client.query('ROLLBACK');
      } catch {
        discard = true;
      }
      throw error;
    } finally {
      client.release(discard);
    }
  }

  return {
    run,
    async execute(query: SQL) {
      const lease = active.getStore();
      if (!lease?.open) throw contextRequired();
      return lease.tx.execute(query);
    },
    // A fixed connectivity probe is the sole operation available without a scope.
    async ping(): Promise<void> {
      await pool.query('SELECT 1');
    },
    close: () => pool.end(),
  };
}
