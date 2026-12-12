import { execFileSync, spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { PostgreSqlContainer } from '@testcontainers/postgresql';
import { Client } from 'pg';

import { seedOrganization } from './factories';

interface RunningServer {
  connectionString: string;
  stop(): Promise<void>;
}

/**
 * Starts PostgreSQL 16 with pgvector.
 *
 * Default: a Testcontainers `pgvector/pgvector:pg16` container (used in CI).
 * Set `MBA_TEST_POSTGRES=local` to start a throwaway cluster from locally
 * installed PostgreSQL binaries instead (for machines without Docker Hub
 * access). `MBA_TEST_PG_BIN` overrides the binary directory.
 */
async function startServer(): Promise<RunningServer> {
  if (process.env.MBA_TEST_POSTGRES === 'local') {
    return startLocalCluster();
  }
  const container = await new PostgreSqlContainer('pgvector/pgvector:pg16')
    .withDatabase('mba')
    .start();
  return {
    connectionString: container.getConnectionUri(),
    async stop() {
      await container.stop();
    },
  };
}

async function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      server.close(() => {
        if (address && typeof address === 'object') resolve(address.port);
        else reject(new Error('Could not allocate a port'));
      });
    });
  });
}

async function startLocalCluster(): Promise<RunningServer> {
  const bin = process.env.MBA_TEST_PG_BIN ?? '/usr/lib/postgresql/16/bin';
  // initdb refuses to run as root; drop to the postgres OS user when needed.
  const asRoot = process.getuid?.() === 0;
  const run = (cmd: string, args: string[]) =>
    asRoot
      ? execFileSync(
          'runuser',
          ['-u', 'postgres', '--', join(bin, cmd), ...args],
          {
            stdio: 'pipe',
          },
        )
      : execFileSync(join(bin, cmd), args, { stdio: 'pipe' });

  const dir = mkdtempSync(join(tmpdir(), 'mba-pg-'));
  chmodSync(dir, 0o777);
  const dataDir = join(dir, 'data');
  const password = randomBytes(16).toString('hex');
  const pwFile = join(dir, 'pw');
  writeFileSync(pwFile, password, { mode: 0o644 });
  const port = await freePort();

  run('initdb', [
    '-D',
    dataDir,
    '-U',
    'postgres',
    '--pwfile',
    pwFile,
    '--auth-host=scram-sha-256',
    '--auth-local=trust',
  ]);
  const logFile = join(dir, 'server.log');
  run('pg_ctl', [
    '-D',
    dataDir,
    '-l',
    logFile,
    '-o',
    `-p ${port} -k ${dir} -c listen_addresses=127.0.0.1`,
    '-w',
    'start',
  ]);

  const base = `postgres://postgres:${password}@127.0.0.1:${port}`;
  const bootstrap = new Client({ connectionString: `${base}/postgres` });
  await bootstrap.connect();
  try {
    await bootstrap.query('CREATE DATABASE mba');
  } finally {
    await bootstrap.end();
  }

  return {
    connectionString: `${base}/mba`,
    async stop() {
      await new Promise<void>((resolve) => {
        const stopper = asRoot
          ? spawn('runuser', [
              '-u',
              'postgres',
              '--',
              join(bin, 'pg_ctl'),
              '-D',
              dataDir,
              '-m',
              'immediate',
              'stop',
            ])
          : spawn(join(bin, 'pg_ctl'), [
              '-D',
              dataDir,
              '-m',
              'immediate',
              'stop',
            ]);
        stopper.on('exit', () => resolve());
        stopper.on('error', () => resolve());
      });
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

export async function startPostgres() {
  const server = await startServer();
  const { connectionString } = server;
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
      async ageShop(org: string, days: number) {
        const client = new Client({ connectionString });
        await client.connect();
        try {
          await client.query(
            'update organization set created_at=created_at-make_interval(days=>$2) where id=$1',
            [org, days],
          );
          await client.query(
            'update shop_entitlement set starts_at=starts_at-make_interval(days=>$2),ends_at=ends_at-make_interval(days=>$2) where org_id=$1',
            [org, days],
          );
        } finally {
          await client.end();
        }
      },
      async addShopMember(org: string, user: string, role: string) {
        const client = new Client({ connectionString });
        await client.connect();
        try {
          await client.query(
            'insert into org_member(org_id,user_id,role,created_by,updated_by) values($1,$2,$3,$2,$2)',
            [org, user, role],
          );
        } finally {
          await client.end();
        }
      },
      async provisionAdmin(org: string, user: string) {
        const client = new Client({ connectionString });
        await client.connect();
        try {
          await client.query(
            'insert into platform_admin(id,org_id,user_id) values(gen_random_uuid(),$1,$2)',
            [org, user],
          );
        } finally {
          await client.end();
        }
      },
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
        await server.stop();
      },
    };
  } catch (error) {
    await server.stop();
    throw error;
  } finally {
    await admin.end();
  }
}
