# MBA

Your Multiple Businesses in one Application. An India-first workspace for founders who operate several ventures.

```mermaid
flowchart LR
  Browser --> Web[Next.js web]
  Web --> API[NestJS / Fastify API]
  Browser --> Cognito[Managed sign-in]
  API --> DB[(Postgres + pgvector)]
  SQS[SQS / LocalStack] --> Worker[Node.js worker]
  Worker --> DB
```

## Local development

Install Node.js 22, pnpm 10.32.1 and Docker with Compose 2.30 or later. Run these commands from the repository root. The first migration or dev run copies the local defaults from `.env.example` into `.env` if needed. Edit `.env` to override them.

```sh
pnpm install --frozen-lockfile
docker compose up -d --wait --build
pnpm db:migrate
pnpm dev
```

Open the landing page on port 3000. The API listens on port 3001. Request `/v1/health` to check the process and `/v1/ready` to check database connectivity. Web liveness is available at `/health`. The worker polls the local ping queue. Compose binds its services to loopback. Each variable and the local-only authentication settings are documented in [.env.example](.env.example).

## Sign-in and account settings

Open the home page and select **Sign in**. Managed login returns to the organization list. Account settings include profile preferences, passkeys, security events, sign-out and account deletion. A sole owner must arrange an ownership transfer before deleting their account.

Local sign-in against a dev pool uses the pool's public client and its registered `http://localhost:3000/auth/callback` and logout URL. Set `COGNITO_USER_POOL_ID` and `COGNITO_CLIENT_ID` in the root `.env` for the API. In `apps/web/.env.local`, set the same IDs, the managed-login HTTPS origin in `COGNITO_DOMAIN`, `WEB_ORIGIN=http://localhost:3000`, `API_ORIGIN=http://localhost:3001`, and a private 64-character hex `SESSION_ENCRYPTION_KEY` generated with `openssl rand -hex 32`. Restart the services after making changes. The browser suite runs with a local identity provider and generates its own encryption key. Production and preview credentials belong in the hosting environment.

Use the [hybrid hosting guide](infra/hybrid/README.md) for Vercel, Supabase, the live Cognito setup and the real email OTP check.

## Database access

Use `withTenant({ orgId, userId }, work)` for tenant operations and `withUser({ userId }, work)` for account operations. Both run the callback in a transaction and release its context when the callback completes. Append business-change audit records using `writeAudit(tx, entry)` inside that transaction. The worker-only `@mba/db/system` entry point accepts the scheduler fan-out and usage roll-up reasons. Local worker settings live in `apps/worker/.env`.

The Compose startup hook also provisions roles on existing development volumes. Review the [F02 migration](packages/db/migrations/0001_database_foundation.sql) before applying it to shared data. New job receipts require a tenant; legacy receipts continue to suppress duplicate deliveries.

## Development checks

```sh
pnpm lint
pnpm typecheck
pnpm test
pnpm --filter @mba/web exec playwright install chromium
pnpm test:e2e
pnpm build
pnpm openapi
git diff --exit-code -- apps/api/openapi.json
pnpm --filter @mba/infra synth
```

Integration tests start isolated Postgres containers and require a running Docker daemon. Run `docker compose stop` to stop the local services while preserving their data. Use `pnpm db:seed` for the seed entry point.

## Deployment and review

Development runs on [Vercel, Supabase and the hybrid AWS stacks](infra/hybrid/README.md). The [full AWS deployment guide](infra/README.md) covers the separate CDK deployment. Review and merge one feature at a time. Protect `main` in GitHub settings by requiring pull requests, one approving reviewer and the passing CI workflow checks. Use GitHub environment approval gates for staging and production. Keep the AWS account and regional certificate configuration outside the repository.

The [build pack](docs/ai/README.md) defines feature order, [F03 plan](docs/plans/F03.md) maps authentication to its checks, and the [stack decision](docs/adr/0001-stack.md) records the architecture.
