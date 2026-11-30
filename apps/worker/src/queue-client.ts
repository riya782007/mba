import { SQSClient } from '@aws-sdk/client-sqs';

export function createQueueClient(config: {
  region: string;
  sqsEndpoint?: string;
}) {
  return new SQSClient({
    region: config.region,
    // The configured region or explicitly validated LocalStack endpoint is authoritative.
    // https://docs.aws.amazon.com/sdkref/latest/guide/feature-ss-endpoints.html
    ignoreConfiguredEndpointUrls: true,
    useQueueUrlAsEndpoint: false,
    ...(config.sqsEndpoint && {
      endpoint: config.sqsEndpoint,
      // LocalStack's reserved test account does not use AWS credentials.
      // https://docs.localstack.cloud/aws/capabilities/config/credentials/
      credentials: { accessKeyId: 'test', secretAccessKey: 'test' },
    }),
  });
}
