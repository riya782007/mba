import {
  CognitoIdentityProviderClient,
  CompleteWebAuthnRegistrationCommand,
  DeleteUserCommand,
  DeleteWebAuthnCredentialCommand,
  GetUserCommand,
  GlobalSignOutCommand,
  ListWebAuthnCredentialsCommand,
  StartWebAuthnRegistrationCommand,
} from '@aws-sdk/client-cognito-identity-provider';
import { type Registration } from '@mba/contracts';
import { z } from 'zod';

import { AccountProblem } from './errors';

async function upstream<T>(operation: Promise<T>): Promise<T> {
  try {
    return await operation;
  } catch (error) {
    const name = error instanceof Error ? error.name : '';
    if (name === 'NotAuthorizedException' || name === 'UserNotFoundException')
      throw new AccountProblem(401, 'UNAUTHENTICATED');
    if (
      name === 'TooManyRequestsException' ||
      name === 'LimitExceededException'
    )
      throw new AccountProblem(429, 'RATE_LIMITED');
    if (
      name === 'InvalidParameterException' ||
      name === 'WebAuthnChallengeNotFoundException' ||
      name === 'WebAuthnCredentialNotSupportedException' ||
      name === 'ResourceNotFoundException'
    )
      throw new AccountProblem(400, 'INVALID_REQUEST');
    throw new AccountProblem(503, 'IDENTITY_PROVIDER_UNAVAILABLE');
  }
}

const identitySchema = z.object({
  sub: z.string().min(1),
  email: z.email(),
  fullName: z.string().max(128).nullable(),
  username: z.string().min(1).max(128),
});
export function createCognitoProvider(region: string) {
  const client = new CognitoIdentityProviderClient({
    region,
    ignoreConfiguredEndpointUrls: true,
    maxAttempts: 2,
    requestHandler: { connectionTimeout: 3000, requestTimeout: 8000 },
  });
  return {
    async identity(token: string, expectedSub: string) {
      // https://docs.aws.amazon.com/cognito-user-identity-pools/latest/APIReference/API_GetUser.html
      const user = await upstream(
        client.send(new GetUserCommand({ AccessToken: token })),
      );
      const attrs = Object.fromEntries(
        (user.UserAttributes ?? []).map((a) => [a.Name, a.Value]),
      );
      if (attrs.sub !== expectedSub || attrs.email_verified !== 'true')
        throw new AccountProblem(403, 'VERIFIED_EMAIL_REQUIRED');
      const result = identitySchema.safeParse({
        sub: attrs.sub,
        email: attrs.email,
        fullName: attrs.name?.slice(0, 128) ?? null,
        username: user.Username,
      });
      if (!result.success)
        throw new AccountProblem(503, 'IDENTITY_PROVIDER_UNAVAILABLE');
      return result.data;
    },
    async list(token: string) {
      // https://docs.aws.amazon.com/cognito-user-identity-pools/latest/APIReference/API_ListWebAuthnCredentials.html
      const passkeys = [];
      let NextToken: string | undefined;
      do {
        const page = await upstream(
          client.send(
            new ListWebAuthnCredentialsCommand({
              AccessToken: token,
              NextToken,
            }),
          ),
        );
        for (const entry of page.Credentials ?? []) {
          if (
            !entry.CredentialId ||
            !entry.FriendlyCredentialName ||
            !entry.CreatedAt
          )
            throw new AccountProblem(503, 'IDENTITY_PROVIDER_UNAVAILABLE');
          passkeys.push({
            credentialId: entry.CredentialId,
            friendlyName: entry.FriendlyCredentialName,
            createdAt: entry.CreatedAt.toISOString(),
          });
        }
        NextToken = page.NextToken;
      } while (NextToken);
      return { passkeys };
    },
    async start(token: string) {
      // https://docs.aws.amazon.com/cognito-user-identity-pools/latest/APIReference/API_StartWebAuthnRegistration.html
      const response = await upstream(
        client.send(
          new StartWebAuthnRegistrationCommand({ AccessToken: token }),
        ),
      );
      const options = z
        .record(z.string(), z.json())
        .safeParse(response.CredentialCreationOptions);
      if (!options.success)
        throw new AccountProblem(503, 'IDENTITY_PROVIDER_UNAVAILABLE');
      return options.data;
    },
    async complete(token: string, credential: Registration) {
      // https://docs.aws.amazon.com/cognito-user-identity-pools/latest/APIReference/API_CompleteWebAuthnRegistration.html
      await upstream(
        client.send(
          new CompleteWebAuthnRegistrationCommand({
            AccessToken: token,
            Credential: credential,
          }),
        ),
      );
    },
    async remove(token: string, credentialId: string) {
      // https://docs.aws.amazon.com/cognito-user-identity-pools/latest/APIReference/API_DeleteWebAuthnCredential.html
      await upstream(
        client.send(
          new DeleteWebAuthnCredentialCommand({
            AccessToken: token,
            CredentialId: credentialId,
          }),
        ),
      );
    },
    async globalSignOut(token: string) {
      // https://docs.aws.amazon.com/cognito-user-identity-pools/latest/APIReference/API_GlobalSignOut.html
      await upstream(
        client.send(new GlobalSignOutCommand({ AccessToken: token })),
      );
    },
    async deleteUser(token: string) {
      // https://docs.aws.amazon.com/cognito-user-identity-pools/latest/APIReference/API_DeleteUser.html
      await upstream(
        client.send(new DeleteUserCommand({ AccessToken: token })),
      );
    },
    close: () => client.destroy(),
  };
}
