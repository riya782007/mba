import { createHmac, timingSafeEqual } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';

import { awsCredentialsProvider } from '@vercel/oidc-aws-credentials-provider';

import { createDeletionReconciler } from './account-deletion';

const path = '/api/reconcile-accounts';

export async function handle(
  request: IncomingMessage,
  response: ServerResponse,
) {
  response.setHeader('cache-control', 'no-store');
  if (request.method !== 'POST') {
    response.setHeader('allow', 'POST');
    response.writeHead(405).end();
    return;
  }
  const key = process.env.ACCOUNT_JOB_HMAC_KEY;
  const pool = process.env.COGNITO_USER_POOL_ID;
  const database = process.env.SYSTEM_DATABASE_URL;
  const role = process.env.AWS_ROLE_ARN;
  if (
    !key ||
    !/^[a-f0-9]{64}$/i.test(key) ||
    !pool?.startsWith('ap-south-1_') ||
    !database ||
    !role
  ) {
    response.writeHead(503).end();
    return;
  }
  const timestamp = request.headers['x-mba-job-time'];
  const signature = request.headers['x-mba-job-signature'];
  const now = Math.floor(Date.now() / 1000);
  if (
    typeof timestamp !== 'string' ||
    !/^\d{10}$/.test(timestamp) ||
    Math.abs(now - Number(timestamp)) > 90 ||
    typeof signature !== 'string' ||
    !/^[a-f0-9]{64}$/i.test(signature)
  ) {
    response.writeHead(401).end();
    return;
  }
  const expected = createHmac('sha256', Buffer.from(key, 'hex'))
    .update(['POST', path, timestamp].join('\n'))
    .digest();
  if (!timingSafeEqual(Buffer.from(signature, 'hex'), expected)) {
    response.writeHead(401).end();
    return;
  }
  // This job has no caller-selected inputs. Repeated invocations claim due rows
  // using the same transactional leases as the standalone worker.
  const stop = AbortSignal.timeout(20_000);
  try {
    // https://vercel.com/docs/oidc/aws
    const worker = createDeletionReconciler(
      pool,
      database,
      awsCredentialsProvider({ roleArn: role }),
    );
    try {
      await worker.run(stop);
    } finally {
      await worker.close();
    }
    response.writeHead(stop.aborted ? 503 : 204).end();
  } catch {
    // In-flight leases expire even if the function runtime is interrupted.
    response.writeHead(503).end();
  }
}
