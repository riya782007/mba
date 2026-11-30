import { constants, copyFileSync } from 'node:fs';

// The documented Compose workflow can run on the first checkout. Deployments
// supply their own connection details and run migrations in the release task.
if (
  process.env.NODE_ENV !== 'production' &&
  !process.env.DATABASE_URL &&
  !process.env.MIGRATION_DATABASE_URL
) {
  try {
    copyFileSync(
      new URL('../../.env.example', import.meta.url),
      new URL('../../.env', import.meta.url),
      constants.COPYFILE_EXCL,
    );
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
  }
}
