import {
  App,
  Aspects,
  aws_iam as iam,
  CfnOutput,
  Duration,
  RemovalPolicy,
  Stack,
  Tags,
} from 'aws-cdk-lib';
import { AwsSolutionsChecks } from 'cdk-nag';
import { z } from 'zod';

const issuer = 'oidc.vercel.com/rungnna';
const audience = 'https://vercel.com/rungnna';
const model = 'anthropic.claude-haiku-4-5-20251001-v1:0';
const profile = 'in.' + model;
const region = 'ap-south-1';

// Separate entry point. The full AWS hosting app must never create this role
// implicitly, and this stack has no network, database or storage dependencies.
export function vercelBedrock(app: App, callerAccount?: string) {
  const account = z
    .string()
    .regex(/^\d{12}$/)
    .parse(app.node.tryGetContext('workloadAccount'));
  const environment = z
    .enum(['development', 'production'])
    .parse(app.node.tryGetContext('environment'));
  const provider = z
    .enum(['reuse', 'create'])
    .parse(app.node.tryGetContext('provider'));

  if (callerAccount && callerAccount !== account)
    throw new Error('CDK credentials do not match the workload account');

  const stack = new Stack(app, `mba-${environment}-vercel-bedrock`, {
    env: { account, region },
    terminationProtection: true,
  });
  Tags.of(stack).add('app', 'mba');
  Tags.of(stack).add('env', environment);

  // IAM issuers are shared across the account. Never delete a shared issuer
  // when removing this role. Reuse requires the exact team issuer and audience.
  let providerArn = `arn:aws:iam::${account}:oidc-provider/${issuer}`;
  if (provider === 'create') {
    const oidc = new iam.CfnOIDCProvider(stack, 'VercelTeam', {
      url: 'https://' + issuer,
      clientIdList: [audience],
    });
    oidc.applyRemovalPolicy(RemovalPolicy.RETAIN);
    providerArn = oidc.attrArn;
  }

  const subject = 'owner:rungnna:project:mba-api:environment:' + environment;
  const profileArn =
    `arn:aws:bedrock:${region}:${account}:inference-profile/` + profile;
  const destinations = ['ap-south-1', 'ap-south-2'].map(
    (r) => `arn:aws:bedrock:${r}::foundation-model/${model}`,
  );
  // Converse (text and images) uses InvokeModel. The underlying models are
  // allowed only in a call through the named India inference profile.
  const invoke = new iam.PolicyDocument({
    statements: [
      new iam.PolicyStatement({
        actions: ['bedrock:InvokeModel'],
        resources: [profileArn],
      }),
      new iam.PolicyStatement({
        actions: ['bedrock:InvokeModel'],
        resources: destinations,
        conditions: {
          StringEquals: { 'bedrock:InferenceProfileArn': profileArn },
        },
      }),
    ],
  });
  const role = new iam.Role(stack, 'ApiInference', {
    assumedBy: new iam.FederatedPrincipal(
      providerArn,
      {
        StringEquals: {
          [issuer + ':aud']: audience,
          [issuer + ':sub']: subject,
        },
      },
      'sts:AssumeRoleWithWebIdentity',
    ),
    maxSessionDuration: Duration.hours(1),
    inlinePolicies: { IndiaInference: invoke },
  });
  new CfnOutput(stack, 'InferenceRoleArn', { value: role.roleArn });
  new CfnOutput(stack, 'TextModelId', { value: profile });
  new CfnOutput(stack, 'Region', { value: region });
  Aspects.of(stack).add(new AwsSolutionsChecks({ reports: true }));
  return stack;
}

if (require.main === module) {
  const app = new App();
  vercelBedrock(app, process.env.CDK_DEFAULT_ACCOUNT);
  app.synth();
}
