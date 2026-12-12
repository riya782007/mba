import sharp from 'sharp';
import { afterEach, expect, it, vi } from 'vitest';

import { cleanPhoto, configuration, dispatch } from '../src/vision';
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});
it('defaults to no external processing and requires cost configuration', () => {
  vi.stubEnv('LABEL_OPENAI_KEY', 'fixture');
  expect(configuration('openai')).toBeUndefined();
  vi.stubEnv('LABEL_EXTERNAL_AI', 'true');
  vi.stubEnv('LABEL_PROCESSING_APPROVED', 'true');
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
