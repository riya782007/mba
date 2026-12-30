import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

import {
  accountBootstrapSchema,
  accountPatchSchema,
  accountViewSchema,
  billingCommand,
  billingView,
  catalogueCommand,
  checkout,
  command,
  dashboard,
  healthResponseSchema,
  hostName,
  membership,
  organizationCreatedSchema,
  organizationCreateSchema,
  ownerPlan,
  passkeyListSchema,
  passkeyRegistrationSchema,
  probes,
  problemDetailsSchema,
  result,
  setupCheckout,
  storefrontCommand,
  websiteCommand,
} from '@mba/contracts';
import { labelCommand } from '@mba/labels';
import { z } from 'zod';

function response(
  description: string,
  name: string,
  mime = 'application/json',
) {
  return {
    description,
    headers: { 'x-request-id': { schema: { type: 'string' } } },
    content: { [mime]: { schema: { $ref: `#/components/schemas/${name}` } } },
  };
}

const paths = Object.fromEntries(
  Object.entries(probes).map(([name, probe]) => [
    `/v1/${probe.path}`,
    {
      get: {
        operationId: probe.operationId,
        summary: probe.summary,
        security: [],
        responses: {
          '200': response(probe.summary, 'HealthResponse'),
          ...(name === 'ready' && {
            '503': response(
              'DB_UNAVAILABLE',
              'ProblemDetails',
              'application/problem+json',
            ),
          }),
          '500': response(
            'INTERNAL_ERROR',
            'ProblemDetails',
            'application/problem+json',
          ),
        },
      },
    },
  ]),
);

type Operation = {
  path: string;
  method: 'get' | 'post' | 'patch' | 'delete';
  id: string;
  summary: string;
  input?: string;
  output?: string;
  status?: number;
};
const operations: Operation[] = [
  {
    path: '/website/{id}',
    method: 'post',
    id: 'website',
    summary: 'Owner website settings, orders and trade access',
    input: 'WebsiteCommand',
    output: 'WebsiteResponse',
  },
  {
    path: '/dealer',
    method: 'post',
    id: 'dealer',
    summary: 'Apply for or enter a trade portal',
    input: 'DealerEntry',
    output: 'WebsiteResponse',
  },
  {
    path: '/website-tickets',
    method: 'post',
    id: 'websiteTickets',
    summary: 'Platform domain support queue',
    output: 'DomainTickets',
  },
  {
    path: '/catalogue/{id}',
    method: 'post',
    id: 'catalogue',
    summary: 'Tenant catalogue, stock, pricing and supplier documents',
    input: 'CatalogueCommand',
    output: 'CatalogueResponse',
  },
  {
    path: '/billing/{id}',
    method: 'post',
    id: 'billing',
    summary: 'Counter, documents and settlement for an authorized shop',
    input: 'BillingCommand',
    output: 'BillingResponse',
  },
  {
    path: '/labels/{id}',
    method: 'post',
    id: 'labels',
    summary: 'Shop-scoped purchase and label operation',
    input: 'LabelCommand',
    output: 'LabelResponse',
  },
  {
    path: '/console',
    method: 'get',
    id: 'console',
    summary: 'Newvora staff overview',
    output: 'Dashboard',
  },
  {
    path: '/console',
    method: 'post',
    id: 'manage',
    summary: 'Audited staff command',
    input: 'Command',
    output: 'Result',
  },
  {
    path: '/access',
    method: 'get',
    id: 'access',
    summary: 'Shop memberships and entitlements',
    output: 'Membership',
  },
  {
    path: '/checkout',
    method: 'post',
    id: 'checkout',
    summary: 'Owner or staff checkout',
    input: 'Checkout',
    output: 'Result',
  },
  {
    path: '/setup-checkout',
    method: 'post',
    id: 'setupCheckout',
    summary: 'Owner pays the one-time setup fee for the picked items',
    input: 'SetupCheckout',
    output: 'Result',
  },
  {
    path: '/plan-action',
    method: 'post',
    id: 'planAction',
    summary: "Owner pauses or resumes the shop's own autopay plan",
    input: 'OwnerPlan',
    output: 'Result',
  },
  {
    path: '',
    method: 'get',
    id: 'getAccount',
    summary: 'Account profile, memberships and recent security events',
    output: 'Account',
  },
  {
    path: '',
    method: 'patch',
    id: 'updateAccount',
    summary: 'Update the signed-in account',
    input: 'AccountPatch',
    output: 'Account',
  },
  {
    path: '',
    method: 'delete',
    id: 'deleteAccount',
    summary: 'Delete the account after a recent sign-in',
    status: 204,
  },
  {
    path: '/organizations',
    method: 'post',
    id: 'createOrganization',
    summary: 'Create a free organization and assign the caller as owner',
    input: 'OrganizationCreate',
    output: 'OrganizationCreated',
    status: 201,
  },
  {
    path: '/bootstrap',
    method: 'post',
    id: 'bootstrapAccount',
    summary: 'Provision a verified Cognito identity',
    input: 'AccountBootstrap',
    output: 'Account',
  },
  {
    path: '/sign-out',
    method: 'post',
    id: 'recordSignOut',
    summary: 'Record sign-out before revocation',
    status: 204,
  },
  {
    path: '/global-sign-out',
    method: 'post',
    id: 'signOutGlobally',
    summary: 'Revoke sessions across devices',
    status: 204,
  },
  {
    path: '/passkeys',
    method: 'get',
    id: 'listPasskeys',
    summary: 'List registered passkeys',
    output: 'Passkeys',
  },
  {
    path: '/passkeys/start',
    method: 'post',
    id: 'startPasskey',
    summary: 'Start WebAuthn registration after recent sign-in',
    output: 'PasskeyCreationOptions',
  },
  {
    path: '/passkeys/complete',
    method: 'post',
    id: 'completePasskey',
    summary: 'Complete WebAuthn registration',
    input: 'Registration',
    status: 204,
  },
  {
    path: '/passkeys/{id}',
    method: 'delete',
    id: 'removePasskey',
    summary: 'Remove the specified passkey',
    status: 204,
  },
];
const accountPaths: Record<string, Record<string, unknown>> = {};
for (const endpoint of operations) {
  const responses: Record<string, unknown> = {};
  responses[endpoint.status ?? 200] = endpoint.output
    ? response(endpoint.summary, endpoint.output)
    : { description: endpoint.summary };
  for (const [status, description] of Object.entries({
    '400': 'INVALID_REQUEST',
    '401': 'UNAUTHENTICATED or STEP_UP_REQUIRED',
    '403': 'VERIFIED_EMAIL_REQUIRED',
    '404': 'ACCOUNT_NOT_FOUND',
    '409': 'ACCOUNT_SOLE_OWNER or ACCOUNT_EMAIL_CONFLICT',
    '410': 'ACCOUNT_DELETED',
    '422': 'IDEMPOTENCY_CONFLICT',
    '429': 'RATE_LIMITED',
    '503': 'IDENTITY_PROVIDER_UNAVAILABLE or AUTH_NOT_CONFIGURED',
  }))
    responses[status] = response(
      description,
      'ProblemDetails',
      'application/problem+json',
    );
  if (endpoint.id === 'deleteAccount')
    responses['202'] = {
      description:
        'Local deletion committed; Cognito deletion queued for retry',
    };
  const path = '/v1/me' + endpoint.path;
  (accountPaths[path] ??= {})[endpoint.method] = {
    operationId: endpoint.id,
    summary: endpoint.summary,
    security: [{ accessToken: [] }],
    ...(['manage', 'checkout', 'planAction', 'setupCheckout'].includes(
      endpoint.id,
    ) && {
      parameters: [
        {
          in: 'header',
          name: 'Idempotency-Key',
          required: true,
          schema: { type: 'string', format: 'uuid' },
        },
      ],
    }),
    ...(endpoint.input && {
      requestBody: {
        required: true,
        content: {
          'application/json': {
            schema: { $ref: '#/components/schemas/' + endpoint.input },
          },
        },
      },
    }),
    ...(endpoint.path.includes('{id}') && {
      parameters: [
        { in: 'path', name: 'id', required: true, schema: { type: 'string' } },
        ...(['website', 'catalogue', 'labels', 'billing'].includes(endpoint.id)
          ? [
              {
                in: 'header',
                name: 'Idempotency-Key',
                required: true,
                schema: { type: 'string', format: 'uuid' },
              },
            ]
          : []),
      ],
    }),
    responses,
  };
}
const document = {
  openapi: '3.1.0',
  info: { title: 'MBA API', version: '1.0.0' },
  paths: {
    ...paths,
    ...accountPaths,
    '/v1/storefront': {
      post: {
        operationId: 'storefront',
        security: [{ siteService: [] }],
        parameters: [
          {
            in: 'header',
            name: 'x-site-host',
            required: true,
            schema: { type: 'string' },
          },
        ],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: { $ref: '#/components/schemas/StorefrontCommand' },
            },
          },
        },
        responses: { 200: response('Scoped site result', 'WebsiteResponse') },
      },
    },
    '/v1/webhooks/website/{org}/{key}': {
      post: {
        operationId: 'merchantWebhook',
        security: [{ merchantSignature: [] }],
        parameters: ['org', 'key'].map((name) => ({
          in: 'path',
          name,
          required: true,
          schema: { type: 'string', format: 'uuid' },
        })),
        responses: {
          200: response('Verified merchant event', 'WebsiteResponse'),
        },
      },
    },
    '/v1/jobs/plan-resume': {
      get: {
        operationId: 'resumeDuePauses',
        summary: 'Daily: resume plans whose chosen pause has ended',
        security: [{ jobToken: [] }],
        responses: { 200: response('Plans resumed', 'Result') },
      },
    },
    '/v1/jobs/website-domains': {
      post: {
        operationId: 'checkDueDomains',
        security: [{ jobToken: [] }],
        responses: { 200: response('Domain job progress', 'WebsiteResponse') },
      },
    },
    '/v1/me/access/{id}/{feature}': {
      get: {
        operationId: 'featureAccess',
        summary: 'Verify shop membership and feature access',
        security: [{ accessToken: [] }],
        parameters: ['id', 'feature'].map((name) => ({
          name,
          in: 'path',
          required: true,
          schema: { type: 'string' },
        })),
        responses: {
          200: response('Unlocked', 'Result'),
          402: response(
            'feature_locked',
            'ProblemDetails',
            'application/problem+json',
          ),
          403: response(
            'FORBIDDEN',
            'ProblemDetails',
            'application/problem+json',
          ),
        },
      },
    },
    '/v1/me/plan/{id}': {
      get: {
        operationId: 'shopPlan',
        summary: "One shop's plan, payments, usage and agreed terms",
        security: [{ accessToken: [] }],
        parameters: [
          {
            name: 'id',
            in: 'path',
            required: true,
            schema: { type: 'string' },
          },
        ],
        responses: {
          200: response('Plan and billing', 'BillingView'),
          403: response(
            'FORBIDDEN',
            'ProblemDetails',
            'application/problem+json',
          ),
        },
      },
    },
    '/v1/webhooks/whatsapp': {
      get: {
        operationId: 'whatsappWebhookVerify',
        summary: "Answer Meta's webhook subscribe check",
        parameters: ['hub.mode', 'hub.verify_token', 'hub.challenge'].map(
          (name) => ({
            name,
            in: 'query',
            required: true,
            schema: { type: 'string' },
          }),
        ),
        responses: {
          200: { description: 'The challenge, as plain text' },
          403: response(
            'FORBIDDEN',
            'ProblemDetails',
            'application/problem+json',
          ),
        },
      },
      post: {
        operationId: 'whatsappWebhook',
        summary: 'Receive signed WhatsApp messages and delivery updates',
        parameters: [
          {
            name: 'X-Hub-Signature-256',
            in: 'header',
            required: true,
            schema: { type: 'string' },
          },
        ],
        responses: {
          200: response('Processed or ignored', 'Result'),
          401: response(
            'Invalid signature',
            'ProblemDetails',
            'application/problem+json',
          ),
        },
      },
    },
    '/v1/webhooks/razorpay': {
      post: {
        operationId: 'razorpayWebhook',
        summary: 'Receive signed raw Razorpay event',
        parameters: ['X-Razorpay-Signature', 'X-Razorpay-Event-Id'].map(
          (name) => ({
            name,
            in: 'header',
            required: true,
            schema: { type: 'string' },
          }),
        ),
        responses: {
          200: response('Processed or duplicate', 'Result'),
          401: response(
            'Invalid signature',
            'ProblemDetails',
            'application/problem+json',
          ),
        },
      },
    },
  },
  components: {
    securitySchemes: {
      siteService: { type: 'apiKey', in: 'header', name: 'x-site-service' },
      merchantSignature: {
        type: 'apiKey',
        in: 'header',
        name: 'x-razorpay-signature',
      },
      jobToken: { type: 'http', scheme: 'bearer' },
      accessToken: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' },
    },
    schemas: {
      WebsiteCommand: z.toJSONSchema(websiteCommand),
      StorefrontCommand: z.toJSONSchema(storefrontCommand),
      DealerEntry: z.toJSONSchema(
        z.strictObject({
          host: hostName,
          application: storefrontCommand.options[2].optional(),
        }),
      ),
      WebsiteResponse: { type: 'object' },
      DomainTickets: { type: 'array', items: { type: 'object' } },
      CatalogueCommand: z.toJSONSchema(catalogueCommand),
      CatalogueResponse: { type: 'object' },
      BillingCommand: z.toJSONSchema(billingCommand),
      BillingResponse: { type: 'object' },
      LabelCommand: z.toJSONSchema(labelCommand),
      LabelResponse: { type: 'object' },
      Command: z.toJSONSchema(command),
      Checkout: z.toJSONSchema(checkout),
      OwnerPlan: z.toJSONSchema(ownerPlan),
      SetupCheckout: z.toJSONSchema(setupCheckout),
      Membership: z.toJSONSchema(membership),
      Dashboard: z.toJSONSchema(dashboard),
      Result: z.toJSONSchema(result),
      BillingView: z.toJSONSchema(billingView),
      Account: z.toJSONSchema(accountViewSchema),
      AccountBootstrap: z.toJSONSchema(accountBootstrapSchema),
      AccountPatch: z.toJSONSchema(accountPatchSchema),
      OrganizationCreate: z.toJSONSchema(organizationCreateSchema),
      OrganizationCreated: z.toJSONSchema(organizationCreatedSchema),
      Passkeys: z.toJSONSchema(passkeyListSchema),
      Registration: z.toJSONSchema(passkeyRegistrationSchema),
      PasskeyCreationOptions: {
        type: 'object',
        description:
          'WebAuthn PublicKeyCredentialCreationOptionsJSON issued by Cognito',
      },
      HealthResponse: z.toJSONSchema(healthResponseSchema),
      ProblemDetails: z.toJSONSchema(problemDetailsSchema),
    },
  },
};
writeFileSync(
  resolve(__dirname, '../openapi.json'),
  JSON.stringify(document, null, 2) + '\n',
);
