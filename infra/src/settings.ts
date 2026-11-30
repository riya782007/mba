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
      'https://app.example.invalid',
    ),
  };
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
