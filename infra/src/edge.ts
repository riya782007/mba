import {
  aws_cloudfront as cf,
  aws_cloudfront_origins as origins,
  aws_iam as iam,
  aws_s3 as s3,
  aws_secretsmanager as sm,
  aws_wafv2 as waf,
  CfnParameter,
  Duration,
} from 'aws-cdk-lib';
import { NagSuppressions } from 'cdk-nag';

import { type Keys } from './foundation';
import { output, type Settings } from './settings';

export function wafStack(c: Settings) {
  const stack = c.stack('Waf', 'us-east-1');
  const visibility = (metricName: string) => ({
    sampledRequestsEnabled: false,
    cloudWatchMetricsEnabled: true,
    metricName,
  });
  const sets = [
    'AWSManagedRulesCommonRuleSet',
    'AWSManagedRulesKnownBadInputsRuleSet',
    'AWSManagedRulesAmazonIpReputationList',
  ];
  const rules: waf.CfnWebACL.RuleProperty[] = sets.map((name, priority) => ({
    name,
    priority,
    overrideAction: { none: {} },
    statement: { managedRuleGroupStatement: { vendorName: 'AWS', name } },
    visibilityConfig: visibility(name),
  }));
  const prefix = (value: string) => ({
    byteMatchStatement: {
      fieldToMatch: { uriPath: {} },
      positionalConstraint: 'STARTS_WITH',
      searchString: value,
      textTransformations: [{ priority: 0, type: 'LOWERCASE' }],
    },
  });
  rules.push({
    name: 'RateSensitivePaths',
    priority: 10,
    action: { block: {} },
    statement: {
      rateBasedStatement: {
        limit: 600,
        aggregateKeyType: 'IP',
        scopeDownStatement: {
          orStatement: {
            statements: [prefix('/v1/auth'), prefix('/webhooks/')],
          },
        },
      },
    },
    visibilityConfig: visibility('RateSensitivePaths'),
  });
  const acl = new waf.CfnWebACL(stack, 'WebAcl', {
    scope: 'CLOUDFRONT',
    defaultAction: { allow: {} },
    visibilityConfig: visibility('MBA'),
    rules,
  });
  output(stack, 'WebAclArn', acl.attrArn);
}

export function edge(
  c: Settings,
  secret: sm.ISecret,
  archive: s3.Bucket,
  k: Keys,
) {
  const stack = c.stack('Edge');
  const acl = new CfnParameter(stack, 'WebAclArn', {
    type: 'String',
    description: 'CloudFront Web ACL ARN output by the Waf stack',
    allowedPattern: 'arn:aws:wafv2:us-east-1:[0-9]{12}:global/webacl/.+',
  });
  const headers = new cf.ResponseHeadersPolicy(stack, 'SecurityHeaders', {
    securityHeadersBehavior: {
      contentTypeOptions: { override: true },
      strictTransportSecurity: {
        accessControlMaxAge: Duration.days(365),
        includeSubdomains: true,
        override: true,
      },
      frameOptions: { frameOption: cf.HeadersFrameOption.DENY, override: true },
      referrerPolicy: {
        referrerPolicy:
          cf.HeadersReferrerPolicy.STRICT_ORIGIN_WHEN_CROSS_ORIGIN,
        override: true,
      },
    },
  });
  const distribution = new cf.Distribution(stack, 'Distribution', {
    webAclId: acl.valueAsString,
    logBucket: archive,
    logFilePrefix: 'cloudfront/',
    enableLogging: true,
    logIncludesCookies: false,
    defaultBehavior: {
      origin: new origins.HttpOrigin(c.origin, {
        protocolPolicy: cf.OriginProtocolPolicy.HTTPS_ONLY,
        originSslProtocols: [cf.OriginSslPolicy.TLS_V1_2],
        customHeaders: { 'X-MBA-Origin': secret.secretValue.unsafeUnwrap() },
      }),
      cachePolicy: cf.CachePolicy.CACHING_DISABLED,
      originRequestPolicy: cf.OriginRequestPolicy.ALL_VIEWER_EXCEPT_HOST_HEADER,
      allowedMethods: cf.AllowedMethods.ALLOW_ALL,
      viewerProtocolPolicy: cf.ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
      responseHeadersPolicy: headers,
    },
    errorResponses: [{ httpStatus: 503, ttl: Duration.seconds(0) }],
  });
  // CloudFront log delivery uses its service principal with SSE-KMS buckets.
  // https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/standard-logging-legacy-s3.html
  k.storage.addToResourcePolicy(
    new iam.PolicyStatement({
      principals: [new iam.ServicePrincipal('delivery.logs.amazonaws.com')],
      actions: ['kms:GenerateDataKey*'],
      resources: ['*'],
      conditions: { StringEquals: { 'aws:SourceAccount': c.account } },
    }),
  );
  NagSuppressions.addResourceSuppressions(
    distribution,
    [
      {
        id: 'AwsSolutions-CFR4',
        reason:
          'The AWS-assigned *.cloudfront.net viewer hostname uses the service-managed certificate and its TLS policy. The origin is pinned to TLS 1.2.',
      },
      {
        id: 'AwsSolutions-CFR1',
        reason:
          'International founder access is intentional. Customer storage resides in Mumbai; the dynamic application responses use a disabled cache.',
      },
    ],
    true,
  );
  output(stack, 'HealthUrl', `https://${distribution.domainName}/v1/health`);
}
