import { DeleteMessageCommand, SQSClient } from '@aws-sdk/client-sqs';
import { createDatabase, migrateDatabase } from '@mba/db';
import { makePingMessage, mockSqs, startPostgres } from '@mba/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { consumeMessage } from '../src/consume';

describe('ping redelivery with PostgreSQL', () => {
  let postgres: Awaited<ReturnType<typeof startPostgres>>;
  let database: ReturnType<typeof createDatabase>;
  const sqs = new SQSClient({ region: 'ap-south-1' });
  const queueUrl = 'https://example.invalid/queue';
  const stub = mockSqs();

  beforeAll(async () => {
    postgres = await startPostgres();
    await migrateDatabase(postgres.migratorUrl);
    // A repeated deployment must preserve the receipt table.
    await migrateDatabase(postgres.migratorUrl);
    database = createDatabase(postgres.appUrl);
  }, 180_000);

  afterAll(async () => {
    stub.restore();
    sqs.destroy();
    if (database) await database.close();
    if (postgres) await postgres.stop();
  });

  async function tenantPing() {
    const { orgId, userId } = await postgres.seedOrganization();
    return { ...makePingMessage(), orgId, requestedBy: userId };
  }

  it('commits one ping for concurrent deliveries and acknowledges both', async () => {
    stub.reset();
    stub.on(DeleteMessageCommand).resolves({});
    const Body = JSON.stringify(await tenantPing());
    const handles = ['first', 'second'];
    const outcomes = await Promise.all(
      handles.map((ReceiptHandle) =>
        consumeMessage(sqs, queueUrl, database.recordPing, {
          Body,
          ReceiptHandle,
        }),
      ),
    );
    expect(outcomes.sort()).toEqual(['duplicate', 'processed']);
    expect(
      stub
        .commandCalls(DeleteMessageCommand)
        .map((call) => call.args[0].input.ReceiptHandle)
        .sort(),
    ).toEqual(handles);
  });

  it('acknowledges a duplicate after losing the first delete response', async () => {
    stub.reset();
    stub
      .on(DeleteMessageCommand)
      .rejectsOnce(new Error('acknowledgement failed'))
      .resolves({});
    const Body = JSON.stringify(await tenantPing());
    await expect(
      consumeMessage(sqs, queueUrl, database.recordPing, {
        Body,
        ReceiptHandle: 'old',
      }),
    ).rejects.toThrow('acknowledgement failed');
    await expect(
      consumeMessage(sqs, queueUrl, database.recordPing, {
        Body,
        ReceiptHandle: 'new',
      }),
    ).resolves.toBe('duplicate');
  });

  it('allows different organizations to reuse the same idempotency key', async () => {
    const first = await tenantPing();
    const second = await tenantPing();
    expect(
      await database.recordPing(
        first.orgId,
        first.idempotencyKey,
        first.requestedBy,
      ),
    ).toBe(true);
    expect(
      await database.recordPing(
        second.orgId,
        first.idempotencyKey,
        second.requestedBy,
      ),
    ).toBe(true);
  });
});
