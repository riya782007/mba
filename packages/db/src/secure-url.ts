/**
 * pg treats sslmode=prefer/require/verify-ca as verify-full today and warns on
 * every cold start that this will weaken in pg 9. Pin the strict meaning now,
 * so the certificate is always checked and the warning stops.
 */
export function secureUrl(connectionString: string) {
  return connectionString.replace(
    /([?&]sslmode=)(prefer|require|verify-ca)(?=&|$)/,
    '$1verify-full',
  );
}
