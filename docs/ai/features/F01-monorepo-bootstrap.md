# F01 — Monorepo bootstrap, CI/CD, local development

**Depends on:** nothing. **Read first:** `01`, `02`, `03`, `04`.

## Goal
Create a production-grade monorepo skeleton so every later feature has a consistent place to live, can be tested locally and in CI, and deploys to the AWS `dev` environment.

## In scope
1. pnpm + Turborepo monorepo exactly matching the layout in `02 §2` (empty-but-wired packages are fine).
2. TypeScript strict configs (shared `tsconfig.base.json`), ESLint (typescript-eslint strict, import order, no-floating-promises), Prettier, EditorConfig, `.nvmrc` (Node 22).
3. `apps/api` — NestJS (Fastify adapter) with: `/v1/health` (liveness) and `/v1/ready` (checks DB connectivity), request ID middleware, pino logger with redaction (paths from `02 §11`), problem+json error filter, zod validation pipe, OpenAPI generation script writing `apps/api/openapi.json`.
4. `apps/web` — Next.js App Router with Tailwind, shadcn/ui initialised, next-intl (`en`, `hi`), a placeholder landing page and a `/health` route; dark/light theme toggle via design tokens from `packages/ui`.
5. `apps/worker` — SQS consumer skeleton with a `ping` queue handler, idempotency table usage (`job_execution`), graceful shutdown.
6. `packages/config` — zod-validated env loading; fail fast with a readable message listing missing variables.
7. `packages/db` — Drizzle setup, connection pool, `withTenant`, `withUser`, `withSystem` helpers (implementation lands in F02 but stubs + types now), migration runner script.
8. `packages/testing` — Testcontainers bootstrap for Postgres (`pgvector/pgvector:pg16`), factory helpers, `aws-sdk-client-mock` and `msw` set-up.
9. Local dev: `docker-compose.yml` with Postgres+pgvector and LocalStack (S3, SQS, SES) for offline work; `pnpm dev` runs web+api+worker with hot reload; `.env.example` documented line by line; `make`-style scripts in `package.json` (`db:migrate`, `db:seed`, `test`, `test:e2e`, `lint`, `typecheck`).
10. GitHub Actions `ci.yml` and `deploy.yml` as described in `03 §4`; branch protection guidance in `README.md` (require CI + 1 review).
11. Dockerfiles for `web`, `api`, `worker` (multi-stage, non-root user, minimal base image, healthcheck).
12. `/infra` CDK app with **Network, Security, Data, Storage, Messaging, Compute, Edge, Observability** stacks for `dev` (Auth, Email and AI stacks may be stubs now; F03/F08/F15 complete them).
13. Root `README.md`: architecture diagram (Mermaid), how to run locally, how to deploy, where docs live.
14. `docs/ai/DECISIONS-LOG.md` created with a template (date, decision, reason, alternatives, author).
15. `docs/adr/0001-stack.md` recording the stack choice.

## Out of scope
Any business tables or features. Authentication (F03).

## Acceptance criteria
1. Fresh clone → `pnpm i && docker compose up -d && pnpm db:migrate && pnpm dev` → web on `localhost:3000`, API `GET /v1/health` returns `200 {"status":"ok"}`, `GET /v1/ready` returns 200 only when DB is reachable (503 otherwise).
2. `pnpm lint && pnpm typecheck && pnpm test` pass locally and in CI on a PR.
3. An intentionally thrown error in a test route returns `application/problem+json` with `code`, `title`, `status`, `requestId` and **no** stack trace.
4. A log line containing `{ user: { email: "a@b.com" } }` is emitted with the email redacted.
5. Missing required env var at API start → process exits non-zero with a message naming the variable.
6. `cdk synth` succeeds for `dev`; `cdk-nag` reports no unsuppressed errors.
7. Merge to `main` deploys to `dev` and the health endpoint is reachable through CloudFront over HTTPS.
8. Worker processes a `ping` message once even if delivered twice (idempotency test).
9. Containers run as non-root (verified in a test or CI step).

## Tests
Unit (config validation, error filter, redaction), integration (`/v1/ready` with and without DB via Testcontainers), worker idempotency test, CI pipeline itself.
