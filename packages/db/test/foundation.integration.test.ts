import { createHash } from 'node:crypto';
import { cp, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';

import {
  expectNoCrossTenantAccess,
  inRolledBackScope,
  makeOrganization,
  makeUser,
  startPostgres,
} from '@mba/testing';
import { sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { Client, Pool, type QueryConfig } from 'pg';
import { v7 } from 'uuid';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import journal from '../migrations/meta/_journal.json';
import { createDatabase, migrateDatabase, writeAudit } from '../src';
import { createSystemDatabase } from '../src/system';

type Actor = { orgId: string; userId: string };
const auditInsert = (actor: Actor): QueryConfig => ({
  text: `INSERT INTO audit_log (id,org_id,actor_user_id,actor_type,action,target_type,target_id,summary,request_id)
    VALUES ($1,$2,$3,'user','fixture.create','organization',$2,'{}',$4)`,
  values: [v7(), actor.orgId, actor.userId, v7()],
});
const recordInsert = (actor: Actor): QueryConfig => ({
  text: `INSERT INTO idempotency_record (org_id,user_id,key,request_hash,response_status,response_body)
    VALUES ($1,$2,$3,$4,201,'{}')`,
  values: [actor.orgId, actor.userId, v7(), '0'.repeat(64)],
});
const jobInsert = (actor: Actor): QueryConfig => ({
  text: `INSERT INTO job_execution (idempotency_key,org_id,job_type,status) VALUES ($1,$2,'ping','completed')`,
  values: [v7(), actor.orgId],
});
const userInsert = (id: string): QueryConfig => {
  const { cognitoSub, email } = makeUser();
  return {
    text: 'INSERT INTO app_user (id,cognito_sub,email) VALUES ($1,$2,$3)',
    values: [id, cognitoSub, email],
  };
};
const orgInsert = (id: string, userId: string): QueryConfig => {
  const { slug, name } = makeOrganization();
  return {
    text: 'INSERT INTO organization (id,slug,name,created_by,updated_by) VALUES ($1,$2,$3,$4,$4)',
    values: [id, slug, name, userId],
  };
};
const memberInsert = (
  orgId: string,
  userId: string,
  role: string,
): QueryConfig => ({
  text: 'INSERT INTO org_member (org_id,user_id,role,created_by,updated_by) VALUES ($1,$2,$3,$2,$2)',
  values: [orgId, userId, role],
});

const p0Cases = [
  ['label_settings', 'config', "'{}'"],
  ['rack', 'code', "'A1'"],
  ['counter_printer', 'counter,profile,verified', "'Main','{}',null"],
  ['supplier', 'name,identity_key,defaults', "'Supplier','supplier','{}'"],
  [
    'purchase_photo',
    'object_key,expires_at,keep,ready',
    "'test',now()+interval '1 day',false,false",
  ],
  ['purchase_draft', 'payload,closed', "'{}',false"],
  [
    'ai_call',
    'provider,model,tokens,cost_paise,ms,status',
    "'test','test',null,null,null,'pending'",
  ],
  [
    'product',
    'supplier_id,article,identity_key,name,unit',
    "(SELECT id FROM supplier WHERE org_id=$2 LIMIT 1),'Article','a','Item','piece'",
  ],
  [
    'variant',
    'product_id,sku,colour,pack,cost_paise,rate_paise',
    "(SELECT id FROM product WHERE org_id=$2 LIMIT 1),'ABC1','',1,100,200",
  ],
  ['purchase_series', 'counter,next_no', "'Main',2"],
  [
    'purchase',
    'supplier_id,bill,bill_key,bill_date,counter,serial,goods_paise,tax_paise,freight_paise,payable_paise,photo_id',
    "(SELECT id FROM supplier WHERE org_id=$2 LIMIT 1),'1','1',current_date,'Main',1,100,0,0,100,null",
  ],
  [
    'purchase_line',
    'purchase_id,variant_id,position,sr,pieces,original_units,line_paise,rate_paise,stickers',
    "(SELECT id FROM purchase WHERE org_id=$2 LIMIT 1),(SELECT id FROM variant WHERE org_id=$2 LIMIT 1),1,'1',1,'{}',100,200,1",
  ],
  [
    'stock',
    'variant_id,rack_id,pieces',
    '(SELECT id FROM variant WHERE org_id=$2 LIMIT 1),(SELECT id FROM rack WHERE org_id=$2 LIMIT 1),1',
  ],
  [
    'stock_movement',
    'variant_id,rack_id,line_id,sku,delta',
    "(SELECT id FROM variant WHERE org_id=$2 LIMIT 1),(SELECT id FROM rack WHERE org_id=$2 LIMIT 1),(SELECT id FROM purchase_line WHERE org_id=$2 LIMIT 1),'ABC1',1",
  ],
  [
    'print_job',
    'purchase_id,counter,snapshot,total,state,confirmed,sent',
    "null,'Main','[]',1,'ready',0,0",
  ],
  [
    'purchase_outbox',
    'purchase_id,kind',
    "(SELECT id FROM purchase WHERE org_id=$2 LIMIT 1),'purchased'",
  ],
  ['platform_admin', 'user_id', '$3'],
  ['plan', 'code,net_paise', "'combo',800000"],
  [
    'shop_entitlement',
    'feature,source,ends_at',
    "'billing','grant',now()+interval '1 day'",
  ],
  ['subscription', 'shop_id,code,amount', "$2,'labels',236000"],
  [
    'razorpay_event',
    'event_id,kind,raw',
    "$1::uuid::text,'subscription.activated','{}'",
  ],
  ['lead', 'shop_name,phone', "'Example','0000000000'"],
  ['billing_settings', 'config', "'{}'"],
  ['billing_customer', 'name', "'Demo'"],
  ['bill_series', 'series,next_no', "'main',1"],
  ['bill', 'kind,state,number,snapshot', "'estimate','draft','example','{}'"],
  [
    'billing_entry',
    'account,amount,kind,operation_id',
    "'cash',1,'receipt',$1",
  ],
  ['billing_operation', 'operation_id,request_hash,result', "$1,'abc','{}'"],
  ['catalogue_settings', 'config', "'{}'"],
  [
    'catalogue_operation',
    'operation_id,request_hash,action,payload,result',
    "$1,'abc','adjust','{}','{}'",
  ],
  ['website', 'theme', "'{}'"],
  ['website_key', 'encrypted_credentials,key_version', "'example',1"],
  [
    'website_listing',
    'product_id',
    '(select id from product where org_id=$2 limit 1)',
  ],
  [
    'website_host',
    'hostname,shop_id,channel,state',
    "'test.invalid',$2,'both','live'",
  ],
  [
    'website_ticket',
    'host_id,diagnostics',
    "(select id from website_host where org_id=$2 limit 1),'{}'",
  ],
  ['website_dealer', 'user_id,application,state', "$3,'{}','pending'"],
  [
    'website_quote',
    'dealer_id,snapshot,state',
    "(select id from website_dealer where org_id=$2 limit 1),'{}','new'",
  ],
  ['website_share', 'token_hash,selection,expires_at', "'test','[]',now()"],
  [
    'website_order',
    'request_key,request_hash,tracking_hash,key_id,amount_paise,currency,snapshot,destination,expires_at,state',
    "$1,'example','token',(select id from website_key where org_id=$2 limit 1),200,'INR','{}','example',now(),'unpaid'",
  ],
  [
    'website_line',
    'order_id,variant_id,pieces,unit_paise',
    '(select id from website_order where org_id=$2 limit 1),(select id from variant where org_id=$2 limit 1),1,200',
  ],
  [
    'website_event',
    'event_key,provider_ref,kind,amount_paise,digest',
    "'key','ref','captured',200,'digest'",
  ],
  ['website_cache', 'generation,items', "1,'[]'"],
  [
    'website_page',
    'slug,platform,active,config',
    "'bridal-drop','instagram',true,'{}'",
  ],
  [
    'website_attribution',
    'page_slug,source,medium,campaign,event_kind',
    "'bridal-drop','instagram','paid-social','bridal-drop','view'",
  ],
  ['usage_event', 'metric,units', "'stickers',3"],
].map(([name = '', fields, values]) => ({
  name,
  keyColumn: 'org_id',
  key: (actor: Actor) => actor.orgId,
  updateColumn: name === 'website_page' ? 'platform' : 'id',
  insertOnly: name !== 'website_page',
  fixture: (actor: Actor) => ({
    text:
      'INSERT INTO ' +
      name +
      ' (id,org_id,created_by,' +
      fields +
      ') VALUES ($1,$2,$3,' +
      values +
      ')',
    values: [v7(), actor.orgId, actor.userId],
  }),
}));

describe('database foundation with provisioned PostgreSQL roles', () => {
  let postgres: Awaited<ReturnType<typeof startPostgres>>;
  let db: ReturnType<typeof createDatabase>;
  let system: ReturnType<typeof createSystemDatabase>;
  let admin: Pool, app: Pool;
  let a: Actor, b: Actor;
  const oldOrg = v7(),
    legacyKey = v7();
  const digest = createHash('sha256')
    .update(JSON.stringify([oldOrg, legacyKey]))
    .digest('hex');

  beforeAll(async () => {
    postgres = await startPostgres();
    admin = new Pool({ connectionString: postgres.connectionString });
    app = new Pool({ connectionString: postgres.appUrl });
    // Install exactly the first migration and seed a historical receipt before
    // applying the current journal as the same non-superuser migrator.
    const folder = await mkdtemp(resolve(tmpdir(), 'mba-f01-journal-'));
    const migrator = new Client({ connectionString: postgres.migratorUrl });
    await migrator.connect();
    try {
      const first = journal.entries[0];
      if (!first || first.tag !== '0000_operational_bootstrap')
        throw new Error('Missing F01 migration');
      await mkdir(resolve(folder, 'meta'));
      await writeFile(
        resolve(folder, 'meta/_journal.json'),
        JSON.stringify({ ...journal, entries: [first] }),
      );
      const filename = first.tag + '.sql';
      await cp(
        resolve(__dirname, '../migrations', filename),
        resolve(folder, filename),
      );
      await migrate(drizzle(migrator), { migrationsFolder: folder });
      await migrator.query(
        "INSERT INTO job_execution (idempotency_key,executed_at) VALUES ($1,'2026-01-02T00:00:00Z')",
        [digest],
      );
    } finally {
      await migrator.end();
      await rm(folder, { recursive: true, force: true });
    }
    await migrateDatabase(postgres.migratorUrl);
    await migrateDatabase(postgres.migratorUrl);
    db = createDatabase(postgres.appUrl);
    system = createSystemDatabase(postgres.systemUrl);
    a = await postgres.seedOrganization();
    b = await postgres.seedOrganization();
    for (const actor of [a, b]) {
      await admin.query(auditInsert(actor));
      await admin.query(recordInsert(actor));
      await admin.query(jobInsert(actor));
      const seed = await admin.connect();
      try {
        await seed.query('BEGIN');
        await seed.query(
          "select set_config('app.org_id',$1,true),set_config('app.user_id',$2,true)",
          [actor.orgId, actor.userId],
        );
        for (const c of p0Cases) await seed.query(c.fixture(actor));
        await seed.query('COMMIT');
      } finally {
        seed.release(true);
      }
    }
  }, 180_000);

  afterAll(async () => {
    await Promise.all([db?.close(), system?.close(), admin?.end(), app?.end()]);
    await postgres?.stop();
  });

  const tableCases = [
    ...p0Cases.map((c) => ({ ...c, insert: () => c.fixture(b) })),
    {
      name: 'app_user',
      keyColumn: 'id',
      key: (actor: Actor) => actor.userId,
      updateColumn: 'full_name',
      insert: () => userInsert(v7()),
    },
    {
      name: 'organization',
      keyColumn: 'id',
      key: (actor: Actor) => actor.orgId,
      updateColumn: 'name',
      insert: () => orgInsert(v7(), a.userId),
    },
    {
      name: 'org_member',
      keyColumn: 'org_id',
      key: (actor: Actor) => actor.orgId,
      updateColumn: 'role',
      insert: () => memberInsert(b.orgId, a.userId, 'viewer'),
    },
    {
      name: 'audit_log',
      keyColumn: 'org_id',
      key: (actor: Actor) => actor.orgId,
      updateColumn: 'action',
      insert: () => auditInsert(b),
      insertOnly: true,
    },
    {
      name: 'job_execution',
      keyColumn: 'org_id',
      key: (actor: Actor) => actor.orgId,
      updateColumn: 'status',
      insert: () => jobInsert(b),
    },
    {
      name: 'idempotency_record',
      keyColumn: 'org_id',
      key: (actor: Actor) => actor.orgId,
      updateColumn: 'response_status',
      insert: () => recordInsert(b),
    },
  ];
  it.each(tableCases)('isolates reads and mutations of $name', async (c) => {
    await expectNoCrossTenantAccess(c.name, () => ({
      pool: app,
      a,
      b,
      keyColumn: c.keyColumn,
      keyA: c.key(a),
      keyB: c.key(b),
      updateColumn: c.updateColumn,
      insertForB: c.insert(),
      insertOnly: c.insertOnly,
    }));
    const metadata = await app.query(
      'SELECT relrowsecurity,relforcerowsecurity FROM pg_class WHERE oid=$1::regclass',
      [c.name],
    );
    expect(metadata.rows).toEqual([
      { relrowsecurity: true, relforcerowsecurity: true },
    ]);
  });

  it('limits independent shops and serializes the last shared AI slot without exposing the meter', async () => {
    const one = await postgres.seedOrganization(),
      two = await postgres.seedOrganization();
    const day = "(statement_timestamp() at time zone 'Asia/Kolkata')::date";
    const baseline =
      (
        await admin.query<{ attempts: number }>(
          "select attempts from ai_meter.daily where bucket='all' and day=" +
            day,
        )
      ).rows[0]?.attempts ?? 0;
    const insert = (actor: Actor, count = 1) =>
      db.withTenant(actor, (tx) =>
        tx.execute(sql`
      insert into ai_call(id,org_id,created_by,provider,model,status)
      select gen_random_uuid(),${actor.orgId},${actor.userId},'test','fixture','pending'
      from generate_series(1,${count})`),
      );
    await expect(
      app.query('select * from ai_meter.daily'),
    ).rejects.toMatchObject({ code: '42501' });
    await insert(one, 39);
    const final = await Promise.allSettled([insert(one), insert(one)]);
    expect(final.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    await expect(insert(one)).rejects.toMatchObject({
      cause: { message: 'AI_DAILY_LIMIT' },
    });
    await insert(two);

    expect(
      (
        await admin.query(
          "select attempts from ai_meter.daily where bucket='all' and day=" +
            day,
        )
      ).rows,
    ).toEqual([{ attempts: baseline + 41 }]);
    await admin.query(
      "update ai_meter.daily set attempts=399 where bucket='all' and day=" +
        day,
    );
    const c = await postgres.seedOrganization();
    const global = await Promise.allSettled([insert(two), insert(c)]);
    expect(global.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(global.find((r) => r.status === 'rejected')).toMatchObject({
      reason: { cause: { message: 'AI_DAILY_LIMIT' } },
    });
    // The failed reservation must not strand a shop slot.
    expect(
      (
        await admin.query(
          "select sum(attempts)::int n from ai_meter.daily where bucket<>'all' and day=" +
            day,
        )
      ).rows,
    ).toEqual([{ n: baseline + 42 }]);
    expect(
      (
        await db.withTenant(one, (tx) =>
          tx.execute(sql`select count(*)::int n from ai_call`),
        )
      ).rows,
    ).toEqual([{ n: 40 }]);
  });

  it('releases expired estimates once, without consuming the other shop’s reservation', async () => {
    const doc = v7();
    await db.withTenant(a, async (tx) => {
      await tx.execute(
        sql`insert into bill(id,org_id,created_by,kind,state,number,expires_at,snapshot) select ${doc},${a.orgId},${a.userId},'estimate','held','exp',now()-interval '1 day',jsonb_build_object('lines',jsonb_build_array(jsonb_build_object('variant',variant_id,'rack',rack_id,'pieces',1))) from stock limit 1`,
      );
    });
    expect(await system.expireEstimate()).toBe(true);
    expect(await system.expireEstimate()).toBe(false);
    await db.withTenant(a, async (tx) =>
      expect(
        (
          await tx.execute(
            sql`select kind,delta from stock_movement where bill_id=${doc} order by delta`,
          )
        ).rows,
      ).toEqual([
        { kind: 'reserve', delta: -1 },
        { kind: 'release', delta: 1 },
      ]),
    );
  }, 15000);
  it('keeps rack, product and movement balances aligned through 1000 seeded transitions', async () => {
    let seed = 493;
    const random = () => {
      seed = (1664525 * seed + 1013904223) >>> 0;
      return seed;
    };
    const states = [a, b].map((actor) => ({
      actor,
      id: v7(),
      status: 'draft',
      available: 1,
    }));
    for (let step = 0; step < 1000; step++) {
      const model = states[(random() >>> 12) % 2];
      if (!model) throw new Error();
      const { actor, id, status } = model;
      const next =
        status === 'draft'
          ? ['held', 'final', 'backorder'][(random() >>> 8) % 3]
          : status === 'held'
            ? (random() >>> 8) % 2
              ? 'final'
              : 'draft'
            : status === 'backorder'
              ? 'final'
              : 'void';
      const expected = next === 'held' || next === 'final' ? 0 : 1;
      await db.withTenant(actor, async (tx) => {
        if (
          status === 'draft' &&
          !(await tx.execute(sql`select 1 from bill where id=${id}`)).rowCount
        )
          await tx.execute(
            sql`insert into bill(id,org_id,created_by,kind,state,number,snapshot) select ${id},${actor.orgId},${actor.userId},'order','draft',${id},jsonb_build_object('lines',jsonb_build_array(jsonb_build_object('variant',variant_id,'rack',rack_id,'pieces',1))) from stock limit 1`,
          );
        await tx.execute(sql`update bill set state=${next} where id=${id}`);
        const r = await tx.execute(
          sql`select pieces::int pieces,(select sum(delta)::int from stock_movement) total,(select count(*)::int from system_integrity) faults from stock`,
        );
        expect(r.rows, 'seed 493 step ' + step).toEqual([
          { pieces: expected, total: expected, faults: 0 },
        ]);
      });
      model.status = next === 'void' ? 'draft' : String(next);
      if (next === 'void') model.id = v7();
      model.available = expected;
    }
  }, 120000);
  it('keeps retained bills and retries deletion failures', async () => {
    const id = v7(),
      other = v7();
    await admin.query(
      "insert into purchase_photo(id,org_id,object_key,expires_at,keep,ready) values ($1,$2,$1::uuid::text,now()-interval '1 day',false,true),($3,$2,$3::uuid::text,now()-interval '1 day',true,true)",
      [id, a.orgId, other],
    );
    const called: string[] = [];
    await expect(
      system.expirePhoto(async () => {
        throw new Error('offline');
      }),
    ).rejects.toThrow('offline');
    await system.expirePhoto(async (_org, key) => {
      called.push(key);
    });
    expect(called).toEqual([id]);
    expect(await system.expirePhoto(async () => {})).toBe(false);
  });
  it('preserves a legacy ping as an invisible deduplication receipt on replay', async () => {
    expect(await db.recordPing(oldOrg, legacyKey, a.userId)).toBe(false);
    await db.withTenant(a, async (tx) => {
      expect(
        (
          await tx.execute(
            sql`SELECT 1 FROM job_execution WHERE idempotency_key=${digest}`,
          )
        ).rowCount,
      ).toBe(0);
    });
    const legacy = await admin.query(
      'SELECT org_id,created_at FROM job_execution WHERE idempotency_key=$1',
      [digest],
    );
    expect(legacy.rows).toEqual([
      { org_id: null, created_at: new Date('2026-01-02T00:00:00Z') },
    ]);
  });

  it('lists a user’s organizations without granting membership-only writes or leaking profiles', async () => {
    const peer = await postgres.seedOrganization();
    await admin.query(memberInsert(peer.orgId, a.userId, 'viewer'));
    try {
      const read = await db.withUser({ userId: a.userId }, (tx) =>
        tx.execute(sql`SELECT id FROM organization`),
      );
      expect(read.rows.map((row) => row.id).sort()).toEqual(
        [a.orgId, peer.orgId].sort(),
      );
      await db.withTenant(a, async (tx) => {
        const writes = await tx.execute(
          sql`UPDATE organization SET name='Edited' WHERE id=${peer.orgId}`,
        );
        expect(writes.rowCount).toBe(0);
        const users = await tx.execute(sql`SELECT id FROM app_user`);
        expect(users.rows).toEqual([{ id: a.userId }]);
        const profiles = await tx.execute(
          sql`SELECT * FROM app_org_member_profiles(${a.orgId})`,
        );
        expect(profiles.rows).toHaveLength(1);
        expect(Object.keys(profiles.rows[0] ?? {}).sort()).toEqual([
          'email',
          'full_name',
          'id',
        ]);
        expect(
          (
            await tx.execute(
              sql`SELECT * FROM app_org_member_profiles(${b.orgId})`,
            )
          ).rowCount,
        ).toBe(0);
      });
      await db.withTenant(
        { orgId: peer.orgId, userId: a.userId },
        async (tx) => {
          const direct = await tx.execute(sql`SELECT id FROM app_user`);
          expect(direct.rows).toEqual([{ id: a.userId }]);
          const joined = await tx.execute(
            sql`SELECT id FROM app_org_member_profiles(${peer.orgId})`,
          );
          expect(joined.rows.map((row) => row.id).sort()).toEqual(
            [a.userId, peer.userId].sort(),
          );
        },
      );
      // A current org with an unrelated user must not expose restricted profile columns.
      await db.withTenant({ orgId: b.orgId, userId: a.userId }, async (tx) => {
        expect(
          (
            await tx.execute(
              sql`SELECT * FROM app_org_member_profiles(${b.orgId})`,
            )
          ).rowCount,
        ).toBe(0);
      });
    } finally {
      await admin.query(
        'DELETE FROM org_member WHERE org_id=$1 AND user_id=$2',
        [peer.orgId, a.userId],
      );
    }
  });

  it('rejects unscoped queries and releases transaction-local settings on rollback and commit', async () => {
    await expect(db.execute(sql`SELECT 1`)).rejects.toMatchObject({
      code: 'TENANT_CONTEXT_REQUIRED',
    });
    await expect(
      db.withTenant(a, async (tx) => {
        expect(
          (await tx.execute(sql`SELECT current_setting('app.org_id') AS org`))
            .rows[0]?.org,
        ).toBe(a.orgId);
        throw new Error('intentional rollback');
      }),
    ).rejects.toThrow('intentional rollback');
    const saved = await db.withTenant(b, async (tx) => {
      expect(
        (await db.execute(sql`SELECT current_setting('app.org_id') AS org`))
          .rows[0]?.org,
      ).toBe(b.orgId);
      return tx;
    });
    await expect(async () => saved.execute(sql`SELECT 1`)).rejects.toThrow(
      'TENANT_CONTEXT_REQUIRED',
    );
    await db.withUser({ userId: a.userId }, async (tx) => {
      const result = await tx.execute(
        sql`SELECT NULLIF(current_setting('app.org_id',true),'') AS org`,
      );
      expect(result.rows).toEqual([{ org: null }]);
    });
  });

  it('reports a rollback when a caller catches a database error inside its transaction', async () => {
    await expect(
      db.withTenant(a, async (tx) => {
        await tx.execute(
          sql`UPDATE organization SET name='Uncommitted' WHERE id=${a.orgId}`,
        );
        await expect(tx.execute(sql`SELECT 1 / 0`)).rejects.toThrow();
      }),
    ).rejects.toThrow('TRANSACTION_ROLLED_BACK');
    expect(
      (
        await admin.query('SELECT name FROM organization WHERE id=$1', [
          a.orgId,
        ])
      ).rows,
    ).toEqual([{ name: 'Test organization' }]);
  });

  it('uses the bypass role only for reasoned system transactions and rejects swapped role credentials', async () => {
    const writes = vi.spyOn(process.stdout, 'write');
    try {
      const rows = await system.withSystem(
        { reason: 'scheduler.fan_out' },
        (tx) =>
          tx.execute(sql`SELECT current_user AS role,id FROM organization`),
      );
      expect(rows.rows).toEqual(
        expect.arrayContaining([
          { role: 'mba_system', id: a.orgId },
          { role: 'mba_system', id: b.orgId },
        ]),
      );
      expect(writes).toHaveBeenCalledWith(
        expect.stringContaining('scheduler.fan_out'),
      );
    } finally {
      writes.mockRestore();
    }
    const reversed = createSystemDatabase(postgres.appUrl);
    try {
      await expect(
        reversed.withSystem({ reason: 'usage.roll_up' }, (tx) =>
          tx.execute(sql`SELECT 1`),
        ),
      ).rejects.toThrow('UNSAFE_DATABASE_ROLE');
    } finally {
      await reversed.close();
    }
    const unsafe = createDatabase(postgres.systemUrl);
    try {
      await expect(
        unsafe.withTenant(a, (tx) => tx.execute(sql`SELECT 1`)),
      ).rejects.toThrow('UNSAFE_DATABASE_ROLE');
    } finally {
      await unsafe.close();
    }
  });

  it('marks expired grants once and leaves other grants alone', async () => {
    await admin.query(
      "update shop_entitlement set starts_at=now()-interval '1 day',ends_at=now()-interval '1 hour' where org_id=$1",
      [a.orgId],
    );
    expect(await system.expireGrants()).toBe(1);
    expect(await system.expireGrants()).toBe(0);
  });
  it('commits and rolls back an audit entry with its business transaction', async () => {
    const entry = {
      orgId: a.orgId,
      actorType: 'user' as const,
      actorUserId: a.userId,
      action: 'organization.update',
      targetType: 'organization',
      targetId: a.orgId,
      summary: { fields: ['name'] },
      requestId: v7(),
    };
    await expect(
      db.withTenant(a, async (tx) => {
        await tx.execute(
          sql`UPDATE organization SET name='Rollback' WHERE id=${a.orgId}`,
        );
        await writeAudit(tx, entry);
        throw new Error('cancel');
      }),
    ).rejects.toThrow('cancel');
    expect(
      (
        await admin.query('SELECT 1 FROM audit_log WHERE request_id=$1', [
          entry.requestId,
        ])
      ).rowCount,
    ).toBe(0);
    expect(
      (
        await admin.query('SELECT name FROM organization WHERE id=$1', [
          a.orgId,
        ])
      ).rows,
    ).toEqual([{ name: 'Test organization' }]);
    const auditId = await db.withTenant(a, (tx) => writeAudit(tx, entry));
    expect(auditId[14]).toBe('7');
    expect(
      (
        await admin.query('SELECT id FROM audit_log WHERE request_id=$1', [
          entry.requestId,
        ])
      ).rows,
    ).toEqual([{ id: auditId }]);
  });

  it('checks the owner invariant at commit for first insertion, removal, and transfer', async () => {
    const actor = await postgres.seedOrganization();
    const id = v7();
    await expect(
      admin.query(orgInsert(id, actor.userId)),
    ).rejects.toMatchObject({ message: 'ORG_LAST_OWNER' });
    for (const statement of [
      "UPDATE org_member SET role='viewer'",
      'DELETE FROM org_member',
    ]) {
      const client = await app.connect();
      try {
        await client.query('BEGIN');
        await client.query(
          "SELECT set_config('app.org_id',$1,true), set_config('app.user_id',$2,true)",
          [actor.orgId, actor.userId],
        );
        expect(
          (await client.query(statement + ' WHERE org_id=$1', [actor.orgId]))
            .rowCount,
        ).toBe(1);
        await expect(client.query('COMMIT')).rejects.toMatchObject({
          message: 'ORG_LAST_OWNER',
        });
      } finally {
        await client.query('ROLLBACK');
        client.release();
      }
    }
    const next = makeUser();
    await admin.query(userInsert(next.id));
    await db.withTenant(actor, async (tx) => {
      await tx.execute(
        sql`UPDATE org_member SET role='viewer' WHERE org_id=${actor.orgId}`,
      );
      await tx.execute(
        sql`INSERT INTO org_member (org_id,user_id,role,created_by,updated_by) VALUES (${actor.orgId},${next.id},'owner',${actor.userId},${actor.userId})`,
      );
    });
    expect(
      (
        await admin.query(
          "SELECT user_id FROM org_member WHERE org_id=$1 AND role='owner'",
          [actor.orgId],
        )
      ).rows,
    ).toEqual([{ user_id: next.id }]);
  });

  it('prevents concurrent transactions from removing both remaining owners', async () => {
    const actor = await postgres.seedOrganization();
    const second = makeUser();
    await admin.query(userInsert(second.id));
    await admin.query(memberInsert(actor.orgId, second.id, 'owner'));
    const clients = await Promise.all([app.connect(), app.connect()]);
    try {
      await Promise.all(
        clients.map(async (client) => {
          await client.query('BEGIN');
          await client.query(
            "SELECT set_config('app.org_id',$1,true),set_config('app.user_id',$2,true)",
            [actor.orgId, actor.userId],
          );
        }),
      );
      const ids = [actor.userId, second.id];
      const results = await Promise.allSettled(
        clients.map(async (client, i) => {
          const changed = await client.query(
            "UPDATE org_member SET role='viewer' WHERE org_id=$1 AND user_id=$2",
            [actor.orgId, ids[i]],
          );
          expect(changed.rowCount).toBe(1);
          await client.query('COMMIT');
        }),
      );
      expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
      expect(
        (
          await admin.query(
            "SELECT 1 FROM org_member WHERE org_id=$1 AND role='owner'",
            [actor.orgId],
          )
        ).rowCount,
      ).toBe(1);
    } finally {
      await Promise.all(
        clients.map(async (client) => {
          try {
            await client.query('ROLLBACK');
          } finally {
            client.release();
          }
        }),
      );
    }
  });

  it('blocks moving an existing member into a different org', async () => {
    await expect(
      inRolledBackScope(app, a, (client) =>
        client.query('UPDATE org_member SET org_id = $1 WHERE org_id = $2', [
          b.orgId,
          a.orgId,
        ]),
      ),
    ).rejects.toMatchObject({ code: '42501' });
  });
});
