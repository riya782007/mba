# 03b — Hosting on Vercel + Supabase (overrides AWS for now)

**Status: active from 2026-12-03 (DECISIONS-LOG #5, #7 hybrid).** Vercel + Supabase run the app and database. AWS (stack `mba-dev-hybrid`, `infra/hybrid/mba-dev-hybrid.yaml`) provides Bedrock AI, SES email and S3 files through role `mba-dev-vercel`, assumed with Vercel OIDC. No AWS keys are stored, and there are no idle AWS charges. The AWS account is waiting for service activation, so MBA runs on **Vercel** (compute) and **Supabase** (Postgres, auth, storage, queues, cron). Do not delete `/infra` or the AWS docs: MBA may move back to AWS later. That is why every cloud service sits behind an interface in `packages/*`, never called directly from feature code.

Where `03-aws-infrastructure.md` or a feature file names an AWS service, use the replacement below. Every rule in `01`/`02` (tenancy, RLS, money, approvals, audit, idempotency, no GET side-effects) still applies unchanged.

## 1. Environments

| Env | Vercel | Supabase | Notes |
|---|---|---|---|
| dev | team `rungnna`, project `mba-web` (and `mba-api` when added); previews per PR | Free org, project `mba-dev` (ref `cgddwfgnswjsgsfaygbw`, ap-south-1, Postgres 17) | Free projects pause after ~7 days without activity; resume them from the dashboard. 500 MB database limit. |
| staging / prod | Vercel **Pro** required before any paying customer (Hobby is non-commercial only) | Supabase **Pro** project per environment | Not created yet. Needs founder approval: about $20/user/month plus $25/project/month. |

Vercel function region: `bom1` (Mumbai), next to the database. Never store customer data outside India.

## 2. Service mapping

| Concern | AWS design | Vercel + Supabase design |
|---|---|---|
| Web (Next.js) | ECS Fargate + CloudFront | Vercel project, root `apps/web`. `next.config.mjs` drops `output: 'standalone'` when `VERCEL` is set. |
| API (NestJS/Fastify) | ECS Fargate behind ALB | Vercel Function on Fluid compute (zero-config NestJS) or Next.js route handlers calling the same NestJS modules. Decide in F03 and log it. Keep `apps/api` framework-agnostic: no long-lived timers and no in-memory state. |
| Database | Aurora PostgreSQL 16 | Supabase Postgres 17. **Same roles:** `mba_migrator` (owns schema), `mba_app` (NOBYPASSRLS), `mba_system` (BYPASSRLS, jobs only). FORCE RLS everywhere. |
| DB connections | RDS Proxy / direct | App and system roles use the **Supavisor transaction pooler** (port 6543). Every `set_config` must be transaction-local, as it already is. Migrations use the **session pooler** (port 5432). No prepared statements in transaction mode: set `prepare: false` or `pg` defaults. |
| Supabase Data API | — | **Not used for MBA tables.** `anon` and `authenticated` have no grants on `public.*`. All reads and writes go through the API as `mba_app`. Never grant MBA tables to `anon` or `authenticated`. |
| Auth | Cognito (email OTP, passkeys) | **Supabase Auth**: email OTP (magic code), Google, phone OTP later. The API verifies the access token against the project JWKS (`/auth/v1/.well-known/jwks.json`) with `jose`: issuer `https://<ref>.supabase.co/auth/v1`, audience `authenticated`, expiry. Use the `sub` claim as the identity. Column `app_user.cognito_sub` is renamed to `auth_subject` in the F03 migration. |
| Step-up (F14/F15) | `auth_time` ≤ 300 s | Same rule: the most recent `amr[].timestamp` in the access token must be ≤ 300 s old. Otherwise return 401 `STEP_UP_REQUIRED` and make the user sign in again with an OTP. |
| Queue + worker | SQS + ECS worker | **Supabase Queues (pgmq)**. Producers call `pgmq.send` in the same transaction as the business write (outbox for free). Consumer: `POST /internal/jobs/drain` on the API, which reads a batch with a visibility timeout, processes it idempotently (`job_execution`) and deletes or archives each message. After 5 failed reads, move the message to a `*_dlq` queue. |
| Schedules (briefings, retries) | EventBridge Scheduler | **pg_cron + pg_net** in Supabase calls `/internal/jobs/drain` (every minute) and `/internal/briefings/run` (hourly; it picks orgs whose local time matches). Vercel Hobby cron runs only daily, so do not rely on it. The internal endpoints require an HMAC header; the secret is stored in Supabase Vault and in Vercel env. |
| Files | S3 + KMS | **AWS S3 (hybrid):** private bucket `mba-dev-files-777539904420` (ap-south-1, SSE-S3, versioned, TLS-only). The API issues short-lived presigned URLs. Keys must be `org/<org_id>/...`, because the Vercel role is limited to that prefix. |
| Email (briefings, approvals) | SES | **AWS SES (hybrid):** identity `newvora.in` with DKIM, configuration set `mba-dev` (bounces and complaints suppressed). Send only `From: *@newvora.in`. `EmailSender` interface; dev/CI log to console. The account is in the SES sandbox (200/day, verified recipients only) until production access is granted. Supabase Auth emails use SES SMTP before launch. |
| AI (F08, F13, F15) | Bedrock Titan v2 + text models | **Built:** `@mba/ai` → `createAiProvider()`. Dev/CI use `AI_PROVIDER=fake`. Production uses `AI_PROVIDER=bedrock` with `AWS_ROLE_ARN` (Vercel OIDC role allowed only `bedrock:InvokeModel` on the configured models in ap-south-1). Record `usage` per call for F18 metering. |
| OCR / transcription | Textract / Transcribe | Interfaces only. Defer the provider choice to the feature that needs it. |
| Secrets | Secrets Manager | Vercel environment variables (type **sensitive**) and Supabase Vault. Never commit secrets. `.env.example` lists names only. |
| Observability | CloudWatch / X-Ray | Vercel logs, plus Supabase logs and advisors. Keep structured pino logs with request IDs. Sentry is optional later. |
| CI/CD | GitHub Actions → CDK | GitHub Actions runs `ci` as before. Vercel Git integration deploys previews and production. Migrations: the `migrate` job runs `pnpm db:migrate` on `main` with the `MIGRATION_DATABASE_URL` GitHub secret (session pooler, `mba_migrator`). |

## 3. Supabase project bootstrap (already done for `mba-dev`)

Run as `postgres` (outside migrations, because it sets passwords):

1. Create the roles `mba_migrator` (NOBYPASSRLS), `mba_app` (NOBYPASSRLS) and `mba_system` (BYPASSRLS), all with LOGIN, strong passwords and `search_path = public, extensions`.
2. `GRANT mba_migrator TO postgres`, `CREATE SCHEMA drizzle AUTHORIZATION mba_migrator`, `GRANT USAGE, CREATE ON SCHEMA public TO mba_migrator`, `GRANT USAGE ON SCHEMA public, extensions TO mba_app, mba_system`.
3. Create the extensions as `postgres`: `citext` in `public` (migrations reference `public.citext`) and `vector` in `extensions`. `pgcrypto` already exists.

Migrations then run as `mba_migrator`, so all MBA objects are owned by it and Supabase's default grants to `anon`/`authenticated` do not apply. After each migration, check that `get_advisors(security)` shows no new findings. The `citext` in `public` warning is known and accepted.

## 4. Do not

- Do not call `supabase-js` with the service-role key from the browser, or use the Data API for MBA tables.
- Do not use Supabase Edge Functions for business logic. Business logic stays in the TypeScript API so it can move back to AWS.
- Do not put long-running work in a request. Enqueue it.
- Do not create paid Vercel or Supabase resources without founder approval in `DECISIONS-LOG.md`.

## 5. Cost rules (hybrid)

- No always-on AWS resources: no NAT, load balancer, RDS, ECS, KMS keys or WAF in dev. Every AWS charge must follow usage.
- AI: default to the cheapest adequate model (Haiku via `in.`). Cap `maxTokens`. Embed each source chunk once and store the vector; never re-embed unchanged text (hash the chunk). Batch briefing generation per org per run. Record `usage` for F18.
- Email: one briefing email per owner per cadence. Use plain HTML (React Email) without images hosted on S3.
- Files: keep uploads under 25 MB in MVP. Old versions expire after 30 days.
- Budget `account-monthly-guard` emails at 80% of $15 actual or 100% forecast. Treat an alert as a stop-and-review signal.
