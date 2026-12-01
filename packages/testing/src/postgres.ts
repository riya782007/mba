import { randomBytes } from 'node:crypto';

import { PostgreSqlContainer } from '@testcontainers/postgresql';
import { Client } from 'pg';

import { seedOrganization } from './factories';

export async function startPostgres() {
  const container = await new PostgreSqlContainer('pgvector/pgvector:pg16')
    .withDatabase('mba')
    .start();
  const connectionString = container.getConnectionUri();
  const admin = new Client({ connectionString });
  try {
    await admin.connect();
    async function createLogin(
      role: 'mba_app' | 'mba_system' | 'mba_migrator',
    ) {
      const password = randomBytes(24).toString('hex');
      const flag = role === 'mba_system' ? 'BYPASSRLS' : 'NOBYPASSRLS';
      // Identifiers are closed constants; the ephemeral password is hex only.
      await admin.query(
        `CREATE ROLE ${role} LOGIN NOSUPERUSER ${flag} PASSWORD '${password}'`,
      );
      const url = new URL(connectionString);
      url.username = role;
      url.password = password;
      return url.href;
    }
    const appUrl = await createLogin('mba_app');
    const systemUrl = await createLogin('mba_system');
    const migratorUrl = await createLogin('mba_migrator');
    await admin.query('ALTER DATABASE mba OWNER TO mba_migrator');
    await admin.query('REVOKE CREATE ON SCHEMA public FROM PUBLIC');
    await admin.query('CREATE EXTENSION vector');
    return {
      connectionString,
      appUrl,
      systemUrl,
      migratorUrl,
      async seedOrganization(options?: { orgId?: string; userId?: string }) {
        const client = new Client({ connectionString });
        await client.connect();
        try {
          return await seedOrganization(client, options);
        } finally {
          await client.end();
        }
      },
      async stop(): Promise<void> {
        await container.stop();
      },
    };
  } catch (error) {
    await container.stop();
    throw error;
  } finally {
    await admin.end();
  }
}
