import { makeUser, startPostgres } from '@mba/testing';
import { sql } from 'drizzle-orm';
import { Pool } from 'pg';
import { v7 } from 'uuid';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createDatabase, migrateDatabase } from '../src';
import { createSystemDatabase } from '../src/system';

describe('accounts with forced row-level security', () => {
  let fixture: Awaited<ReturnType<typeof startPostgres>>;
  let db: ReturnType<typeof createDatabase>;
  let system: ReturnType<typeof createSystemDatabase>;
  let admin: Pool;
  const meta = () => ({
    requestId: v7(),
    ip: '192.0.2.11',
    userAgent: 'test browser',
  });
  const identity = () => {
    const u = makeUser();
    return { sub: u.cognitoSub, email: u.email, fullName: 'Test account' };
  };
  beforeAll(async () => {
    fixture = await startPostgres();
    await migrateDatabase(fixture.migratorUrl);
    db = createDatabase(fixture.appUrl);
    system = createSystemDatabase(fixture.systemUrl);
    admin = new Pool({ connectionString: fixture.connectionString });
  }, 180000);
  afterAll(async () => {
    await Promise.all([db?.close(), system?.close(), admin?.end()]);
    await fixture?.stop();
  });

  it('bootstraps simultaneous verified logins exactly once and keeps account edits', async () => {
    const auth = identity();
    const results = await Promise.all([
      db.accounts.bootstrap(auth, meta()),
      db.accounts.bootstrap(auth, meta()),
    ]);
    const first = results[0];
    expect(results[1].id).toBe(first.id);
    expect(first.id[14]).toBe('7');
    expect(first.theme).toBe('light');
    const updated = await db.accounts.update(auth.sub, {
      locale: 'hi-IN',
      fullName: 'Edited name',
      timezone: 'Asia/Kolkata',
      theme: 'dark',
    });
    expect(updated).toMatchObject({
      locale: 'hi-IN',
      theme: 'dark',
      fullName: 'Edited name',
    });
    const newEmail = makeUser().email;
    expect(
      await db.accounts.bootstrap({ ...auth, email: newEmail }, meta()),
    ).toMatchObject({
      email: newEmail,
      fullName: 'Edited name',
      theme: 'dark',
    });
    await expect(
      db.accounts.bootstrap({ ...identity(), email: newEmail }, meta()),
    ).rejects.toMatchObject({ code: 'ACCOUNT_EMAIL_CONFLICT' });
    await expect(db.accounts.get(identity().sub)).rejects.toMatchObject({
      code: 'ACCOUNT_NOT_FOUND',
    });
  });
  it('isolates append-only events and rejects attempts to replace a verified identity', async () => {
    const a = identity(),
      b = identity();
    const userA = await db.accounts.bootstrap(a, meta()),
      userB = await db.accounts.bootstrap(b, meta());
    await db.accounts.recordEvent(a.sub, 'passkey_added', meta());
    const data = await db.accounts.get(a.sub);
    expect(data.securityEvents.map((e) => e.type)).toEqual([
      'passkey_added',
      'sign_in',
    ]);
    expect(data.securityEvents[0]).toMatchObject({
      ip: '192.0.2.11',
      userAgent: 'test browser',
    });
    expect(
      (await db.accounts.get(b.sub)).securityEvents.map((e) => e.type),
    ).toEqual(['sign_in']);
    await db.withUser({ userId: userA.id }, async (tx) => {
      expect(
        (
          await tx.execute(
            sql`SELECT 1 FROM user_security_event WHERE user_id=${userB.id}`,
          )
        ).rows,
      ).toHaveLength(0);
    });
    for (const query of [
      sql`INSERT INTO user_security_event(id,user_id,event_type,request_id) VALUES (${v7()},${userB.id},'sign_in',${v7()})`,
      sql`DELETE FROM user_security_event WHERE user_id=${userA.id}`,
      sql`UPDATE app_user SET cognito_sub=${b.sub} WHERE id=${userA.id}`,
      sql`SELECT app_upsert_user(${b.sub},${a.email},'Untrusted')`,
    ])
      await expect(
        db.withUser({ userId: userA.id }, (tx) => tx.execute(query)),
      ).rejects.toMatchObject({ cause: { code: '42501' } });
  });
  it('returns all sole-owner organizations with no side effects', async () => {
    const actor = await fixture.seedOrganization();
    const sub = makeUser(actor.userId).cognitoSub;
    const before = await db.accounts.get(sub);
    const blocked = await db.accounts.beginDeletion(sub, meta(), sub);
    expect(blocked).toEqual({
      state: 'blocked',
      organizations: before.memberships.map(({ slug, name }) => ({
        slug,
        name,
      })),
    });
    expect(await db.accounts.get(sub)).toEqual(before);
  });
  it('removes memberships atomically, audits every org and keeps upstream deletion retryable', async () => {
    const a = await fixture.seedOrganization(),
      b = await fixture.seedOrganization();
    const auth = identity(),
      profile = await db.accounts.bootstrap(auth, meta());
    for (const org of [a, b])
      await admin.query(
        "INSERT INTO org_member(org_id,user_id,role,created_by,updated_by) VALUES($1,$2,'viewer',$3,$3)",
        [org.orgId, profile.id, org.userId],
      );
    const account = await db.accounts.get(auth.sub);
    expect(account.memberships).toHaveLength(2);
    expect(account.memberships[0]).toMatchObject({
      role: 'viewer',
      name: 'Test organization',
      plan: 'free',
    });
    const metadata = meta();
    expect(
      await db.accounts.beginDeletion(auth.sub, metadata, 'Google_123'),
    ).toEqual({ state: 'pending', username: 'Google_123' });
    expect(
      await db.accounts.beginDeletion(auth.sub, meta(), 'other-name'),
    ).toEqual({ state: 'pending', username: 'Google_123' });
    expect(
      (
        await admin.query(
          "SELECT org_id FROM audit_log WHERE action='account.delete' AND actor_user_id=$1 AND request_id=$2",
          [profile.id, metadata.requestId],
        )
      ).rowCount,
    ).toBe(2);
    expect(
      (
        await admin.query(
          'SELECT full_name,email::text,deleted_at IS NOT NULL AS deleted FROM app_user WHERE id=$1',
          [profile.id],
        )
      ).rows,
    ).toEqual([
      {
        full_name: null,
        email: 'deleted+' + profile.id + '@invalid',
        deleted: true,
      },
    ]);
    expect(
      (
        await admin.query('SELECT 1 FROM org_member WHERE user_id=$1', [
          profile.id,
        ])
      ).rowCount,
    ).toBe(0);
    await expect(db.accounts.bootstrap(auth, meta())).rejects.toMatchObject({
      code: 'ACCOUNT_DELETED',
    });
    await expect(db.accounts.get(auth.sub)).rejects.toMatchObject({
      code: 'ACCOUNT_DELETED',
    });
    await expect(
      admin.query(
        "INSERT INTO org_member(org_id,user_id,role,created_by,updated_by) VALUES($1,$2,'viewer',$3,$3)",
        [a.orgId, profile.id, a.userId],
      ),
    ).rejects.toMatchObject({ code: '23514' });
    // Interactive deletion gets the first opportunity. Advance the durable clock
    // past the grace period to exercise reconciliation without waiting in CI.
    expect(await system.pendingAccountDeletions()).toEqual([]);
    await admin.query(
      "UPDATE app_user SET deletion_retry_at=now()-interval '1 second' WHERE id=$1",
      [profile.id],
    );
    expect(await system.pendingAccountDeletions()).toContainEqual({
      sub: auth.sub,
      username: 'Google_123',
    });
    expect(await system.pendingAccountDeletions()).toEqual([]);
    await system.deferAccountDeletion(auth.sub);
    await system.completeAccountDeletion(auth.sub);
    expect(
      await db.accounts.beginDeletion(auth.sub, meta(), 'Google_123'),
    ).toEqual({ state: 'complete' });
    await db.accounts.completeDeletion(auth.sub);
    expect(
      (
        await admin.query(
          "SELECT id FROM user_security_event WHERE user_id=$1 AND event_type='account_deleted'",
          [profile.id],
        )
      ).rowCount,
    ).toBe(1);
  });
  it('allows only one of two owners to delete concurrently', async () => {
    const a = await fixture.seedOrganization();
    const auth = identity(),
      b = await db.accounts.bootstrap(auth, meta()),
      subA = makeUser(a.userId).cognitoSub;
    await admin.query(
      "INSERT INTO org_member(org_id,user_id,role,created_by,updated_by) VALUES($1,$2,'owner',$3,$3)",
      [a.orgId, b.id, a.userId],
    );
    const outcomes = await Promise.all([
      db.accounts.beginDeletion(subA, meta(), subA),
      db.accounts.beginDeletion(auth.sub, meta(), auth.sub),
    ]);
    expect(outcomes.map((r) => r.state).sort()).toEqual(['blocked', 'pending']);
    expect(
      (
        await admin.query(
          "SELECT 1 FROM org_member WHERE org_id=$1 AND role='owner'",
          [a.orgId],
        )
      ).rowCount,
    ).toBe(1);
  });
  it('creates a free organization with owner role, audit log, and strict tenant isolation', async () => {
    const ownerAuth = identity(),
      otherAuth = identity();
    await db.accounts.bootstrap(ownerAuth, meta());
    await db.accounts.bootstrap(otherAuth, meta());

    const created = await db.accounts.createOrganization(
      ownerAuth.sub,
      { name: 'Kesar Jewels', slug: 'kesar-jewels' },
      meta(),
    );
    expect(created.organization).toMatchObject({
      slug: 'kesar-jewels',
      name: 'Kesar Jewels',
      role: 'owner',
      plan: 'free',
    });
    expect(created.account.memberships).toContainEqual(created.organization);

    // Explicit slug conflict rejects without leaking or overwriting the existing org.
    await expect(
      db.accounts.createOrganization(
        otherAuth.sub,
        { name: 'Another Kesar', slug: 'kesar-jewels' },
        meta(),
      ),
    ).rejects.toMatchObject({ code: 'ORG_SLUG_CONFLICT' });

    // Auto-generated slug resolves collisions cleanly and stays isolated from other users.
    const autoCreated = await db.accounts.createOrganization(
      otherAuth.sub,
      { name: 'Kesar Jewels' },
      meta(),
    );
    expect(autoCreated.organization.slug).toMatch(/^kesar-jewels-[a-f0-9]+$/);
    expect(autoCreated.organization.role).toBe('owner');
    expect((await db.accounts.get(otherAuth.sub)).memberships).toHaveLength(1);
    expect(
      (await db.accounts.get(ownerAuth.sub)).memberships.map((m) => m.slug),
    ).toEqual(['kesar-jewels']);

    // Verify audit record was persisted for the created organization.
    expect(
      (
        await admin.query(
          "SELECT action FROM audit_log WHERE org_id=$1 AND action='organization.create'",
          [created.organization.id],
        )
      ).rowCount,
    ).toBe(1);
  });
});
