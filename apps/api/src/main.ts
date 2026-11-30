import { loadApiConfig } from '@mba/config';
import { createDatabase } from '@mba/db';

import { createApplication } from './application';
import { createLogger } from './logging';

async function main() {
  // Fail before creating resources, and print only the validated configuration error.
  const config = loadApiConfig();
  const logger = createLogger(config.logLevel);
  const database = createDatabase(config.databaseUrl);
  try {
    const app = await createApplication(database, logger);
    app
      .getHttpAdapter()
      .getInstance()
      .addHook('onClose', () => database.close());
    app.enableShutdownHooks();
    await app.listen(config.port, '0.0.0.0');
    logger.info({ port: config.port }, 'API listening');
  } catch {
    await database.close();
    throw new Error('API startup failed');
  }
}

main().catch((error: unknown) => {
  process.stderr.write(
    `${error instanceof Error ? error.message : 'API startup failed'}\n`,
  );
  process.exitCode = 1;
});
