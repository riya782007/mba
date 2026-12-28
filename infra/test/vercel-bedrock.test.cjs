const assert = require('node:assert/strict');
const { test } = require('node:test');
const { App } = require('aws-cdk-lib');
const { Annotations, Match } = require('aws-cdk-lib/assertions');

require('tsx/cjs');
const { vercelBedrock } = require('../src/vercel-bedrock.ts');

const account = '111111111111';
const context = {
  workloadAccount: account,
  environment: 'development',
  provider: 'reuse',
};
const issuer = 'oidc.vercel.com/rungnna';
const audience = 'https://vercel.com/rungnna';
const model = 'anthropic.claude-haiku-4-5-20251001-v1:0';
const profile =
  'arn:aws:bedrock:ap-south-1:111111111111:inference-profile/in.' + model;

function synth(options) {
  const app = new App({ autoSynth: false, context: options });
  const stack = vercelBedrock(app, account);
  const assembly = app.synth();
  const errors = Annotations.fromStack(stack).findError('*', Match.anyValue());
  assert.deepEqual(errors, []);
  assert.equal(stack.region, 'ap-south-1');
  assert.equal(stack.terminationProtection, true);
  const template = assembly.getStackArtifact(stack.artifactId).template;
  assert.equal(template.Outputs.TextModelId.Value, 'in.' + model);
  const resources = Object.values(template.Resources);
  const types = resources.map((r) => r.Type);
  const allowed = ['AWS::IAM::Role', 'AWS::CDK::Metadata'];
  if (options.provider === 'create') allowed.push('AWS::IAM::OIDCProvider');
  assert.ok(types.every((type) => allowed.includes(type)));
  const roles = resources.filter((r) => r.Type === 'AWS::IAM::Role');
  assert.equal(roles.length, 1);
  return { role: roles[0].Properties, resources };
}

test('only the API development subject can use the reused issuer', () => {
  const { role } = synth(context);
  const subject = 'owner:rungnna:project:mba-api:environment:development';
  assert.equal(role.MaxSessionDuration, 3600);
  assert.deepEqual(role.AssumeRolePolicyDocument.Statement, [
    {
      Action: 'sts:AssumeRoleWithWebIdentity',
      Effect: 'Allow',
      Principal: {
        Federated: 'arn:aws:iam::111111111111:oidc-provider/' + issuer,
      },
      Condition: {
        StringEquals: {
          [issuer + ':aud']: audience,
          [issuer + ':sub']: subject,
        },
      },
    },
  ]);
});

test('the API can only invoke the configured India profile', () => {
  const { role } = synth(context);
  assert.equal(role.ManagedPolicyArns, undefined);
  assert.equal(role.Policies.length, 1);
  const statements = role.Policies[0].PolicyDocument.Statement;
  assert.equal(statements.length, 2);
  for (const statement of statements) {
    assert.equal(statement.Effect, 'Allow');
    assert.equal(statement.Action, 'bedrock:InvokeModel');
  }
  assert.equal(statements[0].Resource, profile);
  assert.deepEqual(statements[1].Resource, [
    'arn:aws:bedrock:ap-south-1::foundation-model/' + model,
    'arn:aws:bedrock:ap-south-2::foundation-model/' + model,
  ]);
  assert.deepEqual(statements[1].Condition, {
    StringEquals: { 'bedrock:InferenceProfileArn': profile },
  });
});

test('an explicitly created issuer is retained and bound to the team', () => {
  const { role, resources } = synth({
    ...context,
    environment: 'production',
    provider: 'create',
  });
  const providers = resources.filter(
    (r) => r.Type === 'AWS::IAM::OIDCProvider',
  );
  assert.equal(providers.length, 1);
  assert.equal(providers[0].DeletionPolicy, 'Retain');
  assert.equal(providers[0].Properties.Url, 'https://' + issuer);
  assert.deepEqual(providers[0].Properties.ClientIdList, [audience]);
  const trust = role.AssumeRolePolicyDocument.Statement;
  assert.equal(trust.length, 1);
  assert.deepEqual(trust[0].Condition.StringEquals, {
    [issuer + ':aud']: audience,
    [issuer + ':sub']: 'owner:rungnna:project:mba-api:environment:production',
  });
  assert.ok(trust[0].Principal.Federated['Fn::GetAtt']);
});

test('missing, wildcard and mismatched settings fail before synth', () => {
  for (const invalid of [
    { workloadAccount: 'bad' },
    { workloadAccount: '222222222222' },
    { environment: 'preview' },
    { environment: '*' },
    { provider: 'auto' },
  ]) {
    const app = new App({
      autoSynth: false,
      context: { ...context, ...invalid },
    });
    assert.throws(() => vercelBedrock(app, account));
  }
  const empty = new App({ autoSynth: false });
  assert.throws(() => vercelBedrock(empty, account));
});
