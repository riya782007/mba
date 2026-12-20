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
      async seedCatalogue(org: string) {
        const client = new Client({ connectionString });
        await client.connect();
        try {
          await client.query(
            `with su as (
          insert into supplier(id,org_id,name,identity_key,defaults) values(gen_random_uuid(),$1,'Studio','studio','{}') returning id),
          designs as (insert into product(id,org_id,supplier_id,name,article,identity_key,unit)
          select gen_random_uuid(),$1,su.id,'झुमका Lotus '||i,'A'||i,'A'||i,'piece' from su,generate_series(1,10000)i returning id,article),
          variants as (insert into variant(id,org_id,product_id,sku,aliases,colour,pack,cost_paise,rate_paise)
          select gen_random_uuid(),$1,id,'DES'||article,jsonb_build_array('OLD'||article),'blue',1,5000,10000 from designs returning id),
          shelf as (insert into rack(id,org_id,code) values(gen_random_uuid(),$1,'Main') returning id),
          event as (insert into catalogue_operation(id,org_id,operation_id,action,request_hash,payload,result) values(gen_random_uuid(),$1,gen_random_uuid(),'import','fixture','{}','{}') returning id),
          balances as (insert into stock(id,org_id,variant_id,rack_id,pieces) select gen_random_uuid(),$1,v.id,r.id,5 from variants v,shelf r returning variant_id,rack_id)
          insert into stock_movement(id,org_id,variant_id,rack_id,sku,delta,kind,operation_id) select gen_random_uuid(),$1,variant_id,rack_id,'fixture',5,'opening',event.id from balances,event`,
            [org],
          );
          await client.query('analyze');
        } finally {
          await client.end();
        }
      },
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
      async ageConsent(org: string, phone: string, days: number) {
        const client = new Client({ connectionString });
        await client.connect();
        try {
          await client.query(
            'update erp_shopper_consent set created_at=created_at-make_interval(days=>$3) where org_id=$1 and phone=$2',
            [org, phone, days],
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
