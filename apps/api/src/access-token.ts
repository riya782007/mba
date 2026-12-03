import { CognitoJwtVerifier } from 'aws-jwt-verify';
import { FetchError } from 'aws-jwt-verify/error';
import { z } from 'zod';

import { AccountProblem } from './errors';

// AWS's verifier checks the signature against the pool JWKS, plus issuer,
// token_use, client_id and expiry. See https://github.com/awslabs/aws-jwt-verify#cognitojwtverifier
export function createAccessVerifier(userPoolId: string, clientId: string) {
  return CognitoJwtVerifier.create({
    userPoolId,
    clientId,
    tokenUse: 'access',
    scope: 'aws.cognito.signin.user.admin',
  });
}

const claims = z.object({
  sub: z.string().min(1).max(128),
  username: z.string().min(1).max(128),
  auth_time: z.number().int().nonnegative(),
  exp: z.number().int().positive(),
});
const maxSessionAge = 30 * 24 * 60 * 60;
export type AccessIdentity = z.infer<typeof claims>;

export async function verifyBearer(
  verifier: ReturnType<typeof createAccessVerifier>,
  header: string | undefined,
) {
  const match = /^Bearer ([^\s,]{1,16384})$/i.exec(header ?? '');
  const token = match?.[1];
  if (!token) throw new AccountProblem(401, 'UNAUTHENTICATED');
  try {
    const identity = claims.parse(await verifier.verify(token));
    const now = Math.floor(Date.now() / 1000);
    if (
      identity.auth_time > now ||
      now - identity.auth_time > maxSessionAge ||
      identity.exp <= now
    )
      throw new Error('Invalid authentication time');
    return { token, identity };
  } catch (error) {
    if (error instanceof FetchError)
      throw new AccountProblem(503, 'IDENTITY_PROVIDER_UNAVAILABLE');
    throw new AccountProblem(401, 'UNAUTHENTICATED');
  }
}

export function requireRecentAuth(
  identity: Pick<AccessIdentity, 'auth_time'>,
  maxAgeSeconds = 300,
  now = Math.floor(Date.now() / 1000),
) {
  if (identity.auth_time > now || now - identity.auth_time > maxAgeSeconds)
    throw new AccountProblem(401, 'STEP_UP_REQUIRED', { returnTo: '/account' });
}
