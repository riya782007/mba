import {
  ChangeMessageVisibilityCommand,
  type Message,
  type SQSClient,
} from '@aws-sdk/client-sqs';

export async function deferDelivery(
  sqs: SQSClient,
  queueUrl: string,
  delivery: Message,
): Promise<void> {
  const count = Number(delivery.Attributes?.ApproximateReceiveCount);
  if (!delivery.ReceiptHandle || !Number.isSafeInteger(count) || count < 1)
    return;
  // https://docs.aws.amazon.com/AWSSimpleQueueService/latest/APIReference/API_ChangeMessageVisibility.html
  // If postponing a retry fails, SQS still redelivers at the queue's visibility timeout.
  await sqs.send(
    new ChangeMessageVisibilityCommand({
      QueueUrl: queueUrl,
      ReceiptHandle: delivery.ReceiptHandle,
      VisibilityTimeout: Math.min(900, 30 * 2 ** (count - 1)),
    }),
  );
}
