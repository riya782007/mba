import { constants, copyFileSync } from 'node:fs';

// The documented Compose workflow can run on the first checkout. Deployments
// supply their own connection details and run migrations in the release task.
if (
  process.env.NODE_ENV !== 'production' &&
  !process.env.DATABASE_URL &&
  !process.env.MIGRATION_DATABASE_URL
) {
  for (const directory of ['../../', '../../apps/worker/']) {
    try {
      copyFileSync(
        new URL(directory + '.env.example', import.meta.url),
        new URL(directory + '.env', import.meta.url),
        constants.COPYFILE_EXCL,
      );
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
    }
  }
}
