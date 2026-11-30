import { createDatabase } from '@mba/db';
import { startPostgres } from '@mba/testing';
import { expect, it } from 'vitest';

import { createApplication } from '../src/application';
import { createLogger } from '../src/logging';

it('reports ready only while PostgreSQL is reachable', async () => {
  const postgres = await startPostgres();
  const database = createDatabase(postgres.connectionString);
  let stopped = false;
  try {
    const app = await createApplication(database, createLogger('silent'));
    try {
      await app.init();
      const ready = await app.inject({ method: 'GET', url: '/v1/ready' });
      expect(ready.statusCode).toBe(200);
      expect(ready.json()).toEqual({ status: 'ok' });
      await postgres.stop();
      stopped = true;
      const unavailable = await app.inject({ method: 'GET', url: '/v1/ready' });
      expect(unavailable.statusCode).toBe(503);
      expect(unavailable.json()).toMatchObject({
        code: 'DB_UNAVAILABLE',
        status: 503,
      });
    } finally {
      await app.close();
    }
  } finally {
    await database.close();
    if (!stopped) await postgres.stop();
  }
}, 180000);
