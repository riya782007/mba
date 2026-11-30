import { DeleteMessageCommand, SQSClient } from '@aws-sdk/client-sqs';
import { makePingMessage, mockSqs } from '@mba/testing';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { consumeMessage } from '../src/consume';

describe('SQS acknowledgements', () => {
  const sqs = new SQSClient({ region: 'ap-south-1' });
  const url = 'https://example.invalid/queue';
  const stub = mockSqs();
  afterEach(() => stub.reset());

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
