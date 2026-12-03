# MBA dev — hybrid AWS stack

`mba-dev-hybrid.yaml` is deployed as CloudFormation stack **`mba-dev-hybrid`** in `ap-south-1`, with termination protection on (DECISIONS-LOG #7). It contains only usage-billed resources:

| Resource                                                            | Purpose                                                                                                                                |
| ------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| IAM OIDC provider `oidc.vercel.com/rungnna` + role `mba-dev-vercel` | Vercel `mba-web` (production and preview) gets one-hour AWS credentials. No stored keys.                                               |
| Bedrock permissions                                                 | Claude Haiku 4.5 via `in.` profile (Mumbai and Hyderabad) and Titan Text Embeddings V2 only.                                           |
| S3 `mba-dev-files-777539904420`                                     | Private files under `org/<org_id>/`. SSE-S3, versioned, TLS only, old versions expire after 30 days. Retained if the stack is deleted. |
| SES identity `newvora.in` + configuration set `mba-dev`             | Briefing and approval email. DKIM CNAMEs must be added at GoDaddy (DNS for newvora.in).                                                |
| Budget `account-monthly-guard`                                      | Emails at 80% of $15 actual or 100% forecast, account-wide.                                                                            |

Update: `aws cloudformation deploy --region ap-south-1 --stack-name mba-dev-hybrid --template-file infra/hybrid/mba-dev-hybrid.yaml --capabilities CAPABILITY_NAMED_IAM --parameter-overrides BudgetEmail=<email>`

Vercel env (set): `AWS_REGION`, `AWS_ROLE_ARN`, `AI_PROVIDER` (`fake` until Bedrock access is enabled), `MBA_FILES_BUCKET`, `MBA_EMAIL_FROM_DOMAIN`, `MBA_SES_CONFIGURATION_SET`.
