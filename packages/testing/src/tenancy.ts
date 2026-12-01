import assert from 'node:assert/strict';

import type { Pool, PoolClient, QueryConfig } from 'pg';

type Actor = { orgId: string; userId: string };
interface LeakFixture {
  pool: Pool;
  a: Actor;
  b: Actor;
  /** Fixed identifying column whose A and B values each match at least one existing row. */
  keyColumn: string;
  keyA: string;
  keyB: string;
  updateColumn: string;
  /** An otherwise valid INSERT attributed to B, submitted with A's context. */
  insertForB: QueryConfig;
  insertOnly?: boolean;
}

function identifier(name: string): string {
  if (!/^[a-z_][a-z_0-9]*$/.test(name))
    throw new Error('Invalid database identifier');
  return '"' + name + '"';
}

export async function inRolledBackScope<T>(
  pool: Pool,
  actor: Actor | null,
  work: (client: PoolClient) => Promise<T>,
): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    if (actor) {
      await client.query(
        "SELECT set_config('app.org_id',$1,true), set_config('app.user_id',$2,true)",
        [actor.orgId, actor.userId],
      );
    }
    return await work(client);
  } finally {
    try {
      await client.query('ROLLBACK');
    } finally {
      client.release();
    }
  }
}

/** Probes the live table via the application login. Each mutation is rolled back separately. */
export async function expectNoCrossTenantAccess(
  tableName: string,
  factory: () => Promise<LeakFixture> | LeakFixture,
) {
  const fixture = await factory();
  const { pool, a, b, keyA, keyB } = fixture;
  const table = identifier(tableName);
  const key = identifier(fixture.keyColumn);
  const column = identifier(fixture.updateColumn);
  const count = async (actor: Actor | null, value: string) =>
    inRolledBackScope(
      pool,
      actor,
      async (client) =>
        (
          await client.query(`SELECT 1 FROM ${table} WHERE ${key} = $1`, [
            value,
          ])
        ).rowCount ?? 0,
    );
  assert.ok(
    await count(a, keyA),
    `${tableName}: A cannot read its own fixture`,
  );
  assert.ok(
    await count(b, keyB),
    `${tableName}: B cannot read its own fixture`,
  );
  assert.equal(await count(a, keyB), 0, `${tableName}: A can read B`);
  assert.equal(await count(b, keyA), 0, `${tableName}: B can read A`);
  await inRolledBackScope(pool, null, async (client) => {
    assert.equal(
      (await client.query(`SELECT 1 FROM ${table} LIMIT 1`)).rowCount,
      0,
      `${tableName}: visible without context`,
    );
  });
  for (const statement of [
    `UPDATE ${table} SET ${column} = ${column}`,
    `DELETE FROM ${table}`,
  ]) {
    const mutate = (value: string) =>
      inRolledBackScope(
        pool,
        a,
        async (client) =>
          (await client.query(`${statement} WHERE ${key} = $1`, [value]))
            .rowCount,
      );
    if (fixture.insertOnly) {
      await assert.rejects(mutate(keyA), { code: '42501' });
      await assert.rejects(mutate(keyB), { code: '42501' });
    } else {
      assert.equal(await mutate(keyB), 0, `${tableName}: A mutated a row in B`);
    }
  }
  await assert.rejects(
    inRolledBackScope(pool, a, (client) => client.query(fixture.insertForB)),
    { code: '42501' },
  );
}
