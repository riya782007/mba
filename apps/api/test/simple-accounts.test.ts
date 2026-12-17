import { command, startShop } from '@mba/contracts';
import { describe, expect, it } from 'vitest';

import { shopSlug } from '../src/shop';

describe('one sign-up = one shop', () => {
  it('accepts the four onboarding answers and normalises Indian mobiles', () => {
    for (const phone of ['9876543210', '+91 98765 43210', '098765-43210'])
      expect(
        startShop.parse({
          name: ' Sharma Jewellers ',
          kind: 'wholesaler',
          city: 'New Delhi',
          phone,
        }),
      ).toEqual({
        name: 'Sharma Jewellers',
        kind: 'wholesaler',
        city: 'New Delhi',
        phone: '9876543210',
      });
  });

  it('rejects landlines, short numbers and unknown business types', () => {
    const base = { name: 'Shop', kind: 'retailer', city: 'Delhi' };
    expect(startShop.safeParse({ ...base, phone: '1123456789' }).success).toBe(
      false,
    );
    expect(startShop.safeParse({ ...base, phone: '98765' }).success).toBe(
      false,
    );
    expect(
      startShop.safeParse({ ...base, kind: 'bank', phone: '9876543210' })
        .success,
    ).toBe(false);
    expect(
      startShop.safeParse({ ...base, phone: '9876543210', extra: 1 }).success,
    ).toBe(false);
  });

  it('builds a slug the database constraint accepts, even for Hindi names', () => {
    const format = /^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$/;
    for (const name of [
      'Sharma Jewellers & Sons',
      'शर्मा ज्वैलर्स',
      '!!',
      'A'.repeat(80),
      'Café Gems -- ',
    ]) {
      const slug = shopSlug(name, 'a1b2c3');
      expect(slug).toMatch(format);
      expect(slug.endsWith('-a1b2c3')).toBe(true);
    }
    expect(shopSlug('शर्मा ज्वैलर्स', 'a1b2c3')).toBe('shop-a1b2c3');
  });

  it('owner console suspend needs a reason; resume needs only the shop', () => {
    const shop = '0190a5a0-0000-7000-8000-000000000001';
    expect(command.safeParse({ action: 'suspend', shop }).success).toBe(false);
    expect(
      command.safeParse({ action: 'suspend', shop, note: 'unpaid' }).success,
    ).toBe(true);
    expect(command.safeParse({ action: 'resume', shop }).success).toBe(true);
  });
});
