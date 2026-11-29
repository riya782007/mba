# 03 — AWS Infrastructure (CDK) Prompt

Build the AWS infrastructure for MBA as an AWS CDK (TypeScript) app in `/infra`. This is built as part of **F01** (skeleton + dev) and extended by later features (each feature lists any new resources). Read `01-master-context.md` and `02-architecture-and-conventions.md` first.

## 1. Accounts, environments, region

- Three environments: `dev`, `staging`, `prod`. Strongly preferred: **separate AWS accounts** per environment under AWS Organizations. If only one account is available, isolate by stack name prefix and tags, and record this as a risk in `DECISIONS-LOG.md`.
- Primary region: `ap-south-1` (Mumbai). Do not create data stores outside India.
- Tag every resource: `app=mba`, `env=<env>`, `owner=<team>`, `data-classification=<public|internal|confidential>`.

## 2. Stacks (one CDK stack per concern)

| Stack | Resources |
|---|---|
| `Network` | VPC across 3 AZs: public subnets (ALB, NAT), private-with-egress subnets (ECS tasks), isolated subnets (Aurora). NAT gateways: 1 in dev, 3 in prod. VPC endpoints: S3 (gateway), Secrets Manager, SQS, ECR (api + dkr), CloudWatch Logs, Bedrock Runtime, KMS. |
| `Security` | Customer-managed KMS keys (data, S3, logs, secrets); IAM roles for ECS tasks (least privilege, one role per service); GitHub Actions OIDC provider + deploy role restricted to this repo and environment branches. |
| `Data` | Aurora PostgreSQL Serverless v2 (PostgreSQL 16+; min ACU 0.5 dev / 2 prod), encryption with KMS, deletion protection + snapshot-on-delete in staging/prod, automated backups (7 days dev, 35 days prod), Performance Insights, IAM DB auth off (use Secrets Manager rotation), parameter group enabling `pgvector` (create extension in migration) and `log_min_duration_statement=500`. Database credentials for `mba_migrator`, `mba_app`, `mba_system` in Secrets Manager with rotation. |
| `Storage` | S3 buckets: `uploads` (notebook sources, attachments), `exports` (data exports, Tally exports, 7-day lifecycle), `logs`. All: Block Public Access, SSE-KMS, versioning on `uploads`, TLS-only bucket policy, CORS only for the web origin and only PUT for pre-signed uploads. |
| `Messaging` | SQS standard queues with DLQs: `ingestion` (notebook sources), `notifications` (emails), `scheduler` (briefings, advisor runs), `integrations` (webhook processing). Visibility timeouts sized per consumer; DLQ max receive 5; CloudWatch alarms on DLQ depth > 0. EventBridge Scheduler schedules (every 15 minutes → `scheduler` queue). |
| `Auth` | Cognito user pool (Essentials feature plan), app client for web (no client secret for public flows; or confidential client used by the Next.js server — choose and document), choice-based sign-in (`ALLOW_USER_AUTH`) with email OTP and passkeys, Google federation, custom domain for managed login (optional), SES as the email sender for Cognito (the default Cognito sender is limited to a small daily quota). |
| `Email` | SES domain identity with DKIM, custom MAIL FROM, configuration set with event destinations (bounce, complaint, delivery) → SNS → SQS `notifications-events`; dedicated sending domain e.g. `mail.<domain>`. Production access request is a manual step — document it. |
| `Compute` | ECR repositories (`web`, `api`, `worker`); ECS Fargate cluster; services `web` (Next.js standalone), `api`, `worker`; ALB with HTTPS (ACM cert), path routing (`/v1/*`, `/webhooks/*` → api; else → web); auto-scaling on CPU and request count; health checks; container insights. |
| `Edge` | CloudFront in front of the ALB, AWS WAF web ACL (AWS managed common rule set, known bad inputs, IP reputation, rate-based rule on `/v1/auth*` and `/webhooks/*`), security headers response policy (HSTS, X-Content-Type-Options, frame-ancestors none, strict Referrer-Policy, CSP set by the app). |
| `AI` | IAM permissions for Bedrock `InvokeModel`/`InvokeModelWithResponseStream`/`Converse` scoped to the configured model IDs / inference profiles; Textract and Transcribe permissions scoped to the `uploads` bucket prefix. Model IDs are SSM parameters, not code. |
| `Observability` | Log groups with retention (30 days dev, 365 days prod) and KMS; dashboards; alarms (5xx, latency, DLQ, Aurora CPU/ACU, SES bounce rate > 2%, complaint rate > 0.1%); AWS Budgets alert; CloudTrail (org-level if available); GuardDuty; AWS Config basic rules. |

## 3. Configuration

- All runtime config via SSM Parameter Store (non-secret) and Secrets Manager (secret). Services read them at start-up through `packages/config` (zod-validated; fail fast on missing values).
- Bedrock: the chat model and embedding model IDs are parameters. For chat models available in India via cross-Region inference, use an **India geographic** inference profile where available so prompts stay within India; document the choice. Embeddings: `amazon.titan-embed-text-v2:0` in-Region (`ap-south-1`), 1024 dimensions.
- Before hard-wiring any model, check the current Bedrock regional availability page and record the date checked in `DECISIONS-LOG.md`.

## 4. CI/CD

- GitHub Actions workflows: `ci.yml` (lint, typecheck, unit, integration with Testcontainers, build, OpenAPI diff, CDK synth + `cdk-nag`), `deploy.yml` (on merge to `main` → dev; manual approval → staging → prod).
- AWS access via GitHub OIDC role; no AWS keys in GitHub secrets.
- Database migrations run as a one-off ECS task using `mba_migrator` **before** the new API version starts; deployment stops if migration fails.
- Container images scanned (ECR enhanced scanning); fail on critical vulnerabilities.

## 5. Security baseline (must pass `cdk-nag` AwsSolutions pack; justify every suppression in code)

- Nothing publicly reachable except CloudFront → ALB. ALB security group accepts only the CloudFront managed prefix list.
- Aurora only reachable from ECS task security groups.
- Encryption at rest everywhere (KMS) and TLS in transit.
- Least-privilege IAM; no `*` resources except where AWS requires it (documented).
- Backups tested: a script/runbook to restore Aurora to a point in time in `staging`.

## 6. Deliverables

- `/infra` CDK app with the stacks above, parameterized by environment.
- `infra/README.md`: bootstrap steps, manual steps (SES production access, domain DNS, Cognito Google client credentials, Bedrock model access if required), cost estimate per environment (use the AWS Pricing Calculator; state assumptions), and teardown instructions for `dev`.
- `cdk synth` and `cdk-nag` run clean in CI.

## 7. Do not

- Do not create resources in other regions except where AWS requires (e.g. ACM certificate for CloudFront in `us-east-1`; WAF for CloudFront is global). Document each exception.
- Do not use the root account or long-lived IAM user keys.
- Do not enable public S3 access or public RDS endpoints, even in dev.
