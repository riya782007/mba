import { afterEach, describe, expect, it, vi } from 'vitest';

import { seller } from '../src/shop-billing';

describe("Newvora's receipt issuer", () => {
  afterEach(() => vi.unstubAllEnvs());
  it('prints the Udyam number and keeps the personal PAN off', () => {
    vi.stubEnv('NEWVORA_UDYAM', ' udyam-dl-00-0000000 ');
    vi.stubEnv('NEWVORA_PAN', 'ABCDE1234F');
    expect(seller()).toMatchObject({
      udyam: 'UDYAM-DL-00-0000000',
      pan: null,
    });
  });
  it('falls back to the PAN and ignores a malformed Udyam number', () => {
    vi.stubEnv('NEWVORA_UDYAM', 'UDYAM-123');
    vi.stubEnv('NEWVORA_PAN', 'ABCDE1234F');
    expect(seller()).toMatchObject({ udyam: null, pan: 'ABCDE1234F' });
  });
});
