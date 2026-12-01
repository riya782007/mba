import { randomUUID } from 'node:crypto';

import type { Client, PoolClient } from 'pg';
import { v7 } from 'uuid';

export function makePingMessage() {
  return {
    type: 'ping' as const,
    orgId: randomUUID(),
    idempotencyKey: randomUUID(),
    requestedBy: randomUUID(),
  };
}

export function makeUser(id = v7()) {
  return { id, cognitoSub: `test-${id}`, email: `${id}@example.invalid` };
}

export function makeOrganization(id = v7()) {
  return { id, slug: `org-${id}`, name: 'Test organization' };
}

export async function seedOrganization(
  client: Client | PoolClient,
  options: { orgId?: string; userId?: string } = {},
) {
  const user = makeUser(options.userId);
  const org = makeOrganization(options.orgId);
  await client.query('BEGIN');
  try {
    await client.query(
      'INSERT INTO app_user (id,cognito_sub,email) VALUES ($1,$2,$3)',
      [user.id, user.cognitoSub, user.email],
    );
    await client.query(
      'INSERT INTO organization (id,slug,name,created_by,updated_by) VALUES ($1,$2,$3,$4,$4)',
      [org.id, org.slug, org.name, user.id],
    );
    await client.query(
      "INSERT INTO org_member (org_id,user_id,role,created_by,updated_by) VALUES ($1,$2,'owner',$2,$2)",
      [org.id, user.id],
    );
    await client.query('COMMIT');
    return { orgId: org.id, userId: user.id };
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  }
}
