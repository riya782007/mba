import {
  AdminDeleteUserCommand,
  AdminGetUserCommand,
  CognitoIdentityProviderClient,
  type CognitoIdentityProviderClientConfig,
  UserNotFoundException,
} from '@aws-sdk/client-cognito-identity-provider';
import { DeleteObjectCommand, S3Client } from '@aws-sdk/client-s3';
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
  const photos = new S3Client({ region: 'ap-south-1', credentials });
  const directory = new CognitoIdentityProviderClient({
    region: poolId.split('_')[0],
    credentials,
  });
  return {
    async run(signal: AbortSignal) {
      await reconcileAccountDeletions(store, directory, poolId, signal);
      if (!signal.aborted) await store.expireGrants();
      for (let i = 0; i < 50 && !signal.aborted; i++)
        if (!(await store.expireEstimate())) break;
      const bucket = process.env.LABEL_PRIVATE_BUCKET;
      if (bucket)
        for (let i = 0; i < 50 && !signal.aborted; i++) {
          if (
            !(await store.expirePhoto(async (org, key) => {
              if (!key.startsWith(org + '/bills/'))
                throw new Error('Invalid photo path');
              await photos.send(
                new DeleteObjectCommand({ Bucket: bucket, Key: key }),
                {
                  abortSignal: AbortSignal.any([
                    signal,
                    AbortSignal.timeout(3000),
                  ]),
                },
              );
            }))
          )
            break;
        }
    },
    async close() {
      photos.destroy();
      directory.destroy();
      await store.close();
    },
  };
}
