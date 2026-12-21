import { rm, writeFile } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';

import { ReceiveMessageCommand } from '@aws-sdk/client-sqs';
import { loadWorkerConfig } from '@mba/config';
import { createDatabase } from '@mba/db';
import pino from 'pino';

import { createDeletionReconciler } from './account-deletion';
import { consumeMessage } from './consume';
import { pollReports } from './daily-reports';
import { heartbeatFile } from './heartbeat';
import { createQueueClient } from './queue-client';
import { deferDelivery } from './retry';
import { pollDomains } from './website-domains';
const log = pino({ name: 'worker' });

async function main(): Promise<void> {
  const config = loadWorkerConfig();
  const db = createDatabase(config.databaseUrl);
  const sqs = createQueueClient(config);
  const reconciler = config.accountDeletion
    ? createDeletionReconciler(
        config.accountDeletion.poolId,
        config.accountDeletion.systemUrl,
      )
    : undefined;
  const stop = new AbortController();
  const shutdown = () => stop.abort();
  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);
  // Keep directory retries independent of SQS traffic and queue health.
  async function reconcileUntilStopped() {
    if (!reconciler) return;
    while (!stop.signal.aborted) {
      try {
        await reconciler.run(stop.signal);
      } catch {
        log.warn('Account deletion reconciliation deferred');
      }
      if (!stop.signal.aborted) {
        await delay(30_000, undefined, { signal: stop.signal }).catch(
          () => undefined,
        );
      }
    }
  }
  const reconciliation = Promise.all([
    reconcileUntilStopped(),
    pollDomains(stop.signal),
    pollReports(db, sqs, config.region, stop.signal, () =>
      log.warn(
        'Scheduled ERP export deferred. Check report queue and bucket configuration.',
      ),
    ),
  ]);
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
    stop.abort();
    await reconciliation;
    await reconciler?.close();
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
