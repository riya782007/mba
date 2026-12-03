const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

function resources(stack, type) {
  const dir = process.env.CDK_OUTDIR || 'cdk.out';
  const stage = process.env.MBA_STAGE || 'dev';
  const template = JSON.parse(
    fs.readFileSync(
      path.join(dir, `mba-${stage}-${stack}.template.json`),
      'utf8',
    ),
  );
  return Object.values(template.Resources)
    .filter((resource) => resource.Type === type)
    .map((resource) => resource.Properties);
}
function single(stack, type) {
  const items = resources(stack, type);
  assert.equal(items.length, 1, `Expected one ${type} in ${stack}`);
  return items[0];
}

test('Essentials and managed login use the same verified-email and passkey identities as the web origin', () => {
  const pool = single('Auth', 'AWS::Cognito::UserPool');
  const login = single('Auth', 'AWS::Cognito::UserPoolDomain');
  const client = single('Auth', 'AWS::Cognito::UserPoolClient');
  const appOrigin = new URL(client.CallbackURLs[0]).origin;
  assert.equal(pool.UserPoolTier, 'ESSENTIALS');
  assert.equal(pool.MfaConfiguration, 'OFF');
  assert.equal(pool.UsernameConfiguration.CaseSensitive, false);
  assert.deepEqual(pool.Policies.SignInPolicy.AllowedFirstAuthFactors, [
    'PASSWORD',
    'EMAIL_OTP',
    'WEB_AUTHN',
  ]);
  assert.equal(pool.EmailConfiguration.EmailSendingAccount, 'DEVELOPER');
  assert.equal(pool.WebAuthnUserVerification, 'required');
  assert.equal(pool.WebAuthnRelyingPartyID, login.Domain);
  assert.equal(login.ManagedLoginVersion, 2);
  assert.ok(new URL(appOrigin).hostname.endsWith('.' + login.Domain));
  assert.deepEqual(client.CallbackURLs, [appOrigin + '/auth/callback']);
  assert.deepEqual(client.LogoutURLs, [appOrigin + '/']);
  assert.deepEqual(client.AllowedOAuthFlows, ['code']);
  assert.equal(client.GenerateSecret, false);
  assert.deepEqual(client.SupportedIdentityProviders, ['COGNITO', 'Google']);
  assert.equal(client.PreventUserExistenceErrors, 'ENABLED');
  assert.equal(client.AccessTokenValidity, 15);
  assert.equal(client.IdTokenValidity, 15);
  assert.equal(client.RefreshTokenValidity, 30);
  assert.deepEqual(client.TokenValidityUnits, {
    AccessToken: 'minutes',
    IdToken: 'minutes',
    RefreshToken: 'days',
  });
  assert.equal(client.RefreshTokenRotation.Feature, 'ENABLED');
  const provider = single('Auth', 'AWS::Cognito::UserPoolIdentityProvider');
  assert.equal(provider.AttributeMapping.email_verified, 'email_verified');
  assert.match(
    JSON.stringify(provider.ProviderDetails.client_secret),
    /resolve:secretsmanager:/,
  );
  assert.equal(
    single('Auth', 'AWS::Cognito::ManagedLoginBranding').Assets[0].Category,
    'FORM_LOGO',
  );
  assert.deepEqual(
    single('Edge', 'AWS::CloudFront::Distribution').DistributionConfig.Aliases,
    [new URL(appOrigin).hostname],
  );
});
test('only web receives cookie key and only the worker task role may delete Cognito users', () => {
  const tasks = resources('Compute', 'AWS::ECS::TaskDefinition');
  const services = tasks.map((t) =>
    t.ContainerDefinitions.find((c) =>
      ['web', 'api', 'worker'].includes(c.Name),
    ),
  );
  assert.equal(services.length, 3);
  for (const service of services) {
    assert.ok(
      service.Environment.some((e) => e.Name === 'COGNITO_USER_POOL_ID'),
    );
    assert.equal(
      service.Secrets.some((s) => s.Name === 'SESSION_ENCRYPTION_KEY'),
      service.Name === 'web',
    );
  }
  const worker = tasks.find((t) =>
    t.ContainerDefinitions.some((c) => c.Name === 'worker'),
  );
  const permissions = resources('Compute', 'AWS::IAM::Policy').flatMap((p) =>
    p.PolicyDocument.Statement.map((statement) => ({
      statement,
      roles: p.Roles,
    })),
  );
  const admin = permissions.filter((p) =>
    JSON.stringify(p.statement.Action).includes('cognito-idp:'),
  );
  assert.equal(admin.length, 1);
  assert.deepEqual(admin[0].statement.Action, [
    'cognito-idp:AdminGetUser',
    'cognito-idp:AdminDeleteUser',
  ]);
  assert.deepEqual(admin[0].roles, [
    { Ref: worker.TaskRoleArn['Fn::GetAtt'][0] },
  ]);
  assert.match(JSON.stringify(admin[0].statement.Resource), /userpool\//);
  assert.doesNotMatch(JSON.stringify(admin[0].statement.Resource), /\*/);
  const secret = single(
    'Auth',
    'AWS::SecretsManager::Secret',
  ).GenerateSecretString;
  assert.equal(secret.PasswordLength, 64);
  assert.equal(secret.ExcludePunctuation, true);
  assert.equal(secret.ExcludeUppercase, true);
  assert.equal(secret.ExcludeCharacters, 'ghijklmnopqrstuvwxyz');
});
