import { App, CfnOutput, Stack, type StackProps, Tags } from 'aws-cdk-lib';
import { z } from 'zod';

export type Stage = 'dev' | 'staging' | 'prod';

export function readSettings(app: App) {
  const ctx = (key: string, env: string, fallback: string): string =>
    z
      .string()
      .min(1)
      .parse(app.node.tryGetContext(key) ?? process.env[env] ?? fallback);
  const stage = z
    .enum(['dev', 'staging', 'prod'])
    .parse(ctx('stage', 'MBA_STAGE', 'dev'));
  const account = ctx('account', 'CDK_DEFAULT_ACCOUNT', '111111111111');
  const prefix = `mba-${stage}`;
  // Offline synthesis is deterministic. Deployment requires the operator's real account and origin.
  const settings = {
    stage,
    dailyReports: z
      .array(z.strictObject({ orgId: z.uuid(), userId: z.uuid() }))
      .max(50)
      .refine(
        (entries) =>
          new Set(entries.map((e) => e.orgId.toLowerCase())).size ===
          entries.length,
        'Only one daily export per organization',
      )
      .parse(JSON.parse(process.env.MBA_DAILY_REPORTS ?? '[]')),
    prefix,
    account,
    image: ctx('imageTag', 'MBA_IMAGE_TAG', 'bootstrap'),
    origin: ctx('originDomain', 'MBA_ORIGIN_DOMAIN', 'origin.example.invalid'),
    cert: ctx(
      'certificateArn',
      'MBA_CERTIFICATE_ARN',
      `arn:aws:acm:ap-south-1:${account}:certificate/00000000-0000-0000-0000-000000000000`,
    ),
    zone: ctx('hostedZoneId', 'MBA_HOSTED_ZONE_ID', 'ZEXAMPLE000000'),
    zoneName: ctx('hostedZoneName', 'MBA_HOSTED_ZONE_NAME', 'example.invalid'),
    prefixList: ctx(
      'originPrefixList',
      'MBA_ORIGIN_PREFIX_LIST',
      'pl-00000000000000000',
    ),
    webOrigin: ctx(
      'webOrigin',
      'MBA_WEB_ORIGIN',
      'https://app.login.example.invalid',
    ),
    loginHost: ctx(
      'loginDomain',
      'MBA_COGNITO_DOMAIN_NAME',
      'login.example.invalid',
    ),
    viewerCert: ctx(
      'viewerCertificateArn',
      'MBA_VIEWER_CERTIFICATE_ARN',
      `arn:aws:acm:us-east-1:${account}:certificate/00000000-0000-0000-0000-000000000000`,
    ),
    sesFrom: ctx('sesFrom', 'MBA_SES_FROM_EMAIL', 'login@example.invalid'),
    sesIdentityArn: ctx(
      'sesIdentityArn',
      'MBA_SES_IDENTITY_ARN',
      `arn:aws:ses:ap-south-1:${account}:identity/example.invalid`,
    ),
    googleSecretArn: ctx(
      'googleSecretArn',
      'MBA_GOOGLE_SECRET_ARN',
      `arn:aws:secretsmanager:ap-south-1:${account}:secret:mba/google-XXXXXX`,
    ),
  };
  const site = new URL(settings.webOrigin);
  if (
    site.protocol !== 'https:' ||
    site.origin !== settings.webOrigin ||
    site.port ||
    !site.hostname.endsWith('.' + settings.loginHost) ||
    !settings.loginHost.endsWith('.' + settings.zoneName) ||
    !settings.viewerCert.startsWith(
      `arn:aws:acm:us-east-1:${account}:certificate/`,
    ) ||
    !settings.sesIdentityArn.startsWith(
      `arn:aws:ses:ap-south-1:${account}:identity/`,
    )
  ) {
    throw new Error(
      'Use an HTTPS web origin under the Cognito custom hostname in the configured hosted zone, a us-east-1 viewer certificate and a Mumbai SES identity in this account',
    );
  }
  const identityName = settings.sesIdentityArn.split(':identity/')[1];
  const sender = z.email().parse(settings.sesFrom);
  if (sender !== identityName && sender.split('@')[1] !== identityName)
    throw new Error(
      'SES identity must match the configured sender email or its domain',
    );
  if (
    !settings.googleSecretArn.startsWith(
      `arn:aws:secretsmanager:ap-south-1:${account}:secret:`,
    )
  )
    throw new Error(
      'Google credentials must be a Mumbai secret in this account',
    );
  for (const region of ['ap-south-1', 'us-east-1'])
    app.node.setContext(
      `availability-zones:account=${account}:region=${region}`,
      ['a', 'b', 'c'].map((suffix) => region + suffix),
    );
  const stack = (id: string, region = 'ap-south-1', extra: StackProps = {}) => {
    // Synthesize without AZ lookups or credentials. AZ ordering is account-specific.
    const resource = new Stack(app, `${prefix}-${id}`, {
      env: { account, region },
      crossRegionReferences: true,
      ...extra,
    });
    for (const [key, value] of Object.entries({
      app: 'mba',
      env: stage,
      owner: 'mba',
      'data-classification': 'confidential',
    }))
      Tags.of(resource).add(key, value);
    return resource;
  };
  return { ...settings, stack };
}

export type Settings = ReturnType<typeof readSettings>;
export function output(stack: Stack, key: string, value: string) {
  return new CfnOutput(stack, key, { value });
}
