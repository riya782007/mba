import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';

import { problemDetailsSchema } from '@mba/contracts';
import { Body, Controller, Get, Post } from '@nestjs/common';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';

import { createApplication } from '../src/application';
import { ZodValidationPipe } from '../src/errors';
import { createLogger } from '../src/logging';

@Controller('probe-test')
class FailureController {
  @Get()
  crash() {
    throw new Error('Internal details that must never be returned');
  }

  @Post()
  validate(
    @Body(new ZodValidationPipe(z.object({ value: z.boolean() })))
    input: {
      value: boolean;
    },
  ) {
    return input;
  }
}

describe('HTTP probes and the exception boundary', () => {
  const ping = vi.fn<() => Promise<void>>();
  let app: Awaited<ReturnType<typeof createApplication>>;
  beforeAll(async () => {
    app = await createApplication({ ping }, createLogger('silent'), [
      FailureController,
    ]);
    await app.init();
  });
  afterAll(async () => {
    await app.close();
  });

  it('serves liveness without a database connection and echoes the caller request ID', async () => {
    const id = randomUUID();
    const res = await app.inject({
      method: 'GET',
      url: '/v1/health',
      headers: { 'x-request-id': id },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ status: 'ok' });
    expect(res.headers['x-request-id']).toBe(id);
    expect(ping).not.toHaveBeenCalled();
  });

  it('returns DB_UNAVAILABLE when the probe fails and recovers on the next success', async () => {
    ping.mockRejectedValueOnce(new Error('Private connection string'));
    const failed = await app.inject({ method: 'GET', url: '/v1/ready' });
    expect(failed.statusCode).toBe(503);
    expect(problemDetailsSchema.parse(failed.json())).toMatchObject({
      code: 'DB_UNAVAILABLE',
      status: 503,
    });
    expect(failed.body).not.toContain('Private connection string');
    ping.mockResolvedValueOnce(undefined);
    const recovered = await app.inject({ method: 'GET', url: '/v1/ready' });
    expect(recovered.statusCode).toBe(200);
    expect(recovered.json()).toEqual({ status: 'ok' });
  });

  it('returns only RFC 9457 fields for an unexpected exception', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/v1/probe-test',
      headers: { 'x-request-id': 'untrusted text' },
    });
    expect(res.statusCode).toBe(500);
    expect(res.headers['content-type']).toContain('application/problem+json');
    const problem = problemDetailsSchema.parse(res.json());
    expect(problem).toEqual({
      status: 500,
      type: 'about:blank',
      code: 'INTERNAL_ERROR',
      title: 'Internal Server Error',
      requestId: res.headers['x-request-id'],
    });
    expect(z.uuid().safeParse(problem.requestId).success).toBe(true);
    expect(res.body).not.toContain('Internal details');
  });

  it('rejects an invalid body with a stable validation code', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/v1/probe-test',
      payload: { value: 1 },
    });
    expect(res.statusCode).toBe(400);
    expect(problemDetailsSchema.parse(res.json()).code).toBe('INVALID_REQUEST');
  });
});

it('redacts user email and authentication headers in an emitted JSON log', () => {
  let line = '';
  const logger = createLogger('info', {
    write: (message: string) => {
      line += message;
    },
  });
  logger.info({
    user: { email: 'a@b.com' },
    req: { headers: { authorization: 'test-value' } },
  });
  expect(JSON.parse(line)).toMatchObject({
    user: { email: '[REDACTED]' },
    req: { headers: { authorization: '[REDACTED]' } },
  });
  expect(line).not.toContain('a@b.com');
  expect(line).not.toContain('test-value');
});

it('exits before listening when required settings are missing', () => {
  const env = { ...process.env };
  delete env.DATABASE_URL;
  const processResult = spawnSync(
    process.execPath,
    ['--import', 'tsx', 'src/main.ts'],
    { env, encoding: 'utf8', timeout: 15000 },
  );
  expect(processResult.status).toBe(1);
  expect(processResult.stderr).toMatch(
    /Invalid or missing environment variables: DATABASE_URL/,
  );
}, 20_000);
