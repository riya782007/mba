import { expect, it, vi } from 'vitest';

import { seal, unseal } from '../src/code-key';
it('binds a shop secret to its tenant and refuses a forged ciphertext', () => {
  vi.stubEnv('LABEL_CODE_MASTER_KEY', Buffer.alloc(32, 4).toString('base64'));
  try {
    const value = seal('shop', 'ABCDEFGHIJ');
    expect(value).not.toContain('ABCDEFGHIJ');
    expect(unseal('shop', value)).toBe('ABCDEFGHIJ');
    expect(() => unseal('other', value)).toThrow();
    expect(() => unseal('shop', value.slice(5))).toThrow();
  } finally {
    vi.unstubAllEnvs();
  }
});
