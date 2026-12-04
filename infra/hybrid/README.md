# MBA dev — hybrid AWS stack

`mba-dev-hybrid.yaml` is deployed as CloudFormation stack **`mba-dev-hybrid`** in `ap-south-1`, with termination protection on (DECISIONS-LOG #9). It contains only usage-billed resources:

| Resource                                                            | Purpose                                                                                                                                |
| ------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| IAM OIDC provider `oidc.vercel.com/rungnna` + role `mba-dev-vercel` | Vercel `mba-web` (production and preview) gets one-hour AWS credentials. No stored keys.                                               |
| Bedrock permissions                                                 | Claude Haiku 4.5 via `in.` profile (Mumbai and Hyderabad) and Titan Text Embeddings V2 only.                                           |
| S3 `mba-dev-files-777539904420`                                     | Private files under `org/<org_id>/`. SSE-S3, versioned, TLS only, old versions expire after 30 days. Retained if the stack is deleted. |
| SES identity `newvora.in` + configuration set `mba-dev`             | Briefing and approval email. DKIM CNAMEs must be added at GoDaddy (DNS for newvora.in).                                                |
| Budget `account-monthly-guard`                                      | Emails at 80% of $15 actual or 100% forecast, account-wide.                                                                            |

Update: `aws cloudformation deploy --region ap-south-1 --stack-name mba-dev-hybrid --template-file infra/hybrid/mba-dev-hybrid.yaml --capabilities CAPABILITY_NAMED_IAM --parameter-overrides BudgetEmail=<email>`

Vercel env (set): `AWS_REGION`, `AWS_ROLE_ARN`, `AI_PROVIDER` (`fake` until Bedrock access is enabled), `MBA_FILES_BUCKET`, `MBA_EMAIL_FROM_DOMAIN`, `MBA_SES_CONFIGURATION_SET`.

## Sign-in stack `mba-dev-auth`

The F03 preview uses a retained Cognito Essentials pool in Mumbai, the prefix domain `https://mba-dev-newvora.auth.ap-south-1.amazoncognito.com` and a public managed-login client. The default template accepts password and passkey sign-in. Set `WebOrigin` to the exact stable web alias. The client allows the alias and localhost callback and logout URLs. Apply changes to the existing stack after reviewing a CloudFormation change set. A replacement of the pool or client requires a separate migration decision.

Cognito managed login uses the MBA wordmark and light palette from the hybrid auth template. For a branding rollout, verify that the change set updates `LoginBranding` in place and preserves the live stack parameter values, including the SES settings. After applying it, start sign-in from the app to review the hosted email and code screens.

| Optional stack inputs               | Activation                                                                                                                                                                                                                                                                          |
| ----------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `SesIdentityArn` and `SesFromEmail` | Supply both after the Mumbai SES identity shows **Verified for sending**. The sender address must be covered by that identity. This switches delivery to SES and enables email OTP. The SES sandbox also requires a verified recipient.                                             |
| `GoogleCredentialsArn`              | Store the OAuth web application's `client_id` and `client_secret` in a Mumbai Secrets Manager secret. Register `https://mba-dev-newvora.auth.ap-south-1.amazoncognito.com/oauth2/idpresponse` with Google. Providing the ARN enables the provider and maps verified email and name. |
| `EnableDeletionWorker=true`         | After the hybrid OIDC provider exists, this creates the separate pool-scoped worker role and emits `DeletionWorkerRoleArn`.                                                                                                                                                         |

The preview web alias and Cognito prefix domain have different WebAuthn relying parties. The account page lists and removes existing passkeys. If Cognito returns its own domain for enrollment, the page directs the user to managed sign-in. The full AWS deployment uses a web host beneath the Cognito custom domain for enrollment directly on the account page.

## Vercel projects

- **mba-web**, rooted at `apps/web`, uses `WEB_ORIGIN` and `API_ORIGIN` for the branch aliases, `COGNITO_DOMAIN`, `COGNITO_USER_POOL_ID`, `COGNITO_CLIENT_ID` and a private 64-hex `SESSION_ENCRYPTION_KEY`. Use distinct keys for separate environments.
- **mba-api**, rooted at `apps/api`, uses the same pool and client IDs, `DATABASE_URL` for `mba_app` through the Supabase transaction pooler on port 6543 and `NODE_OPTIONS=--experimental-require-module` on the Vercel Node 22 runtime. Claude's preview uses `sslmode=require&uselibpqcompat=true`. Pin the Supabase CA and require certificate verification before production. Only the worker needs `SYSTEM_DATABASE_URL`.
- **mba-worker** is an optional Mumbai function rooted at `apps/worker`. It drains due account deletions. It uses a separate OIDC role with `AdminGetUser` and `AdminDeleteUser` on this pool. It opens a database connection only for a signed job. The web and API projects require no directory administration permissions.

### Activate deletion retries

1. Use a production deployment of the dedicated `rungnna/mba-worker` project. The AWS trust policy names that project and the Vercel production environment. In its production scope, set `AWS_ROLE_ARN` from `DeletionWorkerRoleArn`, `COGNITO_USER_POOL_ID`, and `SYSTEM_DATABASE_URL` for the dev `mba_system` role. Use the Supabase transaction pooler and verified TLS. Set `ACCOUNT_JOB_HMAC_KEY` to a newly generated 32-byte hex secret. Store secrets as sensitive settings.
2. Enable Supabase Cron, pg_net, Vault and pgcrypto in the dev project. Store the same hex key in Vault under `mba_account_job_key` and the worker's stable HTTPS origin under `mba_account_job_origin`. If Vercel deployment protection applies, store the worker project's automation bypass secret as `mba_worker_protection_bypass`.
3. Run [the schedule SQL](schedule-account-deletions.sql) as the scheduler owner. Every five minutes, the job sends a timestamped, signed POST with no account IDs. The worker leases pending rows, checks the immutable Cognito subject and closes its connections. Interrupted work becomes eligible again when its lease expires. Check the status in `net._http_response` while validating the schedule. A successful invocation returns 204. Disable the schedule with `select cron.unschedule('mba-account-deletions')` before removing the worker.

### Manual dev smoke test

After email OTP is active, use a disposable mailbox eligible for SES delivery and sign in from the protected web preview. Enter the emailed code, verify arrival at `/orgs`, then open **Account**. Confirm the verified email and save a Hindi preference. Sign out and sign in again. Confirm the same account ID in `GET /api/me`, the saved language, and both sign-in events. Record the deployment revision and outcome without the address, codes or tokens. Test Google and the managed passkey option once each provider is configured. For account deletion, use a disposable account with no sole-owned organizations and verify removal in Cognito and anonymization in Supabase.
