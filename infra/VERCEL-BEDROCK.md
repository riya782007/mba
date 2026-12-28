# Vercel API access to Amazon Bedrock

This optional CDK entry point serves the existing `rungnna/mba-api` Vercel project.
It runs independently of the 13 AWS hosting stacks in `src/app.ts`. Use it for
the bill reader and dashboard. The current Neon database, Vercel projects, IAM
roles, model subscriptions, storage and networking are outside this stack.

## What the template creates

- A one-hour IAM role for one Vercel environment. Trust matches the team issuer
  `https://oidc.vercel.com/rungnna`, audience `https://vercel.com/rungnna` and
  the full subject `owner:rungnna:project:mba-api:environment:development` or
  its explicitly selected `production` equivalent. No preview or web project.
- A single inline policy for non-streaming `bedrock:InvokeModel` through
  `in.anthropic.claude-haiku-4-5-20251001-v1:0` in Mumbai. Access to the
  Mumbai and Hyderabad foundation models requires the exact profile ARN.
  No direct model calls, embeddings, Marketplace subscription or S3 grants.
- Only with `provider=create`, a retained IAM OIDC provider. Check for the team
  issuer first. With `provider=reuse`, the existing provider and its audience
  must already be configured. Manage the provider in one stack per account.
  Do not switch modes on an existing stack without reviewing the resulting diff.
- Outputs `InferenceRoleArn`, `Region` and `TextModelId`. There are no keys or
  stored credentials. The stack requests termination protection.

## Check without deploying

Run from the repository root with Node 22 and the pinned pnpm version.
The test suite synthesizes the optional stack offline for both environments.
The normal hosting app and its deploy command do not include this stack.

```sh
pnpm install --frozen-lockfile
pnpm --filter @mba/infra typecheck
pnpm --filter @mba/infra test
```

For a standalone template on an unsigned development machine, use a synthetic
account. Use a separate output directory so the main assembly stays intact.

```sh
pnpm --filter @mba/infra exec cdk synth --strict \
  --app "pnpm exec tsx src/vercel-bedrock.ts" \
  --output cdk.out/vercel-bedrock \
  -c workloadAccount=111111111111 \
  -c environment=development -c provider=reuse
```

Explicitly select the workload account. If CDK supplies a caller account, the
stack rejects a mismatch. This check does not identify an Organizations
management account. Check the selected identity independently. Never use a
management or identity administration account for this deployment.

## Review before activation

1. Use a dedicated workload account and verify the source region, model access,
   service quotas, budget alerts and approved processing geography. Confirm
   the profile's current destination list before deploying. A listed profile
   does not establish invocation rights. Check Vercel's actual token settings
   for a matching team issuer and subject without printing tokens.
2. Confirm the target account is bootstrapped in Mumbai and use the intended
   provider mode. Run the standalone command with `diff` in place of `synth`
   and the verified workload account in place of the example. Review every
   IAM change and the provider lifecycle before any separate deployment.
3. The shared `AWS_ROLE_ARN` in the API can also supply credentials for catalogue
   media and saved bill photos. **Do not replace an existing storage role with
   this inference-only role.** If that role is in use, review its trust and
   integrate the scoped permissions in its owning stack or implement a separate
   inference credential setting before enabling Bedrock. The scaffold does not
   attach to or expand existing roles.
4. Only after review, a dedicated test environment with an appropriate role can
   use the outputs for `AWS_ROLE_ARN`, `AWS_REGION` and `AI_TEXT_MODEL_ID` with
   `AI_PROVIDER=bedrock`. Keep cross-region opt-in off. Check that the AWS-only
   application changes from PR #114 are present. Use synthetic bills and
   consented test shops before handling real invoices. Model calls cost money.
5. To roll back an integration, restore the prior API configuration and verify
   manual purchase entry, photos and reports. Remove role usage before removing
   any stack. A retained provider may still serve other deployments.

References include [Vercel OIDC for AWS](https://vercel.com/docs/oidc/aws)
and [Bedrock cross-region inference](https://docs.aws.amazon.com/bedrock/latest/userguide/cross-region-inference.html).
