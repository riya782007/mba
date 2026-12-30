import { stopsOffers } from '@mba/contracts';
import { describe, expect, it } from 'vitest';

import { shopReply } from '../lib/shop-reply';

describe('Jewellery inbox', () => {
  it.each([
    'STOP!',
    'Opt out',
    'No more offers',
    'बंद करें।',
    'band karo',
    'ऑफर बंद करें',
  ])('does not offer a reply to %s', (s) => {
    expect(stopsOffers(s)).toBe(true);
    expect(shopReply(s)).toBeUndefined();
  });
  it('prioritises service over sales and asks for evidence before quoting', () => {
    expect(stopsOffers('stop my order')).toBe(false);
    expect(shopReply('return this necklace')?.en).toBe('After-sales');
    expect(shopReply('इसका दाम?')?.hindi).toContain('डिज़ाइन');
    expect(shopReply('wholesale price kitna?')?.en).toBe('Wholesale');
    expect(shopReply('tracking please')?.en).toBe('Order');
    expect(shopReply('hello')).toBeUndefined();
  });
});
