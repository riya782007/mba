import {
  DeleteMessageCommand,
  type Message,
  type SQSClient,
} from '@aws-sdk/client-sqs';
import { pingMessageSchema } from '@mba/contracts';

type RecordPing = (
  orgId: string,
  idempotencyKey: string,
  requestedBy: string,
) => Promise<boolean>;

export async function consumeMessage(
  sqs: SQSClient,
  queueUrl: string,
  recordPing: RecordPing,
  delivery: Message,
): Promise<'processed' | 'duplicate'> {
  if (!delivery.ReceiptHandle || !delivery.Body)
    throw new Error('Incomplete SQS delivery');
  const payload: unknown = JSON.parse(delivery.Body);
  const message = pingMessageSchema.parse(payload);
  const inserted = await recordPing(
    message.orgId,
    message.idempotencyKey,
    message.requestedBy,
  );
  // https://docs.aws.amazon.com/AWSSimpleQueueService/latest/APIReference/API_DeleteMessage.html
  // Always use this delivery's receipt handle, including after a redelivery.
  await sqs.send(
    new DeleteMessageCommand({
      QueueUrl: queueUrl,
      ReceiptHandle: delivery.ReceiptHandle,
    }),
  );
  return inserted ? 'processed' : 'duplicate';
}
