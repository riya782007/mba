import { generateKeyPairSync } from 'node:crypto';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@vercel/oidc', () => ({
  getVercelOidcToken: vi.fn(async () => 'vercel.synthetic.jwt'),
}));

import {
  candidates,
  checkDeepseekModel,
  externalConfig,
  externalOrder,
  invokeShopAi,
} from '../src/shop-ai';
import { availableReaders, resolveVisionOrder } from '../src/vision';

const secret = 'synthetic-only-test-credential';
const input = {
  prompt: 'Return JSON',
  images: ['c2FtcGxl'],
  maxTokens: 1000,
  signal: new AbortController().signal,
};
describe('Automatic AI adapters (offline)', () => {
  beforeEach(() => {
    for (const p of externalOrder)
      vi.stubEnv(p.toUpperCase() + '_API_KEY', secret);
    for (const k of [
      'AI_ALLOW_CROSS_REGION',
      'LABEL_EXTERNAL_AI',
      'LABEL_PROCESSING_APPROVED',
    ])
      vi.stubEnv(k, 'true');
    vi.stubEnv('AI_PROVIDER', 'bedrock');
    vi.stubEnv('AWS_REGION', 'ap-south-1');
    vi.stubEnv('AI_PHOTO_ORDER', 'gemini,openai,groq,meta');
    vi.stubGlobal('fetch', vi.fn());
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });
  it('counts a truncated Gemini reply and never returns hidden thinking', async () => {
    vi.mocked(fetch).mockResolvedValueOnce(
      Response.json({
        candidates: [
          {
            finishReason: 'MAX_TOKENS',
            content: { parts: [{ thought: true, text: 'hidden' }] },
          },
        ],
        usageMetadata: { totalTokenCount: 256 },
      }),
    );
    await expect(
      invokeShopAi('gemini', { ...input, maxTokens: 256 }),
    ).rejects.toMatchObject({ reason: 'unreadable_reply', tokens: 256 });
    expect(String(vi.mocked(fetch).mock.calls[0]?.[1]?.body)).toContain(
      '"thinkingLevel":"MINIMAL"',
    );
  });
  it.each([
    [401, 'key_rejected'],
    [402, 'credit_exhausted'],
    [403, 'access_denied'],
    [429, 'busy'],
  ] as const)(
    'separates DeepSeek discovery errors (%d) without sending a photo',
    async (status, reason) => {
      vi.mocked(fetch).mockResolvedValueOnce(new Response(null, { status }));
      await expect(checkDeepseekModel(input.signal)).rejects.toMatchObject({
        reason,
        status,
      });
      const request = vi.mocked(fetch).mock.calls[0];
      expect(request?.[0]).toBe('https://api.deepseek.com/models');
      expect(request?.[1]?.body).toBeUndefined();
      expect(request?.[1]?.redirect).toBe('error');
      expect(fetch).toHaveBeenCalledOnce();
    },
  );
  it('does not mistake a text-only model for photo support', async () => {
    vi.mocked(fetch).mockResolvedValueOnce(
      Response.json({
        data: [{ id: 'deepseek-flash', input_modalities: ['text'] }],
      }),
    );
    await expect(checkDeepseekModel(input.signal)).rejects.toMatchObject({
      reason: 'image_unsupported',
    });
  });
  it('does not transmit a pasted mask or a tracking ID', async () => {
    for (const value of ['masked********example', 'tracking...example']) {
      vi.stubEnv('DEEPSEEK_API_KEY', value);
      await expect(invokeShopAi('deepseek', input)).rejects.toMatchObject({
        reason: 'key_format',
      });
    }
    expect(fetch).not.toHaveBeenCalled();
  });
  it('treats the empty Vercel slot as disabled, keeps existing shops on AWS, and never sends credentials to the UI', () => {
    vi.stubEnv('DEEPSEEK_API_KEY', 'DISABLED_UNTIL_OWNER_ADDS_KEY');
    expect(availableReaders()).toEqual([
      'gemini',
      'groq',
      'openai',
      'meta',
      'bedrock',
    ]);
    expect(resolveVisionOrder()).toEqual(['bedrock']);
    expect(resolveVisionOrder(['groq', 'deepseek', 'gemini', 'groq'])).toEqual([
      'groq',
      'gemini',
    ]);
    expect(JSON.stringify(externalConfig('openai'))).not.toContain(secret);
    expect(fetch).not.toHaveBeenCalled();
  });
  it('chooses by workload, with cheaper configured equivalents first and limited retries', async () => {
    expect(candidates('bill').slice(0, 2)).toEqual(['deepseek', 'gemini']);
    expect(candidates('dense').slice(0, 3)).toEqual([
      'gemini',
      'deepseek',
      'openai',
    ]);
    expect(candidates('question')[0]).toBe('groq');
    expect(candidates('summary')[0]).toBe('deepseek');
    vi.stubEnv('LABEL_GEMINI_PAISE_PER_MILLION', '500');
    vi.stubEnv('LABEL_DEEPSEEK_PAISE_PER_MILLION', '750');
    expect(candidates('bill')[0]).toBe('gemini');
    vi.mocked(fetch).mockResolvedValueOnce(new Response(null, { status: 429 }));
    await expect(invokeShopAi('gemini', input)).rejects.toMatchObject({
      reason: 'busy',
    });
    expect(candidates('bill')).not.toContain('gemini');
    expect(candidates('bill', Date.now() + 61000)[0]).toBe('gemini');
    vi.mocked(fetch).mockResolvedValueOnce(
      Response.json({ candidates: [{ content: { parts: [{ text: '{}' }] } }] }),
    );
    await invokeShopAi('gemini', input);
    vi.stubEnv('DEEPSEEK_API_KEY', '');
    expect(candidates('summary')[0]).toBe('meta');
  });
  it.each([
    'AI_ALLOW_CROSS_REGION',
    'LABEL_EXTERNAL_AI',
    'LABEL_PROCESSING_APPROVED',
    'AI_PROVIDER',
  ])('fails closed without %s', async (k) => {
    vi.stubEnv(k, undefined);
    await expect(invokeShopAi('deepseek', input)).rejects.toMatchObject({
      reason: 'unavailable',
    });
    expect(fetch).not.toHaveBeenCalled();
  });
  it.each([
    ['gemini', 'generativelanguage.googleapis.com'],
    ['deepseek', 'api.deepseek.com'],
    ['openai', 'api.openai.com'],
    ['groq', 'api.groq.com'],
    ['meta', 'api.llama.com'],
  ] as const)('routes images to %s only', async (p, host) => {
    const gem = p === 'gemini';
    vi.mocked(fetch).mockResolvedValueOnce(
      Response.json(
        gem
          ? {
              candidates: [
                {
                  finishReason: 'STOP',
                  content: {
                    parts: [{ thought: true, text: 'skip' }, { text: '{}' }],
                  },
                },
              ],
              usageMetadata: { totalTokenCount: 77 },
            }
          : {
              choices: [{ finish_reason: 'stop', message: { content: '{}' } }],
              usage: { total_tokens: 77 },
            },
      ),
    );
    expect(await invokeShopAi(p, input)).toEqual({ text: '{}', tokens: 77 });
    expect(fetch).toHaveBeenCalledOnce();
    const [url, options] = vi.mocked(fetch).mock.calls[0] ?? [];
    expect(new URL(String(url)).origin).toBe('https://' + host);
    expect(String(url)).not.toContain(secret);
    expect(options?.redirect).toBe('error');
    expect(options?.headers).toMatchObject(
      gem
        ? { 'x-goog-api-key': secret }
        : { authorization: 'Bearer ' + secret },
    );
    const body = String(options?.body);
    expect(body).not.toContain(secret);
    expect(body).toContain('image/jpeg');
    expect(body).toContain(input.images[0]);
    if (p === 'openai') expect(body).toContain('"store":false');
    if (p === 'deepseek') expect(body).toContain('deepseek-flash');
  });
  it.each([
    [401, 'key_rejected'],
    [402, 'credit_exhausted'],
    [403, 'access_denied'],
    [408, 'timed_out'],
    [404, 'model_not_found'],
    [429, 'busy'],
    [503, 'provider_down'],
  ] as const)(
    'cleans HTTP %d errors without a retry',
    async (status, reason) => {
      vi.mocked(fetch).mockResolvedValueOnce(
        new Response('private bill and credentials', { status }),
      );
      await expect(invokeShopAi('meta', input)).rejects.toMatchObject({
        message: 'AI_PROVIDER_FAILED',
        reason,
      });
      expect(fetch).toHaveBeenCalledOnce();
    },
  );
  it('spends Google Cloud credit first through Vertex AI, signs in once, and falls back when the credit stops', async () => {
    const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
    const account = {
      type: 'service_account',
      project_id: 'newvora-ai-test',
      client_email: 'reader@newvora-ai-test.iam.gserviceaccount.com',
      private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }),
    };
    expect(candidates('bill')[0]).toBe('deepseek');
    vi.stubEnv(
      'VERTEX_CREDENTIALS',
      Buffer.from(JSON.stringify(account)).toString('base64'),
    );
    vi.stubEnv('VERTEX_LOCATION', 'asia-south1');
    expect(candidates('bill').slice(0, 2)).toEqual(['vertex', 'deepseek']);
    expect(candidates('summary')[0]).toBe('vertex');
    expect(JSON.stringify(externalConfig('vertex'))).not.toContain(
      'PRIVATE KEY',
    );
    const reply = () =>
      Response.json({
        candidates: [
          { finishReason: 'STOP', content: { parts: [{ text: '{"a":1}' }] } },
        ],
        usageMetadata: { totalTokenCount: 42 },
      });
    vi.mocked(fetch)
      .mockResolvedValueOnce(
        Response.json({
          access_token: 'ya29.synthetic-token',
          expires_in: 3599,
        }),
      )
      .mockResolvedValueOnce(reply())
      .mockResolvedValueOnce(reply());
    expect(await invokeShopAi('vertex', input)).toEqual({
      text: '{"a":1}',
      tokens: 42,
    });
    await invokeShopAi('vertex', input);
    const calls = vi.mocked(fetch).mock.calls;
    expect(calls).toHaveLength(3);
    expect(String(calls[0]?.[0])).toBe('https://oauth2.googleapis.com/token');
    expect(String(calls[1]?.[0])).toBe(
      'https://asia-south1-aiplatform.googleapis.com/v1/projects/newvora-ai-test/locations/asia-south1/publishers/google/models/gemini-3.5-flash:generateContent',
    );
    const sent = calls[1]?.[1] as RequestInit;
    expect((sent.headers as Record<string, string>).authorization).toBe(
      'Bearer ya29.synthetic-token',
    );
    expect(JSON.parse(String(sent.body)).contents[0].parts[1]).toEqual({
      inlineData: { mimeType: 'image/jpeg', data: 'c2FtcGxl' },
    });
    expect(JSON.parse(String(sent.body)).generationConfig).toMatchObject({
      maxOutputTokens: 1000,
      thinkingConfig: { thinkingLevel: 'LOW' },
    });
    // Credit used up or billing closed: Google refuses, the shop moves on.
    vi.mocked(fetch).mockResolvedValueOnce(new Response(null, { status: 403 }));
    await expect(invokeShopAi('vertex', input)).rejects.toMatchObject({
      reason: 'access_denied',
    });
    expect(candidates('bill')[0]).toBe('deepseek');
    vi.stubEnv('VERTEX_CREDENTIALS', '{"type":"service_account"}');
    expect(externalConfig('vertex')).toBeUndefined();
  });
  it('signs in to Vertex AI without a key, using the Vercel token exchanged with Google', async () => {
    vi.stubEnv(
      'VERTEX_WIF_AUDIENCE',
      '//iam.googleapis.com/projects/123456789012/locations/global/workloadIdentityPools/vercel/providers/vercel',
    );
    vi.stubEnv(
      'VERTEX_SERVICE_ACCOUNT',
      'newvora-vertex@newvora-ai-test.iam.gserviceaccount.com',
    );
    vi.stubEnv('VERTEX_PROJECT', 'newvora-ai-test');
    // The test before left Vertex resting after Google refused it.
    expect(candidates('bill', Date.now() + 301000)[0]).toBe('vertex');
    vi.mocked(fetch)
      .mockResolvedValueOnce(
        Response.json({ access_token: 'federated-token-1' }),
      )
      .mockResolvedValueOnce(
        Response.json({
          accessToken: 'ya29.impersonated',
          expireTime: new Date(Date.now() + 3600000).toISOString(),
        }),
      )
      .mockResolvedValueOnce(
        Response.json({
          candidates: [
            { finishReason: 'STOP', content: { parts: [{ text: '{}' }] } },
          ],
        }),
      );
    await invokeShopAi('vertex', input);
    const calls = vi.mocked(fetch).mock.calls;
    expect(String(calls[0]?.[0])).toBe('https://sts.googleapis.com/v1/token');
    expect(
      JSON.parse(String((calls[0]?.[1] as RequestInit).body)),
    ).toMatchObject({
      subjectToken: 'vercel.synthetic.jwt',
      audience:
        '//iam.googleapis.com/projects/123456789012/locations/global/workloadIdentityPools/vercel/providers/vercel',
    });
    expect(String(calls[1]?.[0])).toBe(
      'https://iamcredentials.googleapis.com/v1/projects/-/serviceAccounts/newvora-vertex%40newvora-ai-test.iam.gserviceaccount.com:generateAccessToken',
    );
    expect(String(calls[2]?.[0])).toBe(
      'https://aiplatform.googleapis.com/v1/projects/newvora-ai-test/locations/global/publishers/google/models/gemini-3.5-flash:generateContent',
    );
    expect(
      ((calls[2]?.[1] as RequestInit).headers as Record<string, string>)
        .authorization,
    ).toBe('Bearer ya29.impersonated');
    vi.stubEnv('VERTEX_SERVICE_ACCOUNT', 'not-an-account');
    expect(externalConfig('vertex')).toBeUndefined();
  });
  it('signs in to Vertex AI with the Cloud Run service account', async () => {
    vi.stubEnv('K_SERVICE', 'mba-api');
    vi.stubEnv('VERTEX_PROJECT', 'newvora-ai-test');
    vi.stubEnv('VERTEX_LOCATION', 'asia-south1');
    expect(candidates('bill', Date.now() + 301000)[0]).toBe('vertex');
    vi.mocked(fetch)
      .mockResolvedValueOnce(
        Response.json({ access_token: 'ya29.cloud-run', expires_in: 3599 }),
      )
      .mockResolvedValueOnce(
        Response.json({
          candidates: [
            { finishReason: 'STOP', content: { parts: [{ text: '{}' }] } },
          ],
        }),
      );
    await invokeShopAi('vertex', input);
    const calls = vi.mocked(fetch).mock.calls;
    expect(String(calls[0]?.[0])).toBe(
      'http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/token',
    );
    expect(
      ((calls[0]?.[1] as RequestInit).headers as Record<string, string>)[
        'Metadata-Flavor'
      ],
    ).toBe('Google');
    expect(String(calls[1]?.[0])).toContain(
      'https://asia-south1-aiplatform.googleapis.com/v1/projects/newvora-ai-test/locations/asia-south1/',
    );
    vi.stubEnv('K_SERVICE', '');
    expect(externalConfig('vertex')).toBeUndefined();
  });
  it('rejects truncated drafts, filtered responses and malformed answers', async () => {
    for (const [answer, reason] of [
      [
        { choices: [{ finish_reason: 'length', message: { content: '{}' } }] },
        'unreadable_reply',
      ],
      [
        {
          choices: [
            { finish_reason: 'content_filter', message: { content: null } },
          ],
        },
        'blocked',
      ],
      [{ choices: [{ message: { refusal: 'no' } }] }, 'blocked'],
      [{ choices: [{ finish_reason: 'content_filter' }] }, 'blocked'],
      [{}, 'unreadable_reply'],
    ] as const) {
      vi.mocked(fetch).mockResolvedValueOnce(Response.json(answer));
      await expect(invokeShopAi('openai', input)).rejects.toMatchObject({
        reason,
      });
    }
  });
});
