import { describe, expect, it } from 'vitest';

import { loadApiConfig, loadWorkerConfig } from '../src';

const databaseUrl = 'postgresql://localhost/mba';

describe('runtime configuration', () => {
  it('validates API settings and supplies development defaults', () => {
    expect(loadApiConfig({ DATABASE_URL: databaseUrl })).toEqual({
      databaseUrl,
      port: 3001,
      logLevel: 'info',
    });
  });
  it('rejects invalid protocols and invalid ports without echoing inputs', () => {
    expect(() =>
      loadApiConfig({ DATABASE_URL: 'file:///private', API_PORT: '-2' }),
    ).toThrow(
      /^Invalid or missing environment variables: DATABASE_URL, API_PORT$/,
    );
  });
  it('names all missing worker settings', () => {
    expect(() => loadWorkerConfig({})).toThrow(/DATABASE_URL, QUEUE_URL/);
  });
  it('rejects a loopback queue without explicit emulator configuration', () => {
    expect(() =>
      loadWorkerConfig({
        DATABASE_URL: databaseUrl,
        QUEUE_URL: 'http://localhost:4566/q',
      }),
    ).toThrow(/SQS_ENDPOINT/);
  });

  it('rejects mismatched emulator and queue origins', () => {
    expect(() =>
      loadWorkerConfig({
        DATABASE_URL: databaseUrl,
        QUEUE_URL: 'https://sqs.ap-south-1.amazonaws.com/q',
        SQS_ENDPOINT: 'http://localhost:4566',
      }),
    ).toThrow(/loopback origin/);
  });

  it('accepts the local SQS endpoint and defaults to Mumbai', () => {
    const endpoint = 'http://localhost:4566';
    const queueUrl = endpoint + '/000000000000/ingestion';
    expect(
      loadWorkerConfig({
        DATABASE_URL: databaseUrl,
        QUEUE_URL: queueUrl,
        SQS_ENDPOINT: endpoint,
      }),
    ).toEqual({
      databaseUrl,
      queueUrl,
      sqsEndpoint: endpoint,
      region: 'ap-south-1',
    });
  });
});
