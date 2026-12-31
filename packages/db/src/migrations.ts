import { resolve } from 'node:path';

import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { Client } from 'pg';

import { secureUrl } from './secure-url';

export async function migrateDatabase(connectionString: string): Promise<void> {
  const client = new Client({
    connectionString: secureUrl(connectionString),
    connectionTimeoutMillis: 5000,
  });
  await client.connect();
  try {
    // Serialize concurrent deployments before Drizzle reads migration history.
    // A disconnected session automatically releases its advisory lock.
    await client.query(
      "SELECT pg_advisory_lock(hashtext('mba'), hashtext('migrations'))",
    );
    await migrate(drizzle(client), {
      migrationsFolder: resolve(__dirname, '../migrations'),
    });
  } finally {
    await client.end();
  }
}
