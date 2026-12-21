import {
  aws_cloudwatch as cw,
  aws_ec2 as ec2,
  aws_iam as iam,
  aws_kms as kms,
  aws_rds as rds,
  aws_scheduler as scheduler,
  aws_secretsmanager as sm,
  aws_sqs as sqs,
  Duration,
  RemovalPolicy,
} from 'aws-cdk-lib';
import { NagSuppressions } from 'cdk-nag';

import { type Keys, type Network } from './foundation';
import { type Settings } from './settings';

export function data(c: Settings, n: Network, k: Keys) {
  const stack = c.stack('Data');
  const secretKey = kms.Key.fromKeyArn(stack, 'SecretKey', k.secrets.keyArn);
  const dbGroup = new ec2.SecurityGroup(stack, 'DatabaseIngress', {
    vpc: n.vpc,
  });
  dbGroup.addIngressRule(n.tasks, ec2.Port.tcp(5432));
  const bootstrapSecret = new rds.DatabaseSecret(
    stack,
    'BootstrapCredentials',
    { username: 'mba_bootstrap', dbname: 'mba', encryptionKey: secretKey },
  );
  const engine = rds.DatabaseClusterEngine.auroraPostgres({
    version: rds.AuroraPostgresEngineVersion.VER_16_10,
  });
  const cluster = new rds.DatabaseCluster(stack, 'Aurora', {
    clusterIdentifier: c.prefix,
    engine,
    credentials: rds.Credentials.fromSecret(bootstrapSecret),
    defaultDatabaseName: 'mba',
    vpc: n.vpc,
    vpcSubnets: { subnetType: ec2.SubnetType.PRIVATE_ISOLATED },
    securityGroups: [dbGroup],
    writer: rds.ClusterInstance.serverlessV2('writer', {
      enablePerformanceInsights: true,
      publiclyAccessible: false,
    }),
    readers:
      c.stage === 'prod'
        ? [
            rds.ClusterInstance.serverlessV2('reader', {
              enablePerformanceInsights: true,
              publiclyAccessible: false,
              scaleWithWriter: true,
            }),
          ]
        : [],
    storageEncrypted: true,
    storageEncryptionKey: k.data,
    // 0 ACU lets the dev cluster auto-pause when idle (Aurora PostgreSQL 16.3+).
    // https://docs.aws.amazon.com/AmazonRDS/latest/AuroraUserGuide/aurora-serverless-v2-auto-pause.html
    serverlessV2MinCapacity:
      c.stage === 'prod' ? 2 : c.stage === 'dev' ? 0 : 0.5,
    serverlessV2MaxCapacity: c.stage === 'prod' ? 32 : 8,
    deletionProtection: c.stage !== 'dev',
    removalPolicy: RemovalPolicy.SNAPSHOT,
    backup: { retention: Duration.days(c.stage === 'prod' ? 35 : 7) },
    enablePerformanceInsights: true,
    performanceInsightEncryptionKey: k.data,
    cloudwatchLogsExports: ['postgresql'],
    parameterGroup: new rds.ParameterGroup(stack, 'Parameters', {
      engine,
      parameters: { log_min_duration_statement: '500', 'rds.force_ssl': '1' },
    }),
  });
  const rotationCheck = [
    {
      id: 'AwsSolutions-SMG4',
      reason:
        'The Rotation stack adds a 30-day hosted rotation schedule for this secret after the bootstrap migration creates its SQL role.',
    },
  ];
  NagSuppressions.addResourceSuppressions(bootstrapSecret, rotationCheck);
  NagSuppressions.addResourceSuppressions(cluster, [
    {
      id: 'AwsSolutions-RDS6',
      reason:
        'MBA uses per-role Secrets Manager credentials with scheduled rotation as specified by the database architecture.',
    },
    ...(c.stage === 'dev'
      ? [
          {
            id: 'AwsSolutions-RDS10',
            reason:
              'Development is disposable; CloudFormation snapshots the cluster on removal. Staging and production enforce deletion protection.',
          },
        ]
      : []),
  ]);
  const makeSecret = (name: string) => {
    const credential = new rds.DatabaseSecret(stack, name, {
      username: `mba_${name}`,
      dbname: 'mba',
      encryptionKey: secretKey,
    });
    NagSuppressions.addResourceSuppressions(credential, rotationCheck);
    return credential.attach(cluster);
  };
  const bootstrap = cluster.secret;
  if (!bootstrap) throw new Error('Aurora must have a generated credential');
  return {
    cluster,
    dbGroup,
    bootstrap,
    app: makeSecret('app'),
    system: makeSecret('system'),
    migrator: makeSecret('migrator'),
  };
}
export type Database = ReturnType<typeof data>;

// Installed only after the one-off database bootstrap has created each role.
// https://docs.aws.amazon.com/secretsmanager/latest/userguide/rotating-secrets.html
export function rotations(c: Settings, n: Network, db: Database, k: Keys) {
  const stack = c.stack('Rotation');
  const rotationSG = new ec2.SecurityGroup(stack, 'RotationSG', { vpc: n.vpc });
  new ec2.CfnSecurityGroupIngress(stack, 'DbIngress', {
    groupId: db.dbGroup.securityGroupId,
    sourceSecurityGroupId: rotationSG.securityGroupId,
    ipProtocol: 'tcp',
    fromPort: 5432,
    toPort: 5432,
  });
  new ec2.CfnSecurityGroupIngress(stack, 'EndpointIngress', {
    groupId: n.endpoints.securityGroupId,
    sourceSecurityGroupId: rotationSG.securityGroupId,
    ipProtocol: 'tcp',
    fromPort: 443,
    toPort: 443,
  });
  stack.addTransform('AWS::SecretsManager-2024-09-16');
  for (const [name, secret] of Object.entries({
    app: db.app,
    system: db.system,
    migrator: db.migrator,
    bootstrap: db.bootstrap,
  })) {
    new sm.CfnRotationSchedule(stack, name, {
      secretId: secret.secretArn,
      rotateImmediatelyOnUpdate: false,
      rotationRules: { automaticallyAfterDays: 30 },
      hostedRotationLambda: {
        rotationType: 'PostgreSQLSingleUser',
        kmsKeyArn: k.secrets.keyArn,
        vpcSecurityGroupIds: rotationSG.securityGroupId,
        vpcSubnetIds: n.vpc.privateSubnets.map((s) => s.subnetId).join(','),
      },
    });
  }
}
export function messaging(c: Settings, k: Keys) {
  const stack = c.stack('Messaging');
  const queue = (name: string, seconds: number) => {
    const props = {
      encryption: sqs.QueueEncryption.KMS,
      encryptionMasterKey: k.data,
      enforceSSL: true,
    };
    const dlq = new sqs.Queue(stack, `${name}DLQ`, {
      ...props,
      queueName: `${c.prefix}-${name}-dlq`,
      retentionPeriod: Duration.days(14),
    });
    dlq
      .metricApproximateNumberOfMessagesVisible()
      .createAlarm(stack, `${name}Alarm`, {
        threshold: 0,
        evaluationPeriods: 1,
        comparisonOperator: cw.ComparisonOperator.GREATER_THAN_THRESHOLD,
      });
    NagSuppressions.addResourceSuppressions(dlq, [
      {
        id: 'AwsSolutions-SQS3',
        reason:
          'This is the terminal dead-letter queue with a visible-message alarm.',
      },
    ]);
    return new sqs.Queue(stack, name, {
      ...props,
      queueName: `${c.prefix}-${name}`,
      visibilityTimeout: Duration.seconds(seconds),
      deadLetterQueue: { queue: dlq, maxReceiveCount: 5 },
    });
  };
  const queues = {
    ingestion: queue('ingestion', 300),
    notifications: queue('notifications', 60),
    scheduler: queue('scheduler', 120),
    integrations: queue('integrations', 120),
    ping: queue('ping', 60),
    reports: c.dailyReports.length ? queue('reports', 120) : undefined,
  };
  const role = new iam.Role(stack, 'SchedulerRole', {
    assumedBy: new iam.ServicePrincipal('scheduler.amazonaws.com'),
  });
  role.addToPolicy(
    new iam.PolicyStatement({
      actions: ['sqs:SendMessage'],
      resources: [
        queues.scheduler.queueArn,
        ...(queues.reports ? [queues.reports.queueArn] : []),
      ],
    }),
  );
  role.addToPolicy(
    new iam.PolicyStatement({
      actions: ['kms:GenerateDataKey', 'kms:Decrypt'],
      resources: [k.data.keyArn],
    }),
  );
  // Later jobs handle fan-out. Keep heartbeat traffic separate from tenant ping messages.
  new scheduler.CfnSchedule(stack, 'QuarterHourly', {
    scheduleExpression: 'rate(15 minutes)',
    flexibleTimeWindow: { mode: 'OFF' },
    target: {
      arn: queues.scheduler.queueArn,
      roleArn: role.roleArn,
      input: JSON.stringify({ type: 'scheduler.tick', version: 1 }),
    },
  });
  if (queues.reports) {
    for (const { orgId, userId } of c.dailyReports) {
      new scheduler.CfnSchedule(stack, 'Report' + orgId.replaceAll('-', ''), {
        scheduleExpression: 'cron(15 6 * * ? *)',
        scheduleExpressionTimezone: 'Asia/Kolkata',
        flexibleTimeWindow: { mode: 'OFF' },
        target: {
          arn: queues.reports.queueArn,
          roleArn: role.roleArn,
          input: JSON.stringify({
            type: 'erp.daily.v1',
            orgId,
            userId,
            scheduledAt: '<aws.scheduler.scheduled-time>',
          }),
          retryPolicy: {
            maximumEventAgeInSeconds: 3600,
            maximumRetryAttempts: 5,
          },
        },
      });
    }
  }
  return queues;
}
