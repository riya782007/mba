import type {
  AccountPatch,
  OrganizationCreate,
  Registration,
} from '@mba/contracts';
import {
  accountBootstrapSchema,
  accountPatchSchema,
  credentialIdSchema,
  organizationCreateSchema,
  passkeyRegistrationSchema,
} from '@mba/contracts';
import type { createDatabase } from '@mba/db';
import type { CanActivate, ExecutionContext } from '@nestjs/common';
import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Inject,
  Injectable,
  Param,
  Patch,
  Post,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { FastifyReply, FastifyRequest } from 'fastify';

import {
  type AccessIdentity,
  type createAccessVerifier,
  requireRecentAuth,
  verifyBearer,
} from './access-token';
import type { createCognitoProvider } from './cognito-account';
import { AccountProblem, ZodValidationPipe } from './errors';
import { trial } from './shop';

export const ACCOUNT = Symbol('accounts');
export type AccountDependencies = {
  accounts: ReturnType<typeof createDatabase>['accounts'];
  verifier: ReturnType<typeof createAccessVerifier>;
  provider: ReturnType<typeof createCognitoProvider>;
};
export type AccountRequest = FastifyRequest & {
  principal: {
    token: string;
    identity: AccessIdentity;
    user: Awaited<ReturnType<AccountDependencies['provider']['identity']>>;
  };
};
function meta(req: AccountRequest) {
  return {
    requestId: req.id,
    ip: req.ip,
    userAgent: req.headers['user-agent']?.slice(0, 1024),
  };
}

@Injectable()
export class AccountGuard implements CanActivate {
  private minute = 0;
  private readonly counts = new Map<string, number>();
  constructor(
    @Inject(ACCOUNT) private readonly auth: AccountDependencies | null,
  ) {}
  async canActivate(ctx: ExecutionContext) {
    if (!this.auth) throw new AccountProblem(503, 'AUTH_NOT_CONFIGURED');
    const request = ctx.switchToHttp().getRequest<AccountRequest>();
    const { token, identity } = await verifyBearer(
      this.auth.verifier,
      request.headers.authorization,
    );
    const minute = Math.floor(Date.now() / 60000);
    if (minute !== this.minute) {
      this.counts.clear();
      this.minute = minute;
    }
    const count = this.counts.get(identity.sub) ?? 0;
    if (count >= 120) throw new AccountProblem(429, 'RATE_LIMITED');
    this.counts.set(identity.sub, count + 1);
    // Online validation immediately enforces Cognito revocation and global sign-out.
    const user = await this.auth.provider.identity(token, identity.sub);
    if (user.username !== identity.username)
      throw new AccountProblem(401, 'UNAUTHENTICATED');
    request.principal = { token, identity, user };
    return true;
  }
}

@Controller('me')
@UseGuards(AccountGuard)
export class AccountController {
  constructor(@Inject(ACCOUNT) private readonly auth: AccountDependencies) {}

  @Post('bootstrap')
  @HttpCode(200)
  async bootstrap(
    @Req() req: AccountRequest,
    @Body(new ZodValidationPipe(accountBootstrapSchema))
    body: { stepUp?: boolean },
  ) {
    const { user, identity } = req.principal;
    if (body.stepUp) requireRecentAuth(identity);
    const profile = await this.auth.accounts.bootstrap(user, meta(req));
    if (!body.stepUp) return profile;
    await this.auth.accounts.recordEvent(identity.sub, 'step_up', meta(req));
    return this.auth.accounts.get(identity.sub);
  }

  @Get()
  profile(@Req() req: AccountRequest) {
    return this.auth.accounts.get(req.principal.identity.sub);
  }

  @Patch()
  update(
    @Req() req: AccountRequest,
    @Body(new ZodValidationPipe(accountPatchSchema)) changes: AccountPatch,
  ) {
    return this.auth.accounts.update(req.principal.identity.sub, changes);
  }

  @Post('organizations')
  @HttpCode(201)
  createOrganization(
    @Req() req: AccountRequest,
    @Body(new ZodValidationPipe(organizationCreateSchema))
    body: OrganizationCreate,
  ) {
    return this.auth.accounts.createOrganization(
      req.principal.identity.sub,
      body,
      meta(req),
      (tx, orgId, userId) =>
        trial({ tx, user: userId, platform: orgId, request: req.id }, orgId),
    );
  }

  @Delete()
  async delete(
    @Req() req: AccountRequest,
    @Res({ passthrough: true }) res: FastifyReply,
  ) {
    const { identity, token, user } = req.principal;
    requireRecentAuth(identity);
    const result = await this.auth.accounts.beginDeletion(
      identity.sub,
      meta(req),
      user.username,
    );
    if (result.state === 'blocked')
      throw new AccountProblem(409, 'ACCOUNT_SOLE_OWNER', {
        organizations: result.organizations,
      });
    if (result.state === 'pending') {
      try {
        await this.auth.provider.deleteUser(token);
        await this.auth.accounts.completeDeletion(identity.sub);
      } catch {
        // The database already holds a durable deletion request for this subject.
        // The worker verifies that identity again before completing the deletion.
        res.status(202);
        return;
      }
    }
    res.status(204);
  }

  @Post('sign-out')
  @HttpCode(204)
  async signOut(@Req() req: AccountRequest) {
    await this.auth.accounts.recordEvent(
      req.principal.identity.sub,
      'sign_out',
      meta(req),
    );
  }

  @Post('global-sign-out')
  @HttpCode(204)
  async globalSignOut(@Req() req: AccountRequest) {
    const { token, identity } = req.principal;
    requireRecentAuth(identity);
    await this.auth.accounts.get(identity.sub);
    await this.auth.provider.globalSignOut(token);
    await this.auth.accounts.recordEvent(
      identity.sub,
      'global_sign_out',
      meta(req),
    );
  }

  @Get('passkeys')
  async listKeys(@Req() req: AccountRequest) {
    await this.auth.accounts.get(req.principal.identity.sub);
    return this.auth.provider.list(req.principal.token);
  }

  @Post('passkeys/start')
  @HttpCode(200)
  async start(@Req() req: AccountRequest) {
    requireRecentAuth(req.principal.identity);
    await this.auth.accounts.get(req.principal.identity.sub);
    return this.auth.provider.start(req.principal.token);
  }

  @Post('passkeys/complete')
  @HttpCode(204)
  async complete(
    @Req() req: AccountRequest,
    @Body(new ZodValidationPipe(passkeyRegistrationSchema))
    body: { credential: Registration },
  ) {
    const { token, identity } = req.principal;
    requireRecentAuth(identity);
    await this.auth.accounts.get(identity.sub);
    await this.auth.provider.complete(token, body.credential);
    await this.auth.accounts.recordEvent(
      identity.sub,
      'passkey_added',
      meta(req),
    );
  }

  @Delete('passkeys/:id')
  @HttpCode(204)
  async remove(
    @Req() req: AccountRequest,
    @Param('id', new ZodValidationPipe(credentialIdSchema)) id: string,
  ) {
    const { token, identity } = req.principal;
    requireRecentAuth(identity);
    await this.auth.accounts.get(identity.sub);
    await this.auth.provider.remove(token, id);
    await this.auth.accounts.recordEvent(
      identity.sub,
      'passkey_removed',
      meta(req),
    );
  }
}
