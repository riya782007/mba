import {
  aws_budgets as budgets,
  aws_cloudtrail as ct,
  aws_cloudwatch as cw,
  aws_cloudwatch_actions as actions,
  aws_config as config,
  aws_elasticloadbalancingv2 as elb,
  aws_guardduty as guardduty,
  aws_iam as iam,
  aws_rds as rds,
  aws_sns as sns,
} from 'aws-cdk-lib';
import { NagSuppressions } from 'cdk-nag';

import { type Keys } from './foundation';
import { output, type Settings } from './settings';

export function observability(
  c: Settings,
  k: Keys,
  cluster: rds.DatabaseCluster,
  alb: elb.ApplicationLoadBalancer,
) {
  const stack = c.stack('Observability');
  const encryptedTopic = new sns.Topic(stack, 'OpsAlerts', {
    masterKey: k.data,
    enforceSSL: true,
  });
  const topicPolicy = (service: string) => new iam.ServicePrincipal(service);
  encryptedTopic.grantPublish(topicPolicy('cloudwatch.amazonaws.com'));
  encryptedTopic.grantPublish(topicPolicy('budgets.amazonaws.com'));
  const metrics = [
    [
      'Alb5xx',
      alb.metrics.httpCodeTarget(elb.HttpCodeTarget.TARGET_5XX_COUNT, {
        statistic: 'Sum',
      }),
      5,
    ],
    ['AlbLatency', alb.metrics.targetResponseTime({ statistic: 'p95' }), 2],
    ['DatabaseCpu', cluster.metricCPUUtilization(), 80],
    ['DatabaseCapacity', cluster.metric('ACUUtilization'), 90],
    [
      'SesBounces',
      new cw.Metric({
        namespace: 'AWS/SES',
        metricName: 'Reputation.BounceRate',
        statistic: 'Maximum',
      }),
      0.02,
    ],
    [
      'SesComplaints',
      new cw.Metric({
        namespace: 'AWS/SES',
        metricName: 'Reputation.ComplaintRate',
        statistic: 'Maximum',
      }),
      0.001,
    ],
  ] as const;
  const dashboard = new cw.Dashboard(stack, 'Dashboard', {
    dashboardName: c.prefix,
  });
  for (const [id, metric, threshold] of metrics) {
    const alarm = metric.createAlarm(stack, id, {
      threshold,
      evaluationPeriods: 2,
      treatMissingData: cw.TreatMissingData.NOT_BREACHING,
    });
    alarm.addAlarmAction(new actions.SnsAction(encryptedTopic));
    dashboard.addWidgets(new cw.GraphWidget({ title: id, left: [metric] }));
  }
  new budgets.CfnBudget(stack, 'Budget', {
    budget: {
      budgetType: 'COST',
      timeUnit: 'MONTHLY',
      budgetLimit: {
        amount: c.stage === 'dev' ? 600 : c.stage === 'prod' ? 2500 : 900,
        unit: 'USD',
      },
      costFilters: { TagKeyValue: [`user:env$${c.stage}`] },
    },
    notificationsWithSubscribers: [
      {
        notification: {
          notificationType: 'ACTUAL',
          comparisonOperator: 'GREATER_THAN',
          threshold: 80,
          thresholdType: 'PERCENTAGE',
        },
        subscribers: [
          { subscriptionType: 'SNS', address: encryptedTopic.topicArn },
        ],
      },
    ],
  });
  // Per-account security services are created once in dedicated environment accounts. Organizations
  // with centrally managed detectors/recorders opt into those existing controls at deployment.
  if (process.env.MBA_CENTRAL_SECURITY !== 'true') {
    new guardduty.CfnDetector(stack, 'Detector', {
      enable: true,
      findingPublishingFrequency: 'FIFTEEN_MINUTES',
    });
    const trailName = `${c.prefix}-audit`;
    const trailArn = (region: string) =>
      `arn:aws:cloudtrail:${region}:${c.account}:trail/${trailName}`;
    const cloudTrail = new iam.ServicePrincipal('cloudtrail.amazonaws.com');
    // A multi-region trail uses its home ARN as the source and regional ARNs in the encryption context.
    // https://docs.aws.amazon.com/awscloudtrail/latest/userguide/create-kms-key-policy-for-cloudtrail.html
    k.data.addToResourcePolicy(
      new iam.PolicyStatement({
        principals: [cloudTrail],
        actions: ['kms:GenerateDataKey*'],
        resources: ['*'],
        conditions: {
          StringEquals: { 'aws:SourceArn': trailArn(stack.region) },
          StringLike: {
            'kms:EncryptionContext:aws:cloudtrail:arn': trailArn('*'),
          },
        },
      }),
    );
    k.data.addToResourcePolicy(
      new iam.PolicyStatement({
        principals: [cloudTrail],
        actions: ['kms:DescribeKey'],
        resources: ['*'],
      }),
    );
    const trail = new ct.Trail(stack, 'Trail', {
      trailName,
      encryptionKey: k.data,
      sendToCloudWatchLogs: true,
      cloudWatchLogsRetention: 30,
      isMultiRegionTrail: true,
    });
    NagSuppressions.addResourceSuppressions(
      trail,
      [
        {
          id: 'AwsSolutions-S1',
          reason:
            'Dedicated CloudTrail audit destination already records cryptographically validated management events.',
        },
        {
          id: 'AwsSolutions-IAM5',
          reason:
            'CloudTrail writes dynamically named log streams in the dedicated audit group.',
        },
      ],
      true,
    );
    // AWS Config recorder and delivery channel are account-wide prerequisites for managed rules.
    new config.ManagedRule(stack, 'BlockPublicBuckets', {
      identifier:
        config.ManagedRuleIdentifiers.S3_BUCKET_LEVEL_PUBLIC_ACCESS_PROHIBITED,
    });
    new config.ManagedRule(stack, 'EncryptedStorage', {
      identifier: config.ManagedRuleIdentifiers.RDS_STORAGE_ENCRYPTED,
    });
  }
  output(stack, 'AlertTopicArn', encryptedTopic.topicArn);
}
