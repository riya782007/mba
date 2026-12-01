import { v7 } from 'uuid';

import { auditLog } from './schema';
import type { ScopedTransaction } from './scopes';

/** Summary contains changed field names and explicitly non-sensitive values only. */
export type AuditEntry = Omit<
  typeof auditLog.$inferInsert,
  'id' | 'createdAt' | 'summary'
> & {
  summary: Record<string, unknown>;
};

/** Appends to the caller's transaction so rolling back a business change rolls back its history. */
export async function writeAudit(
  tx: ScopedTransaction,
  entry: AuditEntry,
): Promise<string> {
  const id = v7();
  await tx.insert(auditLog).values({ ...entry, id });
  return id;
}
