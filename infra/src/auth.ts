import {
  aws_cognito as cognito,
  aws_kms as kms,
  aws_route53 as route53,
  aws_route53_targets as targets,
  aws_secretsmanager as sm,
  RemovalPolicy,
  Stack,
} from 'aws-cdk-lib';
import { NagSuppressions } from 'cdk-nag';

import { output, type Settings } from './settings';

export function auth(c: Settings, encryptionKey: kms.IKey) {
  const stack = c.stack('Auth');
  // https://docs.aws.amazon.com/AWSCloudFormation/latest/UserGuide/aws-resource-cognito-userpool.html
  const pool = new cognito.CfnUserPool(stack, 'UserPool', {
    userPoolName: c.prefix,
    userPoolTier: 'ESSENTIALS',
    usernameAttributes: ['email'],
    usernameConfiguration: { caseSensitive: false },
    autoVerifiedAttributes: ['email'],
    adminCreateUserConfig: { allowAdminCreateUserOnly: false },
    schema: [
      {
        name: 'email',
        attributeDataType: 'String',
        mutable: true,
        required: true,
      },
    ],
    userAttributeUpdateSettings: {
      attributesRequireVerificationBeforeUpdate: ['email'],
    },
    mfaConfiguration: 'OFF',
    policies: {
      // Cognito requires PASSWORD in the pool-level factor list, including for passwordless accounts.
      signInPolicy: {
        allowedFirstAuthFactors: ['PASSWORD', 'EMAIL_OTP', 'WEB_AUTHN'],
      },
      passwordPolicy: {
        minimumLength: 14,
        requireLowercase: true,
        requireUppercase: true,
        requireNumbers: true,
        requireSymbols: true,
        temporaryPasswordValidityDays: 1,
      },
    },
    webAuthnRelyingPartyId: c.loginHost,
    webAuthnUserVerification: 'required',
    emailConfiguration: {
      emailSendingAccount: 'DEVELOPER',
      from: c.sesFrom,
      sourceArn: c.sesIdentityArn,
    },
    accountRecoverySetting: {
      recoveryMechanisms: [{ name: 'verified_email', priority: 1 }],
    },
    deletionProtection: c.stage === 'dev' ? 'INACTIVE' : 'ACTIVE',
  });
  pool.applyRemovalPolicy(RemovalPolicy.RETAIN);
  NagSuppressions.addResourceSuppressions(pool, [
    {
      id: 'AwsSolutions-COG2',
      reason:
        'Passwordless email OTP and passkeys require optional or disabled MFA. High-risk actions require a fresh sign-in.',
    },
    {
      id: 'AwsSolutions-COG3',
      reason:
        'The specified Essentials plan supports managed login and choice-based authentication. Cognito threat protection requires the Plus plan.',
    },
  ]);
  const domain = new cognito.CfnUserPoolDomain(stack, 'LoginDomain', {
    domain: c.loginHost,
    userPoolId: pool.ref,
    managedLoginVersion: 2,
    customDomainConfig: { certificateArn: c.viewerCert },
  });
  // Cognito returns the CloudFront hostname for the custom domain alias.
  // https://docs.aws.amazon.com/cognito/latest/developerguide/cognito-user-pools-add-custom-domain.html
  new route53.CfnRecordSet(stack, 'LoginAlias', {
    type: 'A',
    name: c.loginHost,
    hostedZoneId: c.zone,
    aliasTarget: {
      dnsName: domain.attrCloudFrontDistribution,
      hostedZoneId: targets.CloudFrontTarget.getHostedZoneId(stack),
    },
  });
  const googleCredentials = sm.Secret.fromSecretCompleteArn(
    stack,
    'GoogleCredentials',
    c.googleSecretArn,
  );
  // https://docs.aws.amazon.com/cognito/latest/developerguide/cognito-user-pools-social-idp.html
  const google = new cognito.CfnUserPoolIdentityProvider(stack, 'Google', {
    userPoolId: pool.ref,
    providerName: 'Google',
    providerType: 'Google',
    providerDetails: {
      client_id: googleCredentials
        .secretValueFromJson('client_id')
        .unsafeUnwrap(),
      client_secret: googleCredentials
        .secretValueFromJson('client_secret')
        .unsafeUnwrap(),
      authorize_scopes: 'openid email profile',
    },
    attributeMapping: {
      email: 'email',
      email_verified: 'email_verified',
      name: 'name',
    },
  });
  // Public code-flow client. The BFF sends an S256 PKCE challenge and verifies
  // state + nonce; Cognito validates the verifier when redeeming the code.
  // https://docs.aws.amazon.com/cognito/latest/developerguide/using-pkce-in-authorization-code.html
  // https://docs.aws.amazon.com/cognito/latest/developerguide/amazon-cognito-user-pools-using-the-refresh-token.html
  const client = new cognito.CfnUserPoolClient(stack, 'WebClient', {
    userPoolId: pool.ref,
    clientName: c.prefix + '-web',
    generateSecret: false,
    allowedOAuthFlowsUserPoolClient: true,
    allowedOAuthFlows: ['code'],
    allowedOAuthScopes: [
      'openid',
      'email',
      'profile',
      'aws.cognito.signin.user.admin',
    ],
    explicitAuthFlows: ['ALLOW_USER_AUTH'],
    supportedIdentityProviders: ['COGNITO', 'Google'],
    preventUserExistenceErrors: 'ENABLED',
    enableTokenRevocation: true,
    callbackUrLs: [c.webOrigin + '/auth/callback'],
    logoutUrLs: [c.webOrigin + '/'],
    accessTokenValidity: 15,
    idTokenValidity: 15,
    refreshTokenValidity: 30,
    tokenValidityUnits: {
      accessToken: 'minutes',
      idToken: 'minutes',
      refreshToken: 'days',
    },
    refreshTokenRotation: { feature: 'ENABLED', retryGracePeriodSeconds: 10 },
  });
  client.addDependency(google);
  const logo = Buffer.from(
    '<svg xmlns="http://www.w3.org/2000/svg" width="156" height="52" viewBox="0 0 156 52"><rect width="156" height="52" rx="8" fill="#202b23"/><path d="M18 37V24h6v13zm10 0V17h6v20zm10 0V10h6v27z" fill="#d6e9ac"/><text x="56" y="36" font-family="sans-serif" font-weight="bold" font-size="29" fill="#f4f2e7">MBA</text></svg>',
  ).toString('base64');
  // https://docs.aws.amazon.com/AWSCloudFormation/latest/UserGuide/aws-resource-cognito-managedloginbranding.html
  const branding = new cognito.CfnManagedLoginBranding(stack, 'LoginBranding', {
    userPoolId: pool.ref,
    clientId: client.ref,
    assets: [
      {
        category: 'FORM_LOGO',
        extension: 'SVG',
        colorMode: 'DYNAMIC',
        bytes: logo,
      },
    ],
  });
  branding.addDependency(domain);
  const sessionKey = new sm.Secret(stack, 'SessionEncryptionKey', {
    encryptionKey,
    generateSecretString: {
      passwordLength: 64,
      excludeUppercase: true,
      excludePunctuation: true,
      excludeCharacters: 'ghijklmnopqrstuvwxyz',
      includeSpace: false,
      requireEachIncludedType: false,
    },
  });
  NagSuppressions.addResourceSuppressions(sessionKey, [
    {
      id: 'AwsSolutions-SMG4',
      reason:
        'The authenticated cookie key is rotated with a coordinated web task deployment. Automatic secret rotation without a key ring would invalidate active sessions unpredictably.',
    },
  ]);
  output(stack, 'PoolId', pool.ref);
  output(stack, 'AppClientId', client.ref);
  output(stack, 'LoginOrigin', 'https://' + c.loginHost);
  return {
    poolId: pool.ref,
    poolArn: Stack.of(stack).formatArn({
      service: 'cognito-idp',
      resource: 'userpool',
      resourceName: pool.ref,
    }),
    clientId: client.ref,
    domain: 'https://' + c.loginHost,
    sessionKey,
  };
}
export type Authentication = ReturnType<typeof auth>;
