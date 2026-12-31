import {
  BedrockRuntimeClient,
  ConverseCommand,
  type ConverseCommandOutput,
  InvokeModelCommand,
} from '@aws-sdk/client-bedrock-runtime';
import { fromWebToken } from '@aws-sdk/credential-provider-web-identity';
import { awsCredentialsProvider } from '@vercel/oidc-aws-credentials-provider';

import type { AiConfig } from './config';
import { loadAiConfig } from './config';
import { assertAiAllowed, validateEmbedTexts, validateMessages } from './guard';
import {
  AiError,
  type AiProvider,
  type EmbedRequest,
  type EmbedResult,
  type GenerateRequest,
  type GenerateResult,
} from './types';

export const EMBEDDING_DIMENSIONS = 1024;

/** The subset of the SDK client the provider uses, so tests can substitute it. */
export interface BedrockSender {
  send(
    command: ConverseCommand | InvokeModelCommand,
    options?: { abortSignal?: AbortSignal },
  ): Promise<unknown>;
}

type AwsCredentials = {
  accessKeyId: string;
  secretAccessKey: string;
  sessionToken?: string;
  expiration?: Date;
};

/** The audience of the Google identity token that the AWS role trusts. */
export const GOOGLE_AWS_AUDIENCE = 'newvora-aws';

/**
 * On Google Cloud Run, AWS trusts the service's own Google identity token
 * (AssumeRoleWithWebIdentity). Nothing secret is stored; tokens come from the
 * metadata server and credentials last an hour.
 */
function googleAwsCredentials(roleArn: string): () => Promise<AwsCredentials> {
  let cached: AwsCredentials | undefined;
  return async () => {
    if (cached?.expiration && cached.expiration.getTime() > Date.now() + 300000)
      return cached;
    const res = await fetch(
      'http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/identity?format=full&audience=' +
        GOOGLE_AWS_AUDIENCE,
      {
        headers: { 'Metadata-Flavor': 'Google' },
        signal: AbortSignal.timeout(3000),
      },
    );
    const token = res.ok ? (await res.text()).trim() : '';
    if (!token) throw new Error('Google identity token unavailable');
    cached = await fromWebToken({
      roleArn,
      webIdentityToken: token,
      roleSessionName: 'newvora-' + (process.env.K_SERVICE ?? 'cloud-run'),
      clientConfig: { region: process.env.AWS_REGION ?? 'ap-south-1' },
    })();
    return cached;
  };
}

/**
 * AWS credentials without stored keys: Google's identity token on Cloud Run,
 * Vercel's OIDC token on Vercel. Elsewhere the SDK's default chain applies.
 */
export function createVercelAwsCredentials(
  roleArn = process.env.AWS_ROLE_ARN,
): (() => Promise<AwsCredentials>) | undefined {
  if (!roleArn) return undefined;
  if (process.env.K_SERVICE) return googleAwsCredentials(roleArn);
  return awsCredentialsProvider({ roleArn });
}

export function createBedrockClient(config: AiConfig): BedrockRuntimeClient {
  const credentials = createVercelAwsCredentials(config.roleArn);
  return new BedrockRuntimeClient({
    region: config.region,
    // A lost response may already be billable. Keep every application
    // reservation to one SDK attempt, and surface failures to the caller.
    maxAttempts: 1,
    // On Vercel, exchange the deployment's OIDC token for one-hour credentials
    // (no stored AWS keys). Elsewhere the SDK's default credential chain applies.
    // https://vercel.com/docs/oidc/aws
    ...(credentials ? { credentials } : {}),
  });
}

function mapError(error: unknown): AiError {
  if (error instanceof AiError) return error;
  const name =
    error instanceof Error
      ? error.name
      : typeof error === 'object' && error !== null && 'name' in error
        ? String(error.name)
        : '';
  if (name === 'AbortError' || name === 'TimeoutError')
    return new AiError('AI_TIMEOUT', true);
  if (
    name === 'ThrottlingException' ||
    name === 'ServiceQuotaExceededException'
  )
    return new AiError('AI_THROTTLED', true);
  if (
    name === 'ServiceUnavailableException' ||
    name === 'InternalServerException' ||
    name === 'ModelNotReadyException'
  )
    return new AiError('AI_PROVIDER_UNAVAILABLE', true);
  // Includes AccessDeniedException and "model access not allowed" validation errors.
  return new AiError('AI_PROVIDER_UNAVAILABLE');
}

function withTimeout(timeoutMs: number, signal?: AbortSignal): AbortSignal {
  const timeout = AbortSignal.timeout(timeoutMs);
  return signal ? AbortSignal.any([signal, timeout]) : timeout;
}

export class BedrockProvider implements AiProvider {
  readonly name = 'bedrock';
  readonly dimensions = EMBEDDING_DIMENSIONS;

  constructor(
    private readonly config: AiConfig,
    private readonly client: BedrockSender = createBedrockClient(config),
  ) {}

  async generate(request: GenerateRequest): Promise<GenerateResult> {
    assertAiAllowed(request.accessLevel, request.dataClass);
    validateMessages(request.system, request.messages);
    const maxTokens = Math.min(
      request.maxTokens ?? this.config.maxOutputTokens,
      this.config.maxOutputTokens,
    );
    let output: ConverseCommandOutput;
    try {
      // https://docs.aws.amazon.com/bedrock/latest/APIReference/API_runtime_Converse.html
      output = (await this.client.send(
        new ConverseCommand({
          modelId: this.config.textModelId,
          ...(request.system && { system: [{ text: request.system }] }),
          messages: request.messages.map((m) => ({
            role: m.role,
            content: [{ text: m.text }],
          })),
          inferenceConfig: {
            maxTokens,
            ...(request.temperature !== undefined && {
              temperature: request.temperature,
            }),
          },
        }),
        {
          abortSignal: withTimeout(this.config.timeoutMs, request.signal),
        },
      )) as ConverseCommandOutput;
    } catch (error) {
      throw mapError(error);
    }
    const content = output.output?.message?.content;
    if (!content) throw new AiError('AI_INVALID_RESPONSE');
    const text = content
      .map((block) => block.text ?? '')
      .join('')
      .trim();
    return {
      text,
      stopReason: output.stopReason ?? 'unknown',
      usage: {
        model: this.config.textModelId,
        inputTokens: output.usage?.inputTokens ?? 0,
        outputTokens: output.usage?.outputTokens ?? 0,
      },
    };
  }

  async embed(request: EmbedRequest): Promise<EmbedResult> {
    assertAiAllowed(request.accessLevel, request.dataClass);
    validateEmbedTexts(request.texts);
    const signal = withTimeout(this.config.timeoutMs, request.signal);
    const vectors: number[][] = [];
    let inputTokens = 0;
    // Titan V2 embeds one text per call; sequential calls stay within default quotas.
    for (const text of request.texts) {
      let body: unknown;
      try {
        // https://docs.aws.amazon.com/bedrock/latest/userguide/model-parameters-titan-embed-text.html
        const response = (await this.client.send(
          new InvokeModelCommand({
            modelId: this.config.embedModelId,
            contentType: 'application/json',
            accept: 'application/json',
            body: JSON.stringify({
              inputText: text,
              dimensions: EMBEDDING_DIMENSIONS,
              normalize: true,
            }),
          }),
          { abortSignal: signal },
        )) as { body?: Uint8Array };
        body = JSON.parse(new TextDecoder().decode(response.body));
      } catch (error) {
        throw error instanceof SyntaxError
          ? new AiError('AI_INVALID_RESPONSE')
          : mapError(error);
      }
      const parsed = body as {
        embedding?: unknown;
        inputTextTokenCount?: unknown;
      };
      if (
        !Array.isArray(parsed.embedding) ||
        parsed.embedding.length !== EMBEDDING_DIMENSIONS ||
        !parsed.embedding.every(
          (n) => typeof n === 'number' && Number.isFinite(n),
        )
      )
        throw new AiError('AI_INVALID_RESPONSE');
      vectors.push(parsed.embedding as number[]);
      if (typeof parsed.inputTextTokenCount === 'number')
        inputTokens += parsed.inputTextTokenCount;
    }
    return {
      vectors,
      usage: { model: this.config.embedModelId, inputTokens, outputTokens: 0 },
    };
  }
}

export async function invokeBedrockVision(input: {
  imageBase64: string;
  contextImageBase64?: string;
  prompt: string;
  signal?: AbortSignal;
  config?: AiConfig;
}): Promise<{ tokens: number; text: string }> {
  const cfg = input.config ?? loadAiConfig();
  if (cfg.provider !== 'bedrock') {
    throw new AiError('AI_PROVIDER_UNAVAILABLE');
  }
  const client = createBedrockClient(cfg);
  const images = [input.contextImageBase64, input.imageBase64].filter(
    (x): x is string => Boolean(x),
  );
  let output: ConverseCommandOutput;
  try {
    output = await client.send(
      new ConverseCommand({
        modelId: cfg.textModelId,
        messages: [
          {
            role: 'user',
            content: [
              { text: input.prompt },
              ...images.map((b64) => ({
                image: {
                  format: 'jpeg' as const,
                  source: { bytes: Buffer.from(b64, 'base64') },
                },
              })),
            ],
          },
        ],
        inferenceConfig: {
          maxTokens: Math.max(cfg.maxOutputTokens, 4096),
          temperature: 0,
        },
      }),
      { abortSignal: withTimeout(cfg.timeoutMs, input.signal) },
    );
  } catch (error) {
    throw mapError(error);
  }
  const text = (output.output?.message?.content ?? [])
    .map((block) => block.text ?? '')
    .join('')
    .trim();
  const tokens =
    (output.usage?.inputTokens ?? 0) + (output.usage?.outputTokens ?? 0);
  return { tokens, text };
}
