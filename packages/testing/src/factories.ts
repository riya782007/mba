import { randomUUID } from 'node:crypto';

export function makePingMessage() {
  return {
    type: 'ping' as const,
    orgId: randomUUID(),
    idempotencyKey: randomUUID(),
    requestedBy: randomUUID(),
  };
}
