import sharp from 'sharp';
import { afterEach, expect, it, vi } from 'vitest';

import {
  cleanPhoto,
  failureReason,
  paidAllowance,
  parseAiJson,
} from '../src/vision';
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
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
it('never returns provider messages in diagnostic results', () => {
  expect(failureReason(new Error('sensitive detail'))).toBe('network_error');
  expect(parseAiJson('<think>discard</think>{"ok":true}')).toEqual({
    ok: true,
  });
});
it('extracts markdown-fenced JSON from Bedrock and caps owner-configured AI paid limits', () => {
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
