import {
  type InviteCommand,
  inviteCommand,
  type TeamCommand,
  teamCommand,
} from '@mba/contracts';
import {
  type createDatabase,
  type ScopedTransaction,
  writeAudit,
} from '@mba/db';
import {
  Body,
  Controller,
  HttpCode,
  Inject,
  Param,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { v7 } from 'uuid';
import { z } from 'zod';

import {
  ACCOUNT,
  type AccountDependencies,
  AccountGuard,
  type AccountRequest,
} from './account-routes';
import { fail } from './billing-book';
import { databaseToken } from './console';
import { ZodValidationPipe } from './errors';
import { platformId } from './shop';

// A shop's staff. The owner (or an admin) invites people by email with a
// role; a person who signs in with that verified email sees the invitation
// and joins. Admins manage staff below admin; only the owner manages admins.

type Tx = ScopedTransaction;
const rows = async <T extends Record<string, unknown>>(
  tx: Tx,
  q: ReturnType<typeof sql>,
) => (await tx.execute<T>(q)).rows as T[];

const MANAGES = new Set(['owner', 'admin']);
const OPEN = 20;

async function myRole(tx: Tx, org: string, user: string) {
  return (
    await rows<{ role: string }>(
      tx,
      sql`select m.role from organization o join org_member m on m.org_id=o.id where o.id=${org} and m.user_id=${user} and o.deleted_at is null`,
    )
  )[0]?.role;
}

/** An admin may not touch admins or the owner; the owner may touch anyone but itself. */
function mayManage(me: string, target: string) {
  if (me === 'owner') return target !== 'owner';
  return me === 'admin' && target !== 'owner' && target !== 'admin';
}

async function view(tx: Tx, org: string) {
  const people = await rows<{
    id: string;
    name: string | null;
    email: string;
  }>(
    tx,
    sql`select id,full_name "name",email::text email from app_org_member_profiles(${org})`,
  );
  const roles = new Map(
    (
      await rows<{ user: string; role: string }>(
        tx,
        sql`select user_id "user",role from org_member`,
      )
    ).map((r) => [r.user, r.role]),
  );
  const invites = await rows<{
    id: string;
    email: string;
    role: string;
    expires: string;
  }>(
    tx,
    sql`select id,email::text email,role,expires_at::text expires from shop_invite where accepted_at is null and revoked_at is null and expires_at>now() order by created_at`,
  );
  return {
    members: people
      .map((p) => ({ ...p, role: roles.get(p.id) ?? 'viewer' }))
      .sort((a, b) => a.email.localeCompare(b.email)),
    invites,
  };
}

async function command(
  tx: Tx,
  org: string,
  user: string,
  role: string,
  x: TeamCommand,
) {
  if (x.action === 'view') return view(tx, org);
  if (!MANAGES.has(role)) fail('FORBIDDEN', 403);
  if (x.action === 'invite') {
    if (!mayManage(role, x.role)) fail('FORBIDDEN', 403);
    const already = await rows(
      tx,
      sql`select 1 from app_org_member_profiles(${org}) where email=${x.email}::citext`,
    );
    if (already.length) fail('ALREADY_A_MEMBER', 409);
    const open = await rows<{ n: number }>(
      tx,
      sql`select count(*)::int n from shop_invite where accepted_at is null and revoked_at is null and expires_at>now()`,
    );
    if ((open[0]?.n ?? 0) >= OPEN) fail('TOO_MANY_INVITES', 429);
    // An old open invitation to the same email is replaced by this one.
    await tx.execute(
      sql`update shop_invite set revoked_at=now() where email=${x.email}::citext and accepted_at is null and revoked_at is null`,
    );
    const id = v7();
    await tx.execute(
      sql`insert into shop_invite(id,org_id,email,role,created_by)values(${id},${org},${x.email},${x.role},${user})`,
    );
    return { id };
  }
  if (x.action === 'revoke') {
    const done = await tx.execute(
      sql`update shop_invite set revoked_at=now() where id=${x.id} and accepted_at is null and revoked_at is null`,
    );
    if (!done.rowCount) fail('NOT_FOUND', 404);
    return { id: x.id };
  }
  if (x.user === user) fail('NOT_YOURSELF');
  const target = await myRole(tx, org, x.user);
  if (!target) fail('NOT_A_MEMBER', 404);
  if (!mayManage(role, target)) fail('FORBIDDEN', 403);
  if (x.action === 'role') {
    if (!mayManage(role, x.role)) fail('FORBIDDEN', 403);
    await tx.execute(
      sql`update org_member set role=${x.role},version=version+1,updated_at=now(),updated_by=${user} where user_id=${x.user}`,
    );
    return { id: x.user };
  }
  // Store access given to this person goes with them.
  await tx.execute(sql`delete from erp_site_user where user_id=${x.user}`);
  await tx.execute(sql`delete from org_member where user_id=${x.user}`);
  return { id: x.user };
}

@Controller('me')
@UseGuards(AccountGuard)
export class Team {
  constructor(
    @Inject(databaseToken)
    private readonly db: ReturnType<typeof createDatabase>,
    @Inject(ACCOUNT) private readonly auth: AccountDependencies,
  ) {}

  @Post('team/:org')
  @HttpCode(200)
  async team(
    @Req() req: AccountRequest,
    @Param('org', new ZodValidationPipe(z.uuid())) org: string,
    @Body(new ZodValidationPipe(teamCommand)) x: TeamCommand,
  ) {
    const user = (await this.auth.accounts.get(req.principal.identity.sub)).id;
    if (platformId().toLowerCase() === org.toLowerCase())
      return fail('FORBIDDEN', 403);
    return this.db.withTenant({ userId: user, orgId: org }, async (tx) => {
      const role = await myRole(tx, org, user);
      if (!role) return fail('FORBIDDEN', 403);
      const result = await command(tx, org, user, role, x);
      if (x.action !== 'view')
        await writeAudit(tx, {
          orgId: org,
          actorType: 'user',
          actorUserId: user,
          action: 'team.' + x.action,
          targetType: 'team',
          targetId: (result as { id: string }).id,
          summary:
            x.action === 'invite' || x.action === 'role'
              ? { role: x.role }
              : {},
          requestId: req.id,
        });
      return result;
    });
  }

  @Post('invites')
  @HttpCode(200)
  async invites(
    @Req() req: AccountRequest,
    @Body(new ZodValidationPipe(inviteCommand)) x: InviteCommand,
  ) {
    const user = (await this.auth.accounts.get(req.principal.identity.sub)).id;
    const mine = await this.db.withUser({ userId: user }, (tx) =>
      rows<{
        id: string;
        org: string;
        shop: string;
        role: string;
        expires: string;
      }>(
        tx,
        sql`select id,org_id org,org_name shop,role,expires_at::text expires from app_my_invites()`,
      ),
    );
    if (x.action === 'list')
      return {
        invites: mine.map(({ id, shop, role, expires }) => ({
          id,
          shop,
          role,
          expires,
        })),
      };
    const invite = mine.find((i) => i.id === x.id);
    if (!invite) return fail('INVITE_NOT_FOUND', 404);
    return this.db.withTenant(
      { userId: user, orgId: invite.org },
      async (tx) => {
        const taken = await tx.execute(
          sql`update shop_invite set accepted_at=now(),accepted_by=${user} where id=${invite.id} and accepted_at is null and revoked_at is null and expires_at>now()`,
        );
        if (!taken.rowCount) return fail('INVITE_NOT_FOUND', 404);
        await tx.execute(
          sql`insert into org_member(org_id,user_id,role,created_by,updated_by)values(${invite.org},${user},${invite.role},${user},${user}) on conflict do nothing`,
        );
        await writeAudit(tx, {
          orgId: invite.org,
          actorType: 'user',
          actorUserId: user,
          action: 'team.join',
          targetType: 'team',
          targetId: user,
          summary: { role: invite.role },
          requestId: req.id,
        });
        return { org: invite.org };
      },
    );
  }
}
