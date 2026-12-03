# MBA on AWS

The CDK app synthesizes thirteen stacks per stage. Network, Security, Auth, Registry, Storage, Data, Messaging, Migration, Compute, Rotation, Edge and Observability deploy to Mumbai (`ap-south-1`). Waf deploys to `us-east-1`, the control-plane region required for a CloudFront web ACL. CloudFront serves the configured HTTPS application hostname and the AWS-assigned viewer hostname. The custom regional origin requires a certificate and DNS zone. WAF request sampling and CloudFront application-response caching are disabled.

## Check locally

From the repository root with Node 22 and a frozen pnpm install, run:

```sh
pnpm --filter @mba/infra typecheck
pnpm --filter @mba/infra synth
```

Synthesis uses non-routable example inputs with a synthetic account number when no deployment inputs are set. The assembly and per-stack AwsSolutions reports are under `infra/cdk.out/`. The CDK CLI fails on unsuppressed errors. CI performs this check without AWS credentials.

## Prepare an account

Use an AWS Organizations account per stage and a short-lived SSO operator role. Bootstrap each account in Mumbai and N. Virginia. Replace shell placeholders with your account and stage.

```sh
pnpm --filter @mba/infra exec cdk bootstrap aws://ACCOUNT/ap-south-1 aws://ACCOUNT/us-east-1
```

1. Activate cost-allocation tag `env`. Enable ECR **enhanced scanning** in Mumbai for `mba/*` and configure continuous scanning. Enable AWS Config recording and a delivery channel in Mumbai before installing the managed rules. An organization that already provides CloudTrail, GuardDuty and AWS Config rules can set `MBA_CENTRAL_SECURITY=true` to use those controls. Check their coverage in each account.
2. Create and DNS-validate a public ACM certificate **in Mumbai** for the origin name, e.g. `origin.dev.<your-domain>`. Supply the ID and name of the public Route 53 hosted zone that contains it. Compute owns the origin alias record. Obtain the ID of the `com.amazonaws.global.cloudfront.origin-facing` AWS-managed prefix list in Mumbai. Allow enough security group quota for its weight.
3. Configure GitHub environments `dev`, `staging` and `prod` in their matching accounts. Restrict deployment branches to `main` and require reviewers for staging and production. OIDC trusts the repository/environment subject and STS audience. When an account already has a GitHub OIDC provider, set `MBA_OIDC_PROVIDER_ARN` in the bootstrap shell and corresponding GitHub environment. The operator must deploy the Security stack once before GitHub can assume the release role:

   ```sh
   pnpm --filter @mba/infra exec cdk deploy mba-dev-Security -c stage=dev -c account=ACCOUNT
   ```

4. Set the following GitHub **environment variables** in each environment:

   | Variable                                        | Value                                                                                                                                                             |
   | ----------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
   | `MBA_DEPLOY_ROLE_ARN`                           | Security stack output `ReleaseRoleArn`                                                                                                                            |
   | `MBA_ORIGIN_DOMAIN`                             | Origin certificate hostname                                                                                                                                       |
   | `MBA_CERTIFICATE_ARN`                           | Regional ACM certificate ARN                                                                                                                                      |
   | `MBA_ORIGIN_PREFIX_LIST`                        | Mumbai CloudFront origin-facing managed prefix list ID                                                                                                            |
   | `MBA_HOSTED_ZONE_ID`, `MBA_HOSTED_ZONE_NAME`    | Route 53 zone ID and DNS name                                                                                                                                     |
   | `MBA_WEB_ORIGIN`                                | Exact browser origin allowed for signed upload PUT requests. For an AWS-assigned hostname, use the distribution origin after first deployment and update Storage. |
   | `MBA_CENTRAL_SECURITY`, `MBA_OIDC_PROVIDER_ARN` | Optional settings described above                                                                                                                                 |

5. Protect main with the CI jobs and one approving review. The release workflow builds immutable SHA-tagged images, waits for all scans, runs the migration task in private subnets and checks both container exits. Only then does it update services and probe CloudFront health. The staging and prod promotion path uses GitHub environment approval. Deploying Compute manually bypasses the release sequence.

## Operations

- **Database access.** A one-off privileged bootstrap container creates the database roles and installs pgvector. The migrator owns schema changes. The API receives the app login. The worker also receives the system login for explicit scheduler fan-out and usage roll-ups. Tenant jobs, including ping, use the app login. Migration 0001 forces row-level security and grants the app and system roles only SELECT and INSERT on audit records. Before deploying F02, confirm the target Aurora administrator can provision `mba_system` with BYPASSRLS, or have an authorized database administrator provision that role during bootstrap. The release stops if this prerequisite fails. Verify `rolbypassrls` and `rolsuper` in pg_catalog.pg_roles before promoting to another environment. All PostgreSQL connections from ECS verify the RDS certificate and hostname. The rotation stack installs a hosted single-user rotation every 30 days after the roles exist. On app secret rotation, refresh the API and worker tasks (refresh the worker after system secret rotation) with ECS force-new-deployment and check readiness and a ping receipt. ECS injects new credentials when a task starts.
- **Ingress.** The ALB accepts HTTPS only from CloudFront origin-facing addresses. A Secrets Manager header restricts access to the distribution. For origin-header rotation, create a second generated secret and temporarily allow both values in the listener, update the distribution, wait for deployment and verify health, then remove the old listener value and retire the old secret. Incoming TLS terminates inside each task via an API-image sidecar that proxies to the app on loopback. ALB uses task security groups for target identity and supports self-signed target certificates. Never log the origin header.
- **Alerts.** Subscribe the on-call notification destination to Observability's `AlertTopicArn` and confirm delivery. Validate 5xx, latency, Aurora, SES and budget alarms. Inspect Messaging DLQ queue-depth alarms and route them into on-call monitoring.
- **Staging restore drill.** Select a UTC time inside Aurora's restorable window. Restore `mba-staging` to a uniquely named cluster using point-in-time restore in Mumbai, the same KMS key, isolated subnet group and database security group. Provision a private Serverless v2 writer. Use a disposable private task and the restored database credentials in effect at the selected time. Check schema version and a known ping receipt without writing to the original cluster. Record target time, elapsed time and recovery results. Remove the drill task and restored cluster after review. Run a drill before production onboarding.
- **Later integrations.** Verify the dedicated delivery MAIL FROM domain and feedback handling for F15, and check Mumbai Bedrock model eligibility for F08. Store integration credentials in Secrets Manager.
- **Account ownership.** In a shared account there can only be one GitHub OIDC provider, regional GuardDuty detector and Config recorder. Use the import and central-security settings and check isolation before deployment.

## Cognito and SES setup

Create a separate Google OAuth web application per stage. Its authorized redirect URI is `https://<login-host>/oauth2/idpresponse`. Store its client ID and secret as JSON fields `client_id` and `client_secret` in a Mumbai Secrets Manager secret. The deployment only needs its ARN. CloudFormation resolves the credential when configuring the Google identity provider. When rotating that secret, update the Cognito identity provider to pick up the new value.

| GitHub environment variable  | Required value                                                                                                                                                                                        |
| ---------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `MBA_COGNITO_DOMAIN_NAME`    | Login hostname inside the public Route 53 zone, e.g. `login.dev.example.com`. Cognito requires its parent (here `dev.example.com`) to resolve to a public A record **before** custom-domain creation. |
| `MBA_WEB_ORIGIN`             | HTTPS app origin on a subdomain of the login hostname, e.g. `https://app.login.dev.example.com`. Manage every subdomain under this passkey RP domain as trusted infrastructure.                       |
| `MBA_VIEWER_CERTIFICATE_ARN` | Issued ACM public certificate **in us-east-1** covering both exact viewer names (login and app). This certificate is separate from the Mumbai ALB origin certificate.                                 |
| `MBA_GOOGLE_SECRET_ARN`      | Complete Secrets Manager ARN in the deployment account in Mumbai; its region, account, name and random ARN suffix are required.                                                                       |
| `MBA_SES_IDENTITY_ARN`       | Verified SES sender identity ARN in Mumbai. Use a verified email address or a DKIM-verified domain containing the sender address.                                                                     |
| `MBA_SES_FROM_EMAIL`         | Sender email covered by the SES identity. Request production SES access for delivery to arbitrary recipients. In a dev sandbox, verify the OTP test recipient too.                                    |

Populate these variables in the bootstrap shell as well as the release environment. Redeploy Security for an upgraded installation so its release role can verify the selected SES identity. Before triggering a release, check the custom domain prerequisites with `dig A <login-host-parent>`, `aws acm describe-certificate --region us-east-1 --certificate-arn <viewer-arn>` and `aws sesv2 get-email-identity --region ap-south-1 --email-identity <identity-name>`. Configure SES identity verification/DKIM and Cognito service-linked role creation in the account. Confirm the app and login hostnames have no conflicting Route 53/CloudFront records. Auth creates the login A alias. Edge creates the application A and AAAA aliases. The callback is `<web-origin>/auth/callback` and logout redirects to `<web-origin>/`. The WebAuthn RP is the login hostname so the managed login and the app can use the same passkeys. [Cognito custom domains](https://docs.aws.amazon.com/cognito/latest/developerguide/cognito-user-pools-add-custom-domain.html) · [Cognito WebAuthn](https://docs.aws.amazon.com/cognito/latest/developerguide/amazon-cognito-user-pools-authentication-flow-methods.html) · [SES email configuration](https://docs.aws.amazon.com/cognito/latest/developerguide/user-pool-email.html)

The Essentials pool enables email OTP, passkeys with user verification and Google federation with verified email mapping. Cognito requires PASSWORD in the pool-level first-factor list; the public client enables choice-based user auth and OAuth authorization-code flow with PKCE. SMS and required MFA are disabled. The client enables existence-error prevention, token revocation and 30-day refresh-token rotation with a 10-second grace period. Access and ID tokens last 15 minutes. Risk-based threat protection requires the Plus tier. Confirm a native OTP sign-in, Google sign-in, browser passkey enrollment and reauthentication against the deployed pool before production promotion.

Only the web service receives the generated 256-bit session cookie key. Coordinate key replacement with a web service rollout and expect active sessions encrypted with the old key to sign in again. The API uses the access token to request user-scoped directory actions. The worker reconciles interrupted deletions using pool-scoped `AdminGetUser` and `AdminDeleteUser`.

## Cost planning

These are planning ranges in USD/month, excluding taxes and support. Enter the selected Mumbai prices and measured traffic into the [AWS Pricing Calculator](https://calculator.aws/) before enabling a stage. These estimates are not quotes from a saved calculator project.

| Stage   | Starting workload and monthly planning range                                                                                                                                                                                                                                   |
| ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Dev     | Lean profile: two AZs, one NAT, no interface endpoints (AWS API traffic goes through the NAT), three 0.25 vCPU / 0.5 GiB tasks, one writer that auto-pauses at 0 ACU when idle (first query after a pause waits about 15 s), light storage/logs and one ALB. Roughly $110–200. |
| Staging | One NAT, same endpoints, six floor tasks, one 0.5–2 ACU writer, production-like monitoring. Roughly $350–900.                                                                                                                                                                  |
| Prod    | Three NATs, same endpoints, six floor tasks, writer and reader at 2+ ACUs, larger logging/backup allowance. Roughly $850–2,500 before traffic-dependent charges.                                                                                                               |

Use 730 hours/month for baseline compute, NAT and endpoint-hours. Add WAF requests, CloudFront transfer, load balancer LCUs, KMS calls, AWS Config evaluations, GuardDuty, Aurora I/O/storage/backups, S3 and Internet egress with your own volumes. Budgets send an alert at 80% of each configured monthly amount and do not cap spend.

## Removing a dev installation

Confirm the account ID, CDK stage, backups and data-retention owner before destructive operations. Pause release automation. Review the dependency order with `pnpm --filter @mba/infra exec cdk list -c stage=dev -c account=ACCOUNT`. Destroy only the dev stacks in reverse dependency order. State buckets, keys and images can be retained, and Aurora takes a final snapshot. Inventory retained resources, Route 53 records and secrets before separately authorizing deletion. Preserve shared bootstrap resources, certificates, OIDC trust and organization-level security controls used by other workloads.
