import { z } from 'zod';

import { migrateDatabase } from './migrations';

async function main(): Promise<void> {
  const url = z
    .url({ protocol: /^postgres(ql)?$/ })
    .safeParse(process.env.MIGRATION_DATABASE_URL ?? process.env.DATABASE_URL);
  if (!url.success)
    throw new Error(
      'Set MIGRATION_DATABASE_URL or DATABASE_URL to a PostgreSQL connection URI',
    );
  await migrateDatabase(url.data);
  process.stdout.write('Database migrations complete\n');
}

main().catch((error: unknown) => {
  // Database drivers can include credential-bearing configuration in errors.
  const code =
    error instanceof Error && 'code' in error && typeof error.code === 'string'
      ? error.code
      : undefined;
  process.stderr.write(
    `Migration failed. Check MIGRATION_DATABASE_URL, connectivity and database grants${code ? ' (' + code + ')' : ''}.\n`,
  );
  process.exitCode = 1;
});
