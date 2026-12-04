import type { IncomingMessage, ServerResponse } from 'node:http';

import { loadApiConfig } from '@mba/config';
import { createDatabase } from '@mba/db';

import { createAccessVerifier } from './access-token';
import { createApplication } from './application';
import { createCognitoProvider } from './cognito-account';
import { createLogger } from './logging';

type Server = { emit(event: 'request', ...args: unknown[]): boolean };

let ready: Promise<Server> | undefined;

/**
 * Builds the same application as `main.ts`, without binding a port, for a
 * function runtime (Vercel Fluid compute). One instance and one connection pool
 * are reused across invocations on the same instance.
 */
async function build(): Promise<Server> {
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
    await app.init();
    const fastify = app.getHttpAdapter().getInstance();
    await fastify.ready();
    return fastify.server as Server;
  } catch (error) {
    await database.close();
    throw error;
  }
}

export async function handle(
  request: IncomingMessage,
  response: ServerResponse,
): Promise<void> {
  ready ??= build().catch((error: unknown) => {
    // Retry on the next request instead of caching a failed start. Log the
    // cause with any connection strings removed; config errors name keys only.
    const detail =
      error instanceof Error
        ? `${error.name}: ${error.message}`.replace(/\w+:\/\/\S+/g, '[url]')
        : 'unknown error';
    process.stderr.write(`API startup failed: ${detail}\n`);
    ready = undefined;
    throw error;
  });
  let server: Server;
  try {
    server = await ready;
  } catch {
    response.statusCode = 503;
    response.setHeader('content-type', 'application/problem+json');
    response.end(
      JSON.stringify({
        type: 'about:blank',
        title: 'Service unavailable',
        status: 503,
        code: 'API_UNAVAILABLE',
      }),
    );
    return;
  }
  server.emit('request', request, response);
}
