import { describe, expect, it } from 'vitest';

import { campaignList, consentByPhone } from '../src/consent';

describe('shopper consent', () => {
  const log = [
    {
      phone: 'a',
      purpose: 'marketing' as const,
      granted: true,
      at: '2026-12-01T10:00:00Z',
    },
    {
      phone: 'a',
      purpose: 'marketing' as const,
      granted: false,
      at: '2026-12-05T10:00:00Z',
    },
    {
      phone: 'b',
      purpose: 'marketing' as const,
      granted: false,
      at: '2026-12-01T10:00:00Z',
    },
    {
      phone: 'b',
      purpose: 'marketing' as const,
      granted: true,
      at: '2026-12-02T10:00:00Z',
    },
    // An older record arriving later does not undo a newer choice.
    {
      phone: 'b',
      purpose: 'marketing' as const,
      granted: false,
      at: '2026-11-01T10:00:00Z',
    },
  ];
  it('keeps the latest choice per mobile number', () => {
    const c = consentByPhone(log);
    expect(c.get('a')).toEqual({ granted: false, at: '2026-12-05T10:00:00Z' });
    expect(c.get('b')).toEqual({ granted: true, at: '2026-12-02T10:00:00Z' });
    expect(c.get('c')).toBeUndefined();
  });
  it('lists only shoppers whose latest choice is yes', () => {
    const c = consentByPhone(log);
    expect(
      campaignList([{ phone: 'a' }, { phone: 'b' }, { phone: 'c' }], c),
    ).toEqual([{ phone: 'b' }]);
  });
});
