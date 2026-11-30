import {
  ChangeMessageVisibilityCommand,
  DeleteMessageCommand,
  SQSClient,
} from '@aws-sdk/client-sqs';
import { makePingMessage, mockSqs } from '@mba/testing';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { consumeMessage } from '../src/consume';
import { deferDelivery } from '../src/retry';

describe('SQS acknowledgements', () => {
  const sqs = new SQSClient({ region: 'ap-south-1' });
  const url = 'https://example.invalid/queue';
  const stub = mockSqs();
  afterEach(() => stub.reset());

  it('requests a bounded exponential delay using the receipt from the current delivery', async () => {
    stub.on(ChangeMessageVisibilityCommand).resolves({});
    for (const count of ['1', '2', '12']) {
      await deferDelivery(sqs, url, {
        ReceiptHandle: 'current',
        Attributes: { ApproximateReceiveCount: count },
      });
    }
    expect(
      stub
        .commandCalls(ChangeMessageVisibilityCommand)
        .map((call) => call.args[0].input),
    ).toEqual(
      [30, 60, 900].map((VisibilityTimeout) => ({
        QueueUrl: url,
        ReceiptHandle: 'current',
        VisibilityTimeout,
      })),
    );
  });

  it('leaves malformed deliveries for redrive', async () => {
    const record = vi.fn<() => Promise<boolean>>();
    await expect(
      consumeMessage(sqs, url, record, { ReceiptHandle: 'a', Body: '{}' }),
    ).rejects.toThrow();
    expect(record).not.toHaveBeenCalled();
    expect(stub.calls()).toHaveLength(0);
  });

  it('leaves a delivery on the queue if the database write fails', async () => {
    const record = vi
      .fn<() => Promise<boolean>>()
      .mockRejectedValue(new Error('connection lost'));
    await expect(
      consumeMessage(sqs, url, record, {
        ReceiptHandle: 'a',
        Body: JSON.stringify(makePingMessage()),
      }),
    ).rejects.toThrow('connection lost');
    expect(stub.commandCalls(DeleteMessageCommand)).toHaveLength(0);
  });
});
