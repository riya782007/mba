import {
  aws_ec2 as ec2,
  aws_ecr as ecr,
  aws_iam as iam,
  aws_kms as kms,
  aws_s3 as s3,
  Duration,
  RemovalPolicy,
} from 'aws-cdk-lib';
import { NagSuppressions } from 'cdk-nag';

import { output, type Settings } from './settings';

export function network(c: Settings) {
  const stack = c.stack('Network');
  const vpc = new ec2.Vpc(stack, 'Vpc', {
    // Development runs lean: two AZs, one NAT gateway, and no interface endpoints
    // (about 21 billable endpoint ENIs at three AZs). Staging and prod keep full isolation.
    maxAzs: c.stage === 'dev' ? 2 : 3,
    natGateways: c.stage === 'prod' ? 3 : 1,
    restrictDefaultSecurityGroup: false,
    subnetConfiguration: [
      { name: 'public', subnetType: ec2.SubnetType.PUBLIC },
      { name: 'services', subnetType: ec2.SubnetType.PRIVATE_WITH_EGRESS },
      { name: 'database', subnetType: ec2.SubnetType.PRIVATE_ISOLATED },
    ],
  });
  vpc.addFlowLog('FlowLogs');
  vpc.addGatewayEndpoint('S3', {
    service: ec2.GatewayVpcEndpointAwsService.S3,
  });
  const tasks = new ec2.SecurityGroup(stack, 'Tasks', { vpc });
  const endpoints = new ec2.SecurityGroup(stack, 'EndpointIngress', { vpc });
  endpoints.addIngressRule(tasks, ec2.Port.tcp(443));
  const interfaceEndpoints =
    c.stage === 'dev'
      ? {}
      : {
          Secrets: ec2.InterfaceVpcEndpointAwsService.SECRETS_MANAGER,
          Sqs: ec2.InterfaceVpcEndpointAwsService.SQS,
          Ecr: ec2.InterfaceVpcEndpointAwsService.ECR,
          EcrDocker: ec2.InterfaceVpcEndpointAwsService.ECR_DOCKER,
          Logs: ec2.InterfaceVpcEndpointAwsService.CLOUDWATCH_LOGS,
          Kms: ec2.InterfaceVpcEndpointAwsService.KMS,
          Bedrock: new ec2.InterfaceVpcEndpointService(
            'com.amazonaws.ap-south-1.bedrock-runtime',
            443,
          ),
        };
  for (const [name, service] of Object.entries(interfaceEndpoints)) {
    vpc.addInterfaceEndpoint(name, {
      service,
      open: false,
      privateDnsEnabled: true,
      securityGroups: [endpoints],
      subnets: { subnetType: ec2.SubnetType.PRIVATE_WITH_EGRESS },
    });
  }
  return { vpc, tasks, endpoints };
}
export type Network = ReturnType<typeof network>;

export function security(c: Settings) {
  const stack = c.stack('Security');
  const key = (id: string) =>
    new kms.Key(stack, id, {
      alias: `alias/${c.prefix}-${id.toLowerCase()}`,
      enableKeyRotation: true,
    });
  const keys = {
    data: key('Data'),
    storage: key('S3'),
    logs: key('Logs'),
    secrets: key('Secrets'),
  };
  keys.logs.addToResourcePolicy(
    new iam.PolicyStatement({
      principals: [new iam.ServicePrincipal('logs.ap-south-1.amazonaws.com')],
      actions: [
        'kms:Encrypt',
        'kms:Decrypt',
        'kms:ReEncrypt*',
        'kms:GenerateDataKey*',
        'kms:DescribeKey',
      ],
      resources: ['*'],
      conditions: {
        ArnLike: {
          'kms:EncryptionContext:aws:logs:arn': `arn:aws:logs:ap-south-1:${c.account}:log-group:/mba/${c.stage}/*`,
        },
      },
    }),
  );
  const providerArn =
    process.env.MBA_OIDC_PROVIDER_ARN ||
    new iam.CfnOIDCProvider(stack, 'GitHub', {
      url: 'https://token.actions.githubusercontent.com',
      clientIdList: ['sts.amazonaws.com'],
    }).attrArn;
  const role = new iam.Role(stack, 'ReleaseRole', {
    roleName: `${c.prefix}-release`,
    assumedBy: new iam.FederatedPrincipal(
      providerArn,
      {
        StringEquals: {
          'token.actions.githubusercontent.com:aud': 'sts.amazonaws.com',
          'token.actions.githubusercontent.com:sub': `repo:riya782007/mba:environment:${c.stage}`,
        },
      },
      'sts:AssumeRoleWithWebIdentity',
    ),
  });
  const allow = (actions: string[], resources: string[]) =>
    role.addToPolicy(new iam.PolicyStatement({ actions, resources }));
  allow(['ses:GetEmailIdentity'], [c.sesIdentityArn]);
  // CDK bootstrap role ARNs and ECR/ECS release operations: https://docs.aws.amazon.com/cdk/v2/guide/bootstrapping-env.html
  allow(
    ['sts:AssumeRole'],
    ['deploy', 'file-publishing', 'image-publishing', 'lookup'].flatMap(
      (kind) =>
        ['ap-south-1', 'us-east-1'].map(
          (region) =>
            `arn:aws:iam::${c.account}:role/cdk-hnb659fds-${kind}-role-${c.account}-${region}`,
        ),
    ),
  );
  allow(
    [
      'ecr:GetAuthorizationToken',
      'ecr:GetRegistryScanningConfiguration',
      'ecs:DescribeTasks',
    ],
    ['*'],
  );
  allow(
    [
      'ecr:BatchCheckLayerAvailability',
      'ecr:InitiateLayerUpload',
      'ecr:UploadLayerPart',
      'ecr:CompleteLayerUpload',
      'ecr:PutImage',
      'ecr:DescribeImageScanFindings',
      'ecr:DescribeImages',
      'ecr:BatchGetImage',
    ],
    [`arn:aws:ecr:ap-south-1:${c.account}:repository/mba/${c.stage}/*`],
  );
  allow(
    ['cloudformation:DescribeStacks'],
    [`arn:aws:cloudformation:*:${c.account}:stack/${c.prefix}-*/*`],
  );
  allow(
    ['ecs:RunTask'],
    [
      `arn:aws:ecs:ap-south-1:${c.account}:task-definition/${c.prefix}-migrate:*`,
    ],
  );
  role.addToPolicy(
    new iam.PolicyStatement({
      actions: ['iam:PassRole'],
      resources: ['migration-task', 'migration-execution'].map(
        (name) => `arn:aws:iam::${c.account}:role/${c.prefix}-${name}`,
      ),
      conditions: {
        StringEquals: { 'iam:PassedToService': 'ecs-tasks.amazonaws.com' },
      },
    }),
  );
  NagSuppressions.addResourceSuppressions(
    role,
    [
      {
        id: 'AwsSolutions-IAM5',
        reason:
          'ECR authentication has no resource ARN; ECS task IDs and image digests are allocated at runtime. Scoped role, repository, task family and stack prefixes cover this release.',
      },
    ],
    true,
  );
  output(stack, 'ReleaseRoleArn', role.roleArn);
  return keys;
}
export type Keys = ReturnType<typeof security>;

export function registry(c: Settings) {
  const stack = c.stack('Registry');
  return Object.fromEntries(
    (['web', 'api', 'worker'] as const).map((name) => [
      name,
      new ecr.Repository(stack, name, {
        repositoryName: `mba/${c.stage}/${name}`,
        imageScanOnPush: true,
        imageTagMutability: ecr.TagMutability.IMMUTABLE,
        encryption: ecr.RepositoryEncryption.KMS,
        lifecycleRules: [{ maxImageCount: 40 }],
      }),
    ]),
  ) as Record<'web' | 'api' | 'worker', ecr.Repository>;
}

export function storage(c: Settings, keys: Keys) {
  const stack = c.stack('Storage');
  const shared = {
    encryption: s3.BucketEncryption.KMS,
    encryptionKey: keys.storage,
    blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
    enforceSSL: true,
    removalPolicy: RemovalPolicy.RETAIN,
  };
  const archive = new s3.Bucket(stack, 'Logs', {
    ...shared,
    objectOwnership: s3.ObjectOwnership.BUCKET_OWNER_PREFERRED,
    lifecycleRules: [
      { expiration: Duration.days(c.stage === 'prod' ? 365 : 90) },
    ],
  });
  const uploads = new s3.Bucket(stack, 'Uploads', {
    ...shared,
    serverAccessLogsBucket: archive,
    serverAccessLogsPrefix: 'uploads/',
    versioned: true,
    cors: [
      {
        allowedMethods: [s3.HttpMethods.PUT],
        allowedOrigins: [c.webOrigin],
        allowedHeaders: ['content-type', 'x-amz-*'],
      },
    ],
  });
  const exports = new s3.Bucket(stack, 'Exports', {
    ...shared,
    serverAccessLogsBucket: archive,
    serverAccessLogsPrefix: 'exports/',
    lifecycleRules: [{ expiration: Duration.days(7) }],
  });
  NagSuppressions.addResourceSuppressions(archive, [
    {
      id: 'AwsSolutions-S1',
      reason:
        'This bucket is the final access-log destination. Logging the destination to itself would recursively generate objects.',
    },
  ]);
  return { archive, uploads, exports };
}
