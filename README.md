# MBA

Your Multiple Businesses in one Application. This first feature provides the development foundation for an India-first workspace for founders who operate several ventures.

```mermaid
flowchart LR
  Browser --> Web[Next.js web]
  Browser --> API[NestJS / Fastify API]
  API --> DB[(Postgres + pgvector)]
  SQS[SQS / LocalStack] --> Worker[Node.js worker]
  Worker --> DB
```

## Local development

Install Node.js 22, pnpm 10.32.1 and Docker with Compose. Run these commands from the repository root. The first migration or dev run copies the local defaults from `.env.example` into `.env` if needed. Edit `.env` to override them.

```sh
pnpm install --frozen-lockfile
docker compose up -d --wait
pnpm db:migrate
pnpm dev
```

Open the landing page on port 3000. The API listens on port 3001. Request `/v1/health` to check the process and `/v1/ready` to check database connectivity. Web liveness is available at `/health`. The worker polls the local ping queue. Compose binds its services to loopback. Each variable and the local-only authentication settings are documented in [.env.example](.env.example).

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

Configure the AWS account, OIDC trust and GitHub environment as described in [the infrastructure guide](infra/README.md). Review and merge one feature at a time. Protect `main` in GitHub settings by requiring pull requests, one approving reviewer and the passing CI workflow checks. Use GitHub environment approval gates for staging and production. Keep the AWS account and regional certificate configuration outside the repository.

The [build pack](docs/ai/README.md) defines feature order, [F01 plan](docs/plans/F01.md) maps this branch to its checks, and the [stack decision](docs/adr/0001-stack.md) records the architecture.
