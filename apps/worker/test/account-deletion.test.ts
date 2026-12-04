import {
  AdminDeleteUserCommand,
  AdminGetUserCommand,
  CognitoIdentityProviderClient,
  UserNotFoundException,
} from '@aws-sdk/client-cognito-identity-provider';
import { mockClient } from 'aws-sdk-client-mock';
import { afterEach, expect, it, vi } from 'vitest';

import { reconcileAccountDeletions } from '../src/account-deletion';

const directory = new CognitoIdentityProviderClient({ region: 'ap-south-1' });
const mock = mockClient(directory);
afterEach(() => mock.reset());
const record = { sub: 'original', username: 'directory-name' };
function store() {
  return {
    pendingAccountDeletions: vi.fn().mockResolvedValue([record]),
    completeAccountDeletion: vi.fn(),
    deferAccountDeletion: vi.fn(),
  };
}
it.each(['original', 'replacement'])(
  'clears pending work after checking subject %s',
  async (sub) => {
    const db = store();
    mock
      .on(AdminGetUserCommand)
      .resolves({ UserAttributes: [{ Name: 'sub', Value: sub }] });
    mock.on(AdminDeleteUserCommand).resolves({});
    await reconcileAccountDeletions(
      db,
      directory,
      'example_pool',
      new AbortController().signal,
    );
    expect(mock.commandCalls(AdminDeleteUserCommand)).toHaveLength(
      sub === record.sub ? 1 : 0,
    );
    expect(db.completeAccountDeletion).toHaveBeenCalledWith(record.sub);
  },
);
it('completes already deleted users while retaining transient failures for retry', async () => {
  const db = store();
  mock
    .on(AdminGetUserCommand)
    .rejectsOnce(new UserNotFoundException({ message: 'gone', $metadata: {} }))
    .rejectsOnce(new Error('unavailable'));
  await reconcileAccountDeletions(
    db,
    directory,
    'example_pool',
    new AbortController().signal,
  );
  await reconcileAccountDeletions(
    db,
    directory,
    'example_pool',
    new AbortController().signal,
  );
  expect(db.completeAccountDeletion).toHaveBeenCalledTimes(1);
  expect(db.deferAccountDeletion).toHaveBeenCalledWith(record.sub);
  expect(mock.commandCalls(AdminDeleteUserCommand)).toHaveLength(0);
});
