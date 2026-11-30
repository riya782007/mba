import { z } from 'zod';

const databaseUrl = z.url({ protocol: /^postgres(ql)?$/ });
const httpUrl = z.url({ protocol: /^https?$/ });

const apiEnvironment = z.object({
  DATABASE_URL: databaseUrl,
  API_PORT: z.coerce.number().int().min(1).max(65535).default(3001),
  LOG_LEVEL: z
    .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])
    .default('info'),
});

const workerEnvironment = z.object({
  DATABASE_URL: databaseUrl,
  QUEUE_URL: httpUrl,
  AWS_REGION: z.string().trim().min(1).default('ap-south-1'),
  SQS_ENDPOINT: httpUrl.optional(),
});

function readEnvironment<T>(schema: z.ZodType<T>, env: NodeJS.ProcessEnv): T {
  const result = schema.safeParse(env);
  if (!result.success) {
    // Report keys only. Raw values and validation messages may contain credentials.
    const names = result.error.issues.map((issue) => issue.path.join('.'));
    throw new Error(
      `Invalid or missing environment variables: ${[...new Set(names)].join(', ')}`,
    );
  }
  return result.data;
}

export function loadApiConfig(env = process.env) {
  const config = readEnvironment(apiEnvironment, env);
  return {
    databaseUrl: config.DATABASE_URL,
    port: config.API_PORT,
    logLevel: config.LOG_LEVEL,
  };
}

export function loadWorkerConfig(env = process.env) {
  const config = readEnvironment(workerEnvironment, env);
  const queue = new URL(config.QUEUE_URL);
  if (config.SQS_ENDPOINT) {
    const endpoint = new URL(config.SQS_ENDPOINT);
    if (
      !['127.0.0.1', 'localhost', '[::1]'].includes(endpoint.hostname) ||
      endpoint.origin !== queue.origin
    ) {
      throw new Error(
        'SQS_ENDPOINT and QUEUE_URL must share a loopback origin for LocalStack',
      );
    }
  } else if (queue.protocol !== 'https:') {
    throw new Error(
      'QUEUE_URL requires HTTPS for AWS, or SQS_ENDPOINT for LocalStack',
    );
  }
  return {
    databaseUrl: config.DATABASE_URL,
    queueUrl: config.QUEUE_URL,
    region: config.AWS_REGION,
    ...(config.SQS_ENDPOINT && { sqsEndpoint: config.SQS_ENDPOINT }),
  };
}
