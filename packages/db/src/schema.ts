import { pgTable, text, timestamp } from 'drizzle-orm/pg-core';

// Operational receipts contain a digest of the org-scoped key, never the message.
export const jobExecution = pgTable('job_execution', {
  idempotencyKey: text('idempotency_key').primaryKey(),
  executedAt: timestamp('executed_at', { withTimezone: true })
    .defaultNow()
    .notNull(),
});
