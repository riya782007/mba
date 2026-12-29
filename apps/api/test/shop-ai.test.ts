import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  candidates,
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
      reason: 'out_of_credit_or_busy',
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
    [402, 'out_of_credit_or_busy'],
    [404, 'model_not_found'],
    [429, 'out_of_credit_or_busy'],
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
