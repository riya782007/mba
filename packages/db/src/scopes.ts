import type { NodePgDatabase } from 'drizzle-orm/node-postgres';

export type ScopedTransaction = Parameters<
  Parameters<NodePgDatabase['transaction']>[0]
>[0];
type ScopedOperation<Context> = <Result>(
  context: Context,
  work: (tx: ScopedTransaction) => Promise<Result>,
) => Promise<Result>;

function unavailable<Result>(): Promise<Result> {
  return Promise.reject(
    new Error(
      'Scoped database access requires the F02 role and policy migrations',
    ),
  );
}

export const withTenant: ScopedOperation<{ orgId: string; userId: string }> =
  unavailable;
export const withUser: ScopedOperation<{ userId: string }> = unavailable;
export const withSystem: ScopedOperation<{ reason: string }> = unavailable;
