import {
  aws_certificatemanager as acm,
  aws_ec2 as ec2,
  aws_ecr as ecr,
  aws_ecs as ecs,
  aws_elasticloadbalancingv2 as elb,
  aws_iam as iam,
  aws_kms as kms,
  aws_logs as logs,
  aws_route53 as route53,
  aws_route53_targets as targets,
  aws_s3 as s3,
  aws_secretsmanager as sm,
  aws_sqs as sqs,
  Duration,
  Stack,
} from 'aws-cdk-lib';
import { NagSuppressions } from 'cdk-nag';

import { type Authentication } from './auth';
import { type Database } from './data';
import { type Keys, type Network } from './foundation';
import { output, type Settings } from './settings';

type Repos = Record<'api' | 'web' | 'worker', ecr.Repository>;
const principal = () => new iam.ServicePrincipal('ecs-tasks.amazonaws.com');

function logDriver(stack: Stack, c: Settings, k: Keys, name: string) {
  const logGroup = new logs.LogGroup(stack, `${name}Logs`, {
    logGroupName: `/mba/${c.stage}/${name}`,
    encryptionKey: k.logs,
    retention:
      c.stage === 'prod'
        ? logs.RetentionDays.ONE_YEAR
        : logs.RetentionDays.ONE_MONTH,
  });
  return ecs.LogDrivers.awsLogs({ logGroup, streamPrefix: name });
}

function dbFields(s: sm.ISecret) {
  return {
    PGUSER: ecs.Secret.fromSecretsManager(s, 'username'),
    PGPASSWORD: ecs.Secret.fromSecretsManager(s, 'password'),
  };
}

function executionPolicy(task: ecs.FargateTaskDefinition) {
  const role = task.executionRole;
  if (!role) throw new Error('A registry image requires an execution role');
  NagSuppressions.addResourceSuppressions(
    role,
    [
      {
        id: 'AwsSolutions-IAM5',
        reason:
          'Fargate obtains ECR authorization tokens via the resource-less GetAuthorizationToken API. Stream suffixes and KMS data key operation variants are assigned by AWS.',
      },
    ],
    true,
  );
}

export function migration(
  c: Settings,
  n: Network,
  k: Keys,
  db: Database,
  repos: Repos,
) {
  const stack = c.stack('Migration');
  const cluster = new ecs.Cluster(stack, 'Cluster', {
    clusterName: c.prefix,
    vpc: n.vpc,
    containerInsightsV2: ecs.ContainerInsights.ENHANCED,
  });
  const task = new ecs.FargateTaskDefinition(stack, 'MigrationTask', {
    family: `${c.prefix}-migrate`,
    cpu: 256,
    memoryLimitMiB: 512,
    taskRole: new iam.Role(stack, 'TaskRole', {
      roleName: `${c.prefix}-migration-task`,
      assumedBy: principal(),
    }),
    executionRole: new iam.Role(stack, 'ExecutionRole', {
      roleName: `${c.prefix}-migration-execution`,
      assumedBy: principal(),
    }),
  });
  const shared = {
    image: ecs.ContainerImage.fromEcrRepository(repos.api, c.image),
    user: 'node',
    logging: logDriver(stack, c, k, 'migration'),
    environment: {
      PGHOST: db.cluster.clusterEndpoint.hostname,
      PGDATABASE: 'mba',
    },
  };
  const bootstrap = task.addContainer('bootstrap', {
    ...shared,
    essential: false,
    command: ['node', '/app/infra/runtime/bootstrap.cjs'],
    secrets: {
      ...dbFields(db.bootstrap),
      MBA_MIGRATOR_PASSWORD: ecs.Secret.fromSecretsManager(
        db.migrator,
        'password',
      ),
      MBA_APP_PASSWORD: ecs.Secret.fromSecretsManager(db.app, 'password'),
      MBA_SYSTEM_PASSWORD: ecs.Secret.fromSecretsManager(db.system, 'password'),
    },
  });
  const migrate = task.addContainer('migrate', {
    ...shared,
    command: [
      'node',
      '/app/infra/runtime/run.cjs',
      '/app/node_modules/@mba/db/dist/migrate.js',
    ],
    secrets: dbFields(db.migrator),
  });
  migrate.addContainerDependencies({
    container: bootstrap,
    condition: ecs.ContainerDependencyCondition.SUCCESS,
  });
  NagSuppressions.addResourceSuppressions(task, [
    {
      id: 'AwsSolutions-ECS2',
      reason:
        'Only the cluster hostname and database name are in the environment. All credentials are ECS secret references.',
    },
  ]);
  executionPolicy(task);
  output(stack, 'ClusterName', cluster.clusterName);
  output(stack, 'MigrationTaskArn', task.taskDefinitionArn);
  output(
    stack,
    'SubnetIds',
    n.vpc.privateSubnets.map((s) => s.subnetId).join(','),
  );
  output(stack, 'TaskSecurityGroup', n.tasks.securityGroupId);
  return cluster;
}

export function compute(
  c: Settings,
  n: Network,
  k: Keys,
  db: Database,
  repos: Repos,
  cluster: ecs.Cluster,
  ping: sqs.Queue,
  auth: Authentication,
  reports: sqs.Queue | undefined,
  exportsBucket: s3.IBucket,
) {
  const stack = c.stack('Compute');
  const secretKey = kms.Key.fromKeyArn(stack, 'SecretKey', k.secrets.keyArn);
  const cookieKey = sm.Secret.fromSecretAttributes(stack, 'WebCookieKey', {
    secretCompleteArn: auth.sessionKey.secretArn,
    encryptionKey: secretKey,
  });
  const taskGroup = ec2.SecurityGroup.fromSecurityGroupId(
    stack,
    'ServiceNetwork',
    n.tasks.securityGroupId,
  );
  const albSG = new ec2.SecurityGroup(stack, 'AlbIngress', {
    vpc: n.vpc,
    allowAllOutbound: false,
  });
  albSG.addIngressRule(
    ec2.Peer.prefixList(c.prefixList),
    ec2.Port.tcp(443),
    'CloudFront origin-facing prefix list',
  );
  const alb = new elb.ApplicationLoadBalancer(stack, 'Origin', {
    vpc: n.vpc,
    internetFacing: true,
    securityGroup: albSG,
    dropInvalidHeaderFields: true,
  });
  // ALB access logs support SSE-S3 only; business-data buckets use CMKs.
  // https://docs.aws.amazon.com/elasticloadbalancing/latest/application/enable-access-logging.html
  const accessLogs = new s3.Bucket(stack, 'AlbAccessLogs', {
    encryption: s3.BucketEncryption.S3_MANAGED,
    blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
    enforceSSL: true,
    lifecycleRules: [
      { expiration: Duration.days(c.stage === 'prod' ? 365 : 30) },
    ],
  });
  alb.logAccessLogs(accessLogs);
  NagSuppressions.addResourceSuppressions(accessLogs, [
    {
      id: 'AwsSolutions-S1',
      reason:
        'Final ALB access-log sink. Recursively logging this bucket would create an unbounded stream.',
    },
  ]);
  const zone = route53.HostedZone.fromHostedZoneAttributes(stack, 'Zone', {
    hostedZoneId: c.zone,
    zoneName: c.zoneName,
  });
  new route53.ARecord(stack, 'OriginDns', {
    zone,
    recordName: c.origin,
    target: route53.RecordTarget.fromAlias(new targets.LoadBalancerTarget(alb)),
  });
  const cert = acm.Certificate.fromCertificateArn(
    stack,
    'RegionalCertificate',
    c.cert,
  );
  const listener = alb.addListener('OriginHttps', {
    port: 443,
    open: false,
    certificates: [cert],
    sslPolicy: elb.SslPolicy.RECOMMENDED_TLS,
    defaultAction: elb.ListenerAction.fixedResponse(403),
  });
  // Permit only our distribution even when another AWS account sends traffic via CloudFront.
  // https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/restrict-access-to-load-balancer.html
  const originSecret = new sm.Secret(stack, 'OriginVerification', {
    encryptionKey: secretKey,
    generateSecretString: { excludePunctuation: true },
  });
  const originHeader = elb.ListenerCondition.httpHeader('X-MBA-Origin', [
    originSecret.secretValue.unsafeUnwrap(),
  ]);
  for (const name of ['api', 'web', 'worker'] as const) {
    const task = new ecs.FargateTaskDefinition(stack, `${name}Task`, {
      family: `${c.prefix}-${name}`,
      cpu: 256,
      memoryLimitMiB: 512,
    });
    const port = name === 'api' ? 3001 : 3000;
    const path = name === 'api' ? '/v1/ready' : '/health';
    const healthScript =
      name === 'worker'
        ? 'node dist/health.js'
        : `node -e "fetch('http://127.0.0.1:${port}${path}').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"`;
    task.addContainer(name, {
      image: ecs.ContainerImage.fromEcrRepository(repos[name], c.image),
      user: 'node',
      logging: logDriver(stack, c, k, name),
      ...(name !== 'web' && {
        command: ['node', '/app/infra/runtime/run.cjs', '/app/dist/main.js'],
        secrets: {
          ...dbFields(db.app),
          ...(name === 'worker' && {
            MBA_SYSTEM_USER: ecs.Secret.fromSecretsManager(
              db.system,
              'username',
            ),
            MBA_SYSTEM_PASSWORD: ecs.Secret.fromSecretsManager(
              db.system,
              'password',
            ),
          }),
        },
      }),
      ...(name === 'web' && {
        secrets: {
          SESSION_ENCRYPTION_KEY: ecs.Secret.fromSecretsManager(cookieKey),
        },
      }),
      environment: {
        COGNITO_USER_POOL_ID: auth.poolId,
        ...(name !== 'worker' && {
          COGNITO_DOMAIN: auth.domain,
          COGNITO_CLIENT_ID: auth.clientId,
        }),
        ...(name === 'web' && {
          WEB_ORIGIN: c.webOrigin,
          API_ORIGIN: c.webOrigin,
        }),
        NODE_ENV: 'production',
        ...(name === 'web'
          ? { HOSTNAME: '127.0.0.1' }
          : { PGHOST: db.cluster.clusterEndpoint.hostname, PGDATABASE: 'mba' }),
        ...(name === 'worker' ? { QUEUE_URL: ping.queueUrl } : {}),
        ...(name === 'worker' && reports
          ? {
              ERP_REPORT_QUEUE_URL: reports.queueUrl,
              ERP_EXPORT_BUCKET: exportsBucket.bucketName,
            }
          : {}),
      },
      healthCheck: {
        command: ['CMD-SHELL', healthScript],
        startPeriod: Duration.seconds(45),
        interval: Duration.seconds(30),
        timeout: Duration.seconds(5),
      },
    });
    if (name !== 'worker')
      task.addContainer('tls', {
        image: ecs.ContainerImage.fromEcrRepository(repos.api, c.image),
        user: 'node',
        logging: logDriver(stack, c, k, `${name}-tls`),
        command: ['node', '/app/infra/runtime/tls.cjs', String(port)],
        portMappings: [{ containerPort: 8443 }],
      });
    executionPolicy(task);
    if (name === 'worker') {
      ping.grantConsumeMessages(task.taskRole);
      if (reports) {
        reports.grantConsumeMessages(task.taskRole);
        task.taskRole.addToPrincipalPolicy(
          new iam.PolicyStatement({
            actions: ['s3:PutObject'],
            resources: c.dailyReports.map((r) =>
              exportsBucket.arnForObjects(
                'erp/daily/' + r.orgId.toLowerCase() + '/*.json',
              ),
            ),
            conditions: { StringEquals: { 's3:if-none-match': '*' } },
          }),
        );
        task.taskRole.addToPrincipalPolicy(
          new iam.PolicyStatement({
            actions: ['kms:GenerateDataKey'],
            resources: [k.storage.keyArn],
          }),
        );
      }
      // Only the durable deletion reconciler needs Cognito administrative access.
      task.taskRole.addToPrincipalPolicy(
        new iam.PolicyStatement({
          actions: ['cognito-idp:AdminGetUser', 'cognito-idp:AdminDeleteUser'],
          resources: [auth.poolArn],
        }),
      );
      NagSuppressions.addResourceSuppressions(
        task.taskRole,
        [
          {
            id: 'AwsSolutions-IAM5',
            reason:
              'Queue key use is restricted to encrypted SQS delivery. Conditional PutObject covers only dated JSON files under configured tenant prefixes.',
          },
        ],
        true,
      );
    }
    const service = new ecs.FargateService(stack, `${name}Service`, {
      cluster,
      serviceName: `${c.prefix}-${name}`,
      taskDefinition: task,
      minHealthyPercent: 100,
      desiredCount: c.stage === 'dev' ? 1 : 2,
      assignPublicIp: false,
      vpcSubnets: { subnetType: ec2.SubnetType.PRIVATE_WITH_EGRESS },
      securityGroups: [taskGroup],
      circuitBreaker: { rollback: true },
    });
    const scaling = service.autoScaleTaskCount({
      minCapacity: c.stage === 'dev' ? 1 : 2,
      maxCapacity: c.stage === 'prod' ? 12 : 4,
    });
    scaling.scaleOnCpuUtilization('Cpu', { targetUtilizationPercent: 65 });
    if (name !== 'worker') {
      const group = new elb.ApplicationTargetGroup(stack, `${name}Targets`, {
        vpc: n.vpc,
        port: 8443,
        protocol: elb.ApplicationProtocol.HTTPS,
        targetType: elb.TargetType.IP,
        targets: [
          service.loadBalancerTarget({
            containerName: 'tls',
            containerPort: 8443,
          }),
        ],
        healthCheck: { path, protocol: elb.Protocol.HTTPS },
        deregistrationDelay: Duration.seconds(30),
      });

      listener.addTargetGroups(`${name}Route`, {
        priority: name === 'api' ? 10 : 20,
        conditions:
          name === 'api'
            ? [
                originHeader,
                elb.ListenerCondition.pathPatterns(['/v1/*', '/webhooks/*']),
              ]
            : [originHeader],
        targetGroups: [group],
      });
      scaling.scaleOnRequestCount('Requests', {
        targetGroup: group,
        requestsPerTarget: 1000,
      });
    }
    NagSuppressions.addResourceSuppressions(task, [
      {
        id: 'AwsSolutions-ECS2',
        reason:
          'Environment variables contain nonsecret service configuration only. PostgreSQL passwords are injected separately from Secrets Manager.',
      },
    ]);
  }
  NagSuppressions.addResourceSuppressions(originSecret, [
    {
      id: 'AwsSolutions-SMG4',
      reason:
        'Rotation of the shared origin header must be coordinated between the listener and distribution to avoid outage; see the two-header rotation runbook.',
    },
  ]);
  return { alb, originSecret };
}
