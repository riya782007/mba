import { rm, writeFile } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';

import { ReceiveMessageCommand, SQSClient } from '@aws-sdk/client-sqs';
import { loadWorkerConfig } from '@mba/config';
import { createDatabase } from '@mba/db';
import pino from 'pino';

import { consumeMessage } from './consume';
import { heartbeatFile } from './heartbeat';
import { deferDelivery } from './retry';

const log = pino({ name: 'worker' });

async function main(): Promise<void> {
  const config = loadWorkerConfig();
  const db = createDatabase(config.databaseUrl);
  const sqs = new SQSClient({
    region: config.region,
    ...(config.sqsEndpoint && { endpoint: config.sqsEndpoint }),
  });
  const stop = new AbortController();
  const shutdown = () => stop.abort();
  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);
  try {
    await rm(heartbeatFile, { force: true });
    await db.ping();
    while (!stop.signal.aborted) {
      try {
        // https://docs.aws.amazon.com/AWSSimpleQueueService/latest/APIReference/API_ReceiveMessage.html
        const result = await sqs.send(
          new ReceiveMessageCommand({
            QueueUrl: config.queueUrl,
            WaitTimeSeconds: 20,
            MaxNumberOfMessages: 1,
            MessageSystemAttributeNames: ['ApproximateReceiveCount'],
          }),
          { abortSignal: stop.signal },
        );
        await writeFile(heartbeatFile, '', { mode: 0o600 });
        for (const message of result.Messages ?? []) {
          try {
            const outcome = await consumeMessage(
              sqs,
              config.queueUrl,
              db.recordPing,
              message,
            );
            log.info({ outcome }, 'Ping acknowledged');
          } catch {
            // SQS retries after the visibility timeout and redrives after maxReceiveCount.
            // Neither payloads nor SDK errors are safe to include in logs.
            log.warn('Ping processing failed; delivery left on queue');
            await deferDelivery(sqs, config.queueUrl, message).catch(() => {
              log.warn('Using queue visibility timeout for retry');
            });
          }
        }
      } catch {
        if (!stop.signal.aborted) {
          log.warn('Queue poll failed');
          await delay(1000);
        }
      }
    }
  } finally {
    process.off('SIGINT', shutdown);
    process.off('SIGTERM', shutdown);
    sqs.destroy();
    await db.close();
  }
}

main().catch((error: unknown) => {
  // Allowlist configuration key names when reporting a startup failure.
  const keys = [
    'DATABASE_URL',
    'QUEUE_URL',
    'AWS_REGION',
    'SQS_ENDPOINT',
  ].filter((key) => error instanceof Error && error.message.includes(key));
  log.error(
    { keys },
    'Worker startup failed; verify configuration and database connectivity',
  );
  process.exitCode = 1;
});
