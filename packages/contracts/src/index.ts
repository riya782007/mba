export * from './erp';
export * from './plans';
export * from './team';
import { z } from 'zod';

import { organizationSummarySchema } from './accounts';
export * from './accounts';

export const healthResponseSchema = z.strictObject({ status: z.literal('ok') });
export type HealthResponse = z.infer<typeof healthResponseSchema>;

export const problemDetailsSchema = z.strictObject({
  type: z.literal('about:blank'),
  title: z.string(),
  status: z.number().int().min(400).max(599),
  code: z.string(),
  requestId: z.string(),
  plan: z.string().optional(),
  returnTo: z.string().optional(),
  organizations: z.array(organizationSummarySchema).optional(),
});
export type ProblemDetails = z.infer<typeof problemDetailsSchema>;

export const pingMessageSchema = z.strictObject({
  type: z.literal('ping'),
  orgId: z.uuid(),
  requestedBy: z.uuid(),
  idempotencyKey: z.string().trim().min(1).max(128),
});
export type PingMessage = z.infer<typeof pingMessageSchema>;

export const probes = {
  health: {
    path: 'health',
    operationId: 'getHealth',
    summary: 'API process is live',
  },
  ready: {
    path: 'ready',
    operationId: 'getReadiness',
    summary: 'API can reach PostgreSQL',
  },
} as const;
export * from './billing';
export * from './catalogue';
export * from './website';
export * from './whatsapp-intent';
export * from './setup';
