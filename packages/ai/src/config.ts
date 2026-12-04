import { z } from 'zod';

import { isInIndia } from './guard';

const flag = z
  .enum(['true', 'false'])
  .default('false')
  .transform((value) => value === 'true');

const environment = z.object({
  // `fake` needs no cloud account and sends data nowhere; use it in dev and CI.
  AI_PROVIDER: z.enum(['fake', 'bedrock']).default('fake'),
  AWS_REGION: z.string().trim().min(1).default('ap-south-1'),
  // `in.` inference profiles keep processing inside India.
  AI_TEXT_MODEL_ID: z
    .string()
    .trim()
    .min(1)
    .default('in.anthropic.claude-haiku-4-5-20251001-v1:0'),
  AI_EMBED_MODEL_ID: z
    .string()
    .trim()
    .min(1)
    .default('amazon.titan-embed-text-v2:0'),
  AI_MAX_OUTPUT_TOKENS: z.coerce.number().int().min(1).max(8192).default(2000),
  AI_TIMEOUT_MS: z.coerce.number().int().min(1000).max(120000).default(30000),
  // Set on Vercel to exchange the deployment's OIDC token for short-lived AWS credentials.
  AWS_ROLE_ARN: z
    .string()
    .regex(/^arn:aws:iam::\d{12}:role\/[\w+=,.@/-]+$/)
    .optional(),
  // Founder opt-in for inference profiles that can route outside India (rule 16).
  AI_ALLOW_CROSS_REGION: flag,
});

export type AiConfig = {
  provider: 'fake' | 'bedrock';
  region: string;
  textModelId: string;
  embedModelId: string;
  maxOutputTokens: number;
  timeoutMs: number;
  roleArn?: string;
};

const INDIAN_REGIONS = ['ap-south-1', 'ap-south-2'];

export function loadAiConfig(env: NodeJS.ProcessEnv = process.env): AiConfig {
  const result = environment.safeParse(env);
  if (!result.success) {
    // Report keys only. Values may contain account identifiers.
    const names = result.error.issues.map((issue) => issue.path.join('.'));
    throw new Error(
      `Invalid AI environment variables: ${[...new Set(names)].join(', ')}`,
    );
  }
  const c = result.data;
  if (c.AI_PROVIDER === 'bedrock' && !c.AI_ALLOW_CROSS_REGION) {
    if (!INDIAN_REGIONS.includes(c.AWS_REGION))
      throw new Error(
        'AWS_REGION must be an Indian region unless AI_ALLOW_CROSS_REGION=true',
      );
    for (const [key, id] of [
      ['AI_TEXT_MODEL_ID', c.AI_TEXT_MODEL_ID],
      ['AI_EMBED_MODEL_ID', c.AI_EMBED_MODEL_ID],
    ] as const)
      if (!isInIndia(id))
        throw new Error(
          `${key} can route outside India; use an in-region model or set AI_ALLOW_CROSS_REGION=true`,
        );
  }
  return {
    provider: c.AI_PROVIDER,
    region: c.AWS_REGION,
    textModelId: c.AI_TEXT_MODEL_ID,
    embedModelId: c.AI_EMBED_MODEL_ID,
    maxOutputTokens: c.AI_MAX_OUTPUT_TOKENS,
    timeoutMs: c.AI_TIMEOUT_MS,
    ...(c.AWS_ROLE_ARN && { roleArn: c.AWS_ROLE_ARN }),
  };
}
