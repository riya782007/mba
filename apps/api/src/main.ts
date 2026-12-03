import { loadApiConfig } from '@mba/config';
import { createDatabase } from '@mba/db';

import { createAccessVerifier } from './access-token';
import { createApplication } from './application';
import { createCognitoProvider } from './cognito-account';
import { createLogger } from './logging';

async function main() {
  // Fail before creating resources, and print only the validated configuration error.
  const config = loadApiConfig();
  const logger = createLogger(config.logLevel);
  const database = createDatabase(config.databaseUrl);
  const pool = config.cognito;
  const auth = pool
    ? {
        accounts: database.accounts,
        verifier: createAccessVerifier(pool.userPoolId, pool.clientId),
        provider: createCognitoProvider(pool.userPoolId.split('_')[0] ?? ''),
      }
    : null;
  try {
    const app = await createApplication(database, logger, [], auth);
    app
      .getHttpAdapter()
      .getInstance()
      .addHook('onClose', () => {
        auth?.provider.close();
        return database.close();
      });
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
