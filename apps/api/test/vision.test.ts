import sharp from 'sharp';
import { afterEach, expect, it, vi } from 'vitest';

import {
  cleanPhoto,
  configuration,
  dispatch,
  paidAllowance,
  parseAiJson,
} from '../src/vision';
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});
it('defaults to no external processing and requires cost configuration', () => {
  vi.stubEnv('LABEL_OPENAI_KEY', 'fixture');
  expect(configuration('openai')).toBeUndefined();
  vi.stubEnv('LABEL_EXTERNAL_AI', 'true');
  vi.stubEnv('LABEL_PROCESSING_APPROVED', 'true');
  vi.stubEnv('AI_ALLOW_CROSS_REGION', 'true');
  expect(configuration('openai')).toBeUndefined();
  vi.stubEnv('LABEL_OPENAI_PAISE_PER_MILLION', '200');
  vi.stubEnv('LABEL_OPENAI_MODEL', 'vision');
  expect(configuration('openai')).toMatchObject({ model: 'vision' });
});
it('rejects non-images and normalizes an actual synthetic photo', async () => {
  await expect(cleanPhoto('dGV4dA==')).rejects.toThrow();
  const b = await sharp({
    create: { width: 400, height: 500, channels: 3, background: 'white' },
  })
    .png()
    .toBuffer();
  const jpg = await cleanPhoto(b.toString('base64'));
  expect((await sharp(jpg).metadata()).format).toBe('jpeg');
});
it.each(['openai', 'gemini', 'groq'] as const)(
  'handles %s responses without echoing private content',
  async (provider) => {
    const text = JSON.stringify({ lines: [{ name: 'Ring' }] });
    const request = vi.fn(async () =>
      Response.json({
        usage: { total_tokens: 42 },
        usageMetadata: { totalTokenCount: 42 },
        choices: [{ message: { content: text } }],
        candidates: [{ content: { parts: [{ text }] } }],
      }),
    );
    vi.stubGlobal('fetch', request);
    const answer = await dispatch(
      { provider, image: 'data', prompt: 'test', json: true },
      { key: 'private', model: 'vision', price: 200 },
      AbortSignal.timeout(500),
    );
    expect(answer).toEqual({ tokens: 42, body: JSON.parse(text) });
    expect(request).toHaveBeenCalledOnce();
  },
);
it('rejects vision calls when cross-region processing is disabled', () => {
  for (const [k, v] of Object.entries({
    LABEL_EXTERNAL_AI: 'true',
    LABEL_PROCESSING_APPROVED: 'true',
    LABEL_OPENAI_KEY: 'offline',
    LABEL_OPENAI_MODEL: 'fixture',
    LABEL_OPENAI_PAISE_PER_MILLION: '1500',
    AI_ALLOW_CROSS_REGION: 'false',
  }))
    vi.stubEnv(k, v);
  expect(configuration('openai')).toBeUndefined();
});
it('switches a provider on with its key alone, as rungnna does', () => {
  for (const k of [
    'LABEL_EXTERNAL_AI',
    'LABEL_PROCESSING_APPROVED',
    'AI_ALLOW_CROSS_REGION',
    'LABEL_GEMINI_KEY',
  ])
    vi.stubEnv(k, '');
  vi.stubEnv('GEMINI_API_KEY', 'offline');
  expect(configuration('gemini')).toMatchObject({ key: 'offline' });
});
it('classifies the Groq parameter refusal separately from failed credit', async () => {
  const request = vi
    .fn()
    .mockResolvedValueOnce(
      new Response('response_format json_object not supported', {
        status: 400,
      }),
    )
    .mockResolvedValueOnce(new Response('out of credit', { status: 429 }));
  vi.stubGlobal('fetch', request);
  const send = () =>
    dispatch(
      { provider: 'groq', image: 'data', prompt: 'read', json: true },
      { key: 'fixture', model: 'test', price: 1 },
      AbortSignal.timeout(500),
    );
  expect((await send()).body).toBe('unsupported');
  expect((await send()).body).toBeNull();
});
it('extracts markdown-fenced JSON from Groq retries and caps owner-configured AI paid limits', () => {
  expect(parseAiJson('```json\n{"lines":[{"name":"Ring"}]}\n```')).toEqual({
    lines: [{ name: 'Ring' }],
  });
  expect(
    parseAiJson('Here is the bill:\n{"lines":[{"name":"Bangle"}]}'),
  ).toEqual({ lines: [{ name: 'Bangle' }] });
  expect(parseAiJson('not json')).toBeNull();

  expect(paidAllowance(0)).toBe(300);
  expect(paidAllowance(50)).toBe(50);
  expect(paidAllowance(100000)).toBe(300);
  vi.stubEnv('AI_PAID_MONTHLY_LIMIT', '500');
  expect(paidAllowance(100000)).toBe(500);
});
