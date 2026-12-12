import {
  AdminDeleteUserCommand,
  AdminGetUserCommand,
  CognitoIdentityProviderClient,
  type CognitoIdentityProviderClientConfig,
  UserNotFoundException,
} from '@aws-sdk/client-cognito-identity-provider';
import { createSystemDatabase } from '@mba/db/system';

type DeletionStore = Pick<
  ReturnType<typeof createSystemDatabase>,
  'pendingAccountDeletions' | 'completeAccountDeletion' | 'deferAccountDeletion'
>;

export async function reconcileAccountDeletions(
  store: DeletionStore,
  directory: CognitoIdentityProviderClient,
  poolId: string,
  signal: AbortSignal,
): Promise<void> {
  for (const { sub, username } of await store.pendingAccountDeletions()) {
    if (signal.aborted) return;
    const target = { UserPoolId: poolId, Username: username };
    try {
      // A federated username may refer to a new identity after re-registration.
      // https://docs.aws.amazon.com/cognito-user-identity-pools/latest/APIReference/API_AdminGetUser.html
      const user = await directory.send(new AdminGetUserCommand(target), {
        abortSignal: signal,
      });
      const actualSub = user.UserAttributes?.find(
        (attribute) => attribute.Name === 'sub',
      )?.Value;
      if (!actualSub) throw new Error('Directory response missing subject');
      if (actualSub === sub) {
        // https://docs.aws.amazon.com/cognito-user-identity-pools/latest/APIReference/API_AdminDeleteUser.html
        await directory.send(new AdminDeleteUserCommand(target), {
          abortSignal: signal,
        });
      }
    } catch (error) {
      if (signal.aborted) return;
      if (!(error instanceof UserNotFoundException)) {
        await store.deferAccountDeletion(sub);
        continue;
      }
    }
    await store.completeAccountDeletion(sub);
  }
}

export function createDeletionReconciler(
  poolId: string,
  systemUrl: string,
  credentials?: CognitoIdentityProviderClientConfig['credentials'],
) {
  const store = createSystemDatabase(systemUrl);
  const directory = new CognitoIdentityProviderClient({
    region: poolId.split('_')[0],
    credentials,
  });
  return {
    async run(signal: AbortSignal) {
      await reconcileAccountDeletions(store, directory, poolId, signal);
      if (!signal.aborted) await store.expireGrants();
    },
    async close() {
      directory.destroy();
      await store.close();
    },
  };
}
