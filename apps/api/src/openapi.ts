import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

import {
  healthResponseSchema,
  probes,
  problemDetailsSchema,
} from '@mba/contracts';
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

const document = {
  openapi: '3.1.0',
  info: { title: 'MBA API', version: '1.0.0' },
  paths,
  components: {
    schemas: {
      HealthResponse: z.toJSONSchema(healthResponseSchema),
      ProblemDetails: z.toJSONSchema(problemDetailsSchema),
    },
  },
};
writeFileSync(
  resolve(__dirname, '../openapi.json'),
  JSON.stringify(document, null, 2) + '\n',
);
