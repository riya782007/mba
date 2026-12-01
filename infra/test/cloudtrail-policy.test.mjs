import { App, aws_elasticloadbalancingv2 as elb, Stack } from 'aws-cdk-lib';
import { Template } from 'aws-cdk-lib/assertions';
import { afterEach, expect, it, vi } from 'vitest';

import { data } from '../src/data';
import { network, security } from '../src/foundation';
import { observability } from '../src/observability';
import { readSettings } from '../src/settings';

afterEach(() => vi.unstubAllEnvs());

it('grants the dev audit trail access to its encryption key', () => {
  vi.stubEnv('MBA_CENTRAL_SECURITY', 'false');
  const account = '111111111111';
  const app = new App({ context: { account, stage: 'dev' } });
  const settings = readSettings(app);
  const net = network(settings);
  const keys = security(settings);
  const db = data(settings, net, keys);
  const alb = new elb.ApplicationLoadBalancer(
    settings.stack('TestAlb'),
    'Alb',
    {
      vpc: net.vpc,
    },
  );
  observability(settings, keys, db.cluster, alb);

  const stack = Stack.of(keys.data);
  const keyId = stack.getLogicalId(keys.data.node.defaultChild);
  const resource = Template.fromStack(stack).toJSON().Resources[keyId];
  const statements = resource.Properties.KeyPolicy.Statement;
  const principal = { Service: 'cloudtrail.amazonaws.com' };

  expect(statements).toContainEqual({
    Effect: 'Allow',
    Principal: principal,
    Action: 'kms:GenerateDataKey*',
    Resource: '*',
    Condition: {
      StringEquals: {
        'aws:SourceArn': `arn:aws:cloudtrail:ap-south-1:${account}:trail/mba-dev-audit`,
      },
      StringLike: {
        'kms:EncryptionContext:aws:cloudtrail:arn': `arn:aws:cloudtrail:*:${account}:trail/mba-dev-audit`,
      },
    },
  });
  expect(statements).toContainEqual({
    Effect: 'Allow',
    Principal: principal,
    Action: 'kms:DescribeKey',
    Resource: '*',
  });
});
