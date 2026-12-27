import {
  BedrockRuntimeClient,
  ConverseCommand,
  InvokeModelCommand,
} from '@aws-sdk/client-bedrock-runtime';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  type AiConfig,
  AiError,
  assertAiAllowed,
  BedrockProvider,
  type BedrockSender,
  createAiProvider,
  EMBEDDING_DIMENSIONS,
  FakeProvider,
  invokeBedrockVision,
  isInIndia,
  loadAiConfig,
  MAX_EMBED_BATCH,
  MAX_EMBED_CHARS,
} from '../src';
import { createBedrockClient } from '../src/bedrock';

const config: AiConfig = {
  provider: 'bedrock',
  region: 'ap-south-1',
  textModelId: 'in.anthropic.claude-haiku-4-5-20251001-v1:0',
  embedModelId: 'amazon.titan-embed-text-v2:0',
  maxOutputTokens: 500,
  timeoutMs: 5000,
};
const ask = {
  accessLevel: 'full' as const,
  dataClass: 'full' as const,
  messages: [{ role: 'user' as const, text: 'Summarise today' }],
};

function sender(impl: (command: unknown) => unknown): BedrockSender & {
  send: ReturnType<typeof vi.fn>;
} {
  return { send: vi.fn(async (command: unknown) => impl(command)) };
}

function embedding(value = 0.01) {
  return {
    body: new TextEncoder().encode(
      JSON.stringify({
        embedding: Array(EMBEDDING_DIMENSIONS).fill(value),
        inputTextTokenCount: 3,
      }),
    ),
  };
}

const code = async (promise: Promise<unknown>) =>
  promise.then(
    () => 'resolved',
    (error: unknown) => (error instanceof AiError ? error.code : 'other'),
  );

describe('access level guard', () => {
  it('blocks every request when AI is off', () => {
    expect(() => assertAiAllowed('off', 'structure')).toThrow('AI_DISABLED');
  });
  it('allows only structure data for structure_only', () => {
    expect(() => assertAiAllowed('structure_only', 'structure')).not.toThrow();
    expect(() => assertAiAllowed('structure_only', 'full')).toThrow(
      'AI_ACCESS_DENIED',
    );
  });
  it('allows full data at full', () => {
    expect(() => assertAiAllowed('full', 'full')).not.toThrow();
  });
  it('rejects before calling the provider', async () => {
    const client = sender(() => ({}));
    const provider = new BedrockProvider(config, client);
    expect(await code(provider.generate({ ...ask, accessLevel: 'off' }))).toBe(
      'AI_DISABLED',
    );
    expect(
      await code(
        provider.embed({
          accessLevel: 'structure_only',
          dataClass: 'full',
          texts: ['x'],
        }),
      ),
    ).toBe('AI_ACCESS_DENIED');
    expect(client.send).not.toHaveBeenCalled();
  });
});

describe('data residency', () => {
  it('classifies inference profiles', () => {
    expect(isInIndia('in.anthropic.claude-haiku-4-5-20251001-v1:0')).toBe(true);
    expect(isInIndia('amazon.titan-embed-text-v2:0')).toBe(true);
    expect(isInIndia('global.anthropic.claude-sonnet-5')).toBe(false);
    expect(isInIndia('apac.amazon.nova-lite-v1:0')).toBe(false);
  });
  it('refuses cross-region models unless the founder opts in', () => {
    const env = {
      AI_PROVIDER: 'bedrock',
      AI_TEXT_MODEL_ID: 'global.anthropic.claude-sonnet-5',
    };
    expect(() => loadAiConfig(env)).toThrow('AI_TEXT_MODEL_ID');
    expect(
      loadAiConfig({ ...env, AI_ALLOW_CROSS_REGION: 'true' }).textModelId,
    ).toBe('global.anthropic.claude-sonnet-5');
    expect(() =>
      loadAiConfig({ AI_PROVIDER: 'bedrock', AWS_REGION: 'us-east-1' }),
    ).toThrow('Indian region');
    expect(() =>
      loadAiConfig({
        AI_PROVIDER: 'bedrock',
        AI_EMBED_MODEL_ID: 'global.cohere.embed-v4:0',
      }),
    ).toThrow('AI_EMBED_MODEL_ID');
  });
});

describe('configuration', () => {
  it('defaults to the offline provider with India-resident models', () => {
    const c = loadAiConfig({});
    expect(c).toMatchObject({
      provider: 'fake',
      region: 'ap-south-1',
      textModelId: 'in.anthropic.claude-haiku-4-5-20251001-v1:0',
      embedModelId: 'amazon.titan-embed-text-v2:0',
      maxOutputTokens: 2000,
    });
    expect(c.roleArn).toBeUndefined();
    expect(createAiProvider(c).name).toBe('fake');
  });
  it('reports invalid keys without values', () => {
    expect(() =>
      loadAiConfig({ AWS_ROLE_ARN: 'secret-value', AI_PROVIDER: 'x' }),
    ).toThrow(/AI_PROVIDER, AWS_ROLE_ARN|AWS_ROLE_ARN, AI_PROVIDER/);
    try {
      loadAiConfig({ AWS_ROLE_ARN: 'secret-value' });
    } catch (error) {
      expect(String(error)).not.toContain('secret-value');
    }
  });
  it('accepts a Vercel OIDC role and builds the Bedrock provider', () => {
    const c = loadAiConfig({
      AI_PROVIDER: 'bedrock',
      AWS_ROLE_ARN: 'arn:aws:iam::777539904420:role/mba-dev-vercel-bedrock',
    });
    expect(c.roleArn).toContain('mba-dev-vercel-bedrock');
    expect(createAiProvider(c).name).toBe('bedrock');
  });
});

describe('BedrockProvider.generate', () => {
  it('sends a Converse request in India and returns text with usage', async () => {
    const client = sender(() => ({
      output: {
        message: { content: [{ text: ' Revenue ' }, { text: 'up.' }] },
      },
      stopReason: 'end_turn',
      usage: { inputTokens: 12, outputTokens: 4 },
    }));
    const result = await new BedrockProvider(config, client).generate({
      ...ask,
      system: 'You are MBA',
      maxTokens: 9999,
      temperature: 0.2,
    });
    expect(result).toEqual({
      text: 'Revenue up.',
      stopReason: 'end_turn',
      usage: { model: config.textModelId, inputTokens: 12, outputTokens: 4 },
    });
    const command = client.send.mock.calls[0]?.[0] as ConverseCommand;
    expect(command).toBeInstanceOf(ConverseCommand);
    expect(command.input).toMatchObject({
      modelId: config.textModelId,
      system: [{ text: 'You are MBA' }],
      inferenceConfig: { maxTokens: 500, temperature: 0.2 },
    });
  });
  it('defaults missing usage and stop reason', async () => {
    const client = sender(() => ({ output: { message: { content: [{}] } } }));
    const result = await new BedrockProvider(config, client).generate(ask);
    expect(result).toMatchObject({ text: '', stopReason: 'unknown' });
    expect(result.usage.inputTokens).toBe(0);
  });
  it('rejects malformed conversations', async () => {
    const provider = new BedrockProvider(
      config,
      sender(() => ({})),
    );
    for (const messages of [
      [],
      [{ role: 'assistant' as const, text: 'hi' }],
      [
        { role: 'user' as const, text: 'a' },
        { role: 'user' as const, text: 'b' },
      ],
      [{ role: 'user' as const, text: '   ' }],
      [{ role: 'user' as const, text: 'x'.repeat(200_001) }],
    ])
      expect(await code(provider.generate({ ...ask, messages }))).toBe(
        'AI_INVALID_REQUEST',
      );
  });
  it('treats a missing message as an invalid response', async () => {
    const provider = new BedrockProvider(
      config,
      sender(() => ({})),
    );
    expect(await code(provider.generate(ask))).toBe('AI_INVALID_RESPONSE');
  });
  it.each([
    ['ThrottlingException', 'AI_THROTTLED', true],
    ['ServiceQuotaExceededException', 'AI_THROTTLED', true],
    ['ServiceUnavailableException', 'AI_PROVIDER_UNAVAILABLE', true],
    ['ModelNotReadyException', 'AI_PROVIDER_UNAVAILABLE', true],
    ['TimeoutError', 'AI_TIMEOUT', true],
    ['AccessDeniedException', 'AI_PROVIDER_UNAVAILABLE', false],
  ])('maps %s to %s', async (name, expected, retryable) => {
    const provider = new BedrockProvider(
      config,
      sender(() => {
        throw Object.assign(new Error('provider detail with customer text'), {
          name,
        });
      }),
    );
    const error = await provider.generate(ask).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(AiError);
    expect((error as AiError).code).toBe(expected);
    expect((error as AiError).retryable).toBe(retryable);
    expect((error as AiError).message).not.toContain('customer');
  });
  it('maps non-Error rejections', async () => {
    const provider = new BedrockProvider(
      config,
      sender(() => {
        throw { name: 'ThrottlingException' };
      }),
    );
    expect(await code(provider.generate(ask))).toBe('AI_THROTTLED');
    const plain = new BedrockProvider(
      config,
      sender(() => {
        throw 'boom';
      }),
    );
    expect(await code(plain.generate(ask))).toBe('AI_PROVIDER_UNAVAILABLE');
  });
  it('honours a caller abort signal', async () => {
    const controller = new AbortController();
    const client = sender(() => ({
      output: { message: { content: [{ text: 'ok' }] } },
    }));
    await new BedrockProvider(config, client).generate({
      ...ask,
      signal: controller.signal,
    });
    const options = client.send.mock.calls[0]?.[1] as {
      abortSignal: AbortSignal;
    };
    controller.abort();
    expect(options.abortSignal.aborted).toBe(true);
  });
});

describe('BedrockProvider.embed', () => {
  it('embeds each text with Titan V2 at 1024 dimensions', async () => {
    const client = sender(() => embedding());
    const result = await new BedrockProvider(config, client).embed({
      accessLevel: 'full',
      dataClass: 'full',
      texts: ['a', 'b'],
    });
    expect(result.vectors).toHaveLength(2);
    expect(result.vectors[0]).toHaveLength(EMBEDDING_DIMENSIONS);
    expect(result.usage).toEqual({
      model: config.embedModelId,
      inputTokens: 6,
      outputTokens: 0,
    });
    const command = client.send.mock.calls[0]?.[0] as InvokeModelCommand;
    expect(command).toBeInstanceOf(InvokeModelCommand);
    expect(JSON.parse(command.input.body as string)).toEqual({
      inputText: 'a',
      dimensions: 1024,
      normalize: true,
    });
  });
  it('rejects bad batches before calling Bedrock', async () => {
    const client = sender(() => embedding());
    const provider = new BedrockProvider(config, client);
    const base = { accessLevel: 'full' as const, dataClass: 'full' as const };
    for (const texts of [
      [],
      Array(MAX_EMBED_BATCH + 1).fill('x'),
      [' '],
      ['x'.repeat(MAX_EMBED_CHARS + 1)],
    ])
      expect(await code(provider.embed({ ...base, texts }))).toBe(
        'AI_INVALID_REQUEST',
      );
    expect(client.send).not.toHaveBeenCalled();
  });
  it.each([
    [{ body: new TextEncoder().encode('not json') }],
    [{ body: new TextEncoder().encode(JSON.stringify({ embedding: [1, 2] })) }],
    [
      {
        body: new TextEncoder().encode(
          JSON.stringify({
            embedding: Array(EMBEDDING_DIMENSIONS).fill('x'),
          }),
        ),
      },
    ],
  ])('rejects malformed embeddings', async (response) => {
    const provider = new BedrockProvider(
      config,
      sender(() => response),
    );
    expect(
      await code(
        provider.embed({
          accessLevel: 'full',
          dataClass: 'full',
          texts: ['a'],
        }),
      ),
    ).toBe('AI_INVALID_RESPONSE');
  });
  it('maps provider failures', async () => {
    const provider = new BedrockProvider(
      config,
      sender(() => {
        throw Object.assign(new Error('x'), { name: 'ValidationException' });
      }),
    );
    expect(
      await code(
        provider.embed({
          accessLevel: 'full',
          dataClass: 'full',
          texts: ['a'],
        }),
      ),
    ).toBe('AI_PROVIDER_UNAVAILABLE');
  });
  it('tolerates a missing token count', async () => {
    const provider = new BedrockProvider(
      config,
      sender(() => ({
        body: new TextEncoder().encode(
          JSON.stringify({ embedding: Array(EMBEDDING_DIMENSIONS).fill(0) }),
        ),
      })),
    );
    const result = await provider.embed({
      accessLevel: 'full',
      dataClass: 'full',
      texts: ['a'],
    });
    expect(result.usage.inputTokens).toBe(0);
  });
});

describe('FakeProvider', () => {
  const fake = new FakeProvider();
  it('returns deterministic unit vectors', async () => {
    const request = {
      accessLevel: 'full' as const,
      dataClass: 'full' as const,
      texts: ['revenue', 'revenue', 'stock'],
    };
    const { vectors } = await fake.embed(request);
    const [a, b, c] = vectors as [number[], number[], number[]];
    expect(a).toHaveLength(EMBEDDING_DIMENSIONS);
    expect(Math.hypot(...a)).toBeCloseTo(1, 6);
    expect(a).toEqual(b);
    expect(a).not.toEqual(c);
  });
  it('echoes without leaving the process and applies the same guards', async () => {
    const result = await fake.generate(ask);
    expect(result.text).toBe('[fake AI] Summarise today');
    expect(await code(fake.generate({ ...ask, accessLevel: 'off' }))).toBe(
      'AI_DISABLED',
    );
    expect(
      await code(
        fake.embed({ accessLevel: 'full', dataClass: 'full', texts: [] }),
      ),
    ).toBe('AI_INVALID_REQUEST');
  });
});

describe('invokeBedrockVision', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it('rejects when provider is not bedrock without sending a request', async () => {
    const sendSpy = vi.spyOn(BedrockRuntimeClient.prototype, 'send');
    vi.stubEnv('AI_PROVIDER', 'fake');

    expect(
      await code(
        invokeBedrockVision({
          imageBase64: Buffer.from('primary').toString('base64'),
          prompt: 'Read bill',
        }),
      ),
    ).toBe('AI_PROVIDER_UNAVAILABLE');

    expect(
      await code(
        invokeBedrockVision({
          imageBase64: Buffer.from('primary').toString('base64'),
          prompt: 'Read bill',
          config: { ...config, provider: 'fake' },
        }),
      ),
    ).toBe('AI_PROVIDER_UNAVAILABLE');
    expect(sendSpy).not.toHaveBeenCalled();
  });

  it('sends context and primary JPEG images in order and returns joined text and tokens', async () => {
    const sendSpy = vi
      .spyOn(BedrockRuntimeClient.prototype, 'send')
      .mockResolvedValue({
        output: {
          message: { content: [{ text: ' {"items": ' }, { text: '[]} ' }] },
        },
        usage: { inputTokens: 40, outputTokens: 12 },
      } as never);

    const contextB64 = Buffer.from('context-jpeg').toString('base64');
    const primaryB64 = Buffer.from('primary-jpeg').toString('base64');
    const result = await invokeBedrockVision({
      imageBase64: primaryB64,
      contextImageBase64: contextB64,
      prompt: 'Extract rows',
      config,
    });

    expect(result).toEqual({ text: '{"items": []}', tokens: 52 });
    expect(sendSpy).toHaveBeenCalledTimes(1);
    const command = sendSpy.mock.calls[0]?.[0] as ConverseCommand;
    expect(command).toBeInstanceOf(ConverseCommand);
    expect(command.input.modelId).toBe(config.textModelId);
    expect(command.input.inferenceConfig).toEqual({
      maxTokens: 4096,
      temperature: 0,
    });
    expect(command.input.messages?.[0]).toEqual({
      role: 'user',
      content: [
        { text: 'Extract rows' },
        {
          image: {
            format: 'jpeg',
            source: { bytes: Buffer.from('context-jpeg') },
          },
        },
        {
          image: {
            format: 'jpeg',
            source: { bytes: Buffer.from('primary-jpeg') },
          },
        },
      ],
    });
  });

  it('defaults missing output content and usage for single-image calls', async () => {
    const sendSpy = vi
      .spyOn(BedrockRuntimeClient.prototype, 'send')
      .mockResolvedValue({} as never);

    const result = await invokeBedrockVision({
      imageBase64: Buffer.from('single-jpeg').toString('base64'),
      prompt: 'Read strip',
      config: { ...config, maxOutputTokens: 8192 },
    });

    expect(result).toEqual({ text: '', tokens: 0 });
    const command = sendSpy.mock.calls[0]?.[0] as ConverseCommand;
    expect(command.input.inferenceConfig).toEqual({
      maxTokens: 8192,
      temperature: 0,
    });
    expect(command.input.messages?.[0]?.content).toHaveLength(2);
  });

  it('maps Bedrock client errors through mapError', async () => {
    vi.spyOn(BedrockRuntimeClient.prototype, 'send').mockRejectedValue(
      Object.assign(new Error('rate limit'), { name: 'ThrottlingException' }),
    );

    expect(
      await code(
        invokeBedrockVision({
          imageBase64: Buffer.from('single-jpeg').toString('base64'),
          prompt: 'Read strip',
          config,
        }),
      ),
    ).toBe('AI_THROTTLED');
  });
});

it('limits a metered Bedrock request to one SDK attempt', async () => {
  const client = createBedrockClient(config);
  try {
    expect(await client.config.maxAttempts()).toBe(1);
  } finally {
    client.destroy();
  }
});
