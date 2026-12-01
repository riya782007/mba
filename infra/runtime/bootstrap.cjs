// Run only in the release task. Load pg from the deployed database package's dependency graph.
const { createRequire } = require('node:module');
const { Client } = createRequire(require.resolve('@mba/db'))('pg');
const fs = require('node:fs');
const roles = ['mba_migrator', 'mba_app', 'mba_system'];
async function bootstrap() {
  const db = new Client({
    ssl: {
      rejectUnauthorized: true,
      ca: fs.readFileSync('/app/infra/runtime/rds-ca.pem'),
    },
  });
  await db.connect();
  try {
    await db.query('BEGIN');
    await db.query(
      "SELECT pg_advisory_xact_lock(hashtext('mba.bootstrap.roles'))",
    );
    await db.query('CREATE EXTENSION IF NOT EXISTS vector');
    for (const role of roles) {
      const existing = await db.query(
        'SELECT 1 FROM pg_roles WHERE rolname = $1',
        [role],
      );
      if (!existing.rowCount) {
        // PostgreSQL quotes the generated password as a literal before utility-DDL execution.
        const password = process.env[role.toUpperCase() + '_PASSWORD'];
        if (!password) throw new Error('Role credential missing');
        const statement = await db.query(
          "SELECT format('CREATE ROLE %I LOGIN PASSWORD %L', $1::text, $2::text) AS ddl",
          [role, password],
        );
        await db.query(statement.rows[0].ddl);
      }
    }
    // The bootstrap principal must be authorized to set BYPASSRLS on this engine.
    // An existing operator-provisioned system role also satisfies this check.
    const system = await db.query(
      "SELECT rolbypassrls FROM pg_roles WHERE rolname = 'mba_system'",
    );
    if (!system.rows[0].rolbypassrls)
      await db.query('ALTER ROLE mba_system BYPASSRLS');
    await db.query('CREATE EXTENSION IF NOT EXISTS citext');
    await db.query('CREATE EXTENSION IF NOT EXISTS pgcrypto');
    await db.query('REVOKE CREATE ON SCHEMA public FROM PUBLIC');
    await db.query('GRANT USAGE, CREATE ON SCHEMA public TO mba_migrator');
    await db.query('GRANT CREATE ON DATABASE mba TO mba_migrator');
    await db.query('GRANT USAGE ON SCHEMA public TO mba_app');
    // The migrator applies table-specific grants and forced RLS in the same SQL migration.
    await db.query('COMMIT');
  } finally {
    await db.end();
  }
}
bootstrap().catch(() => {
  console.error('Database role bootstrap failed');
  process.exitCode = 1;
});
