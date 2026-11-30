import { SQSClient } from '@aws-sdk/client-sqs';
import { mockClient } from 'aws-sdk-client-mock';
import type { RequestHandler } from 'msw';
import { setupServer } from 'msw/node';

// Scope mocks to a suite. Call restore()/close() during teardown.
export function mockSqs() {
  return mockClient(SQSClient);
}

export function mockHttp(...handlers: RequestHandler[]) {
  const server = setupServer(...handlers);
  server.listen({ onUnhandledRequest: 'error' });
  return server;
}
