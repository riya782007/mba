import { expect, it } from 'vitest';

import { assertCan, can } from '../src';
it.each([
  'owner',
  'admin',
  'accountant',
  'member',
  'manager',
  'viewer',
  undefined,
])('shop role %s cannot administer the platform', (role) => {
  const actor = { platformAdmin: false, role };
  expect(() => assertCan(actor, 'console')).toThrow();
  expect(can(actor, 'checkout')).toBe(role === 'owner');
  expect(can(actor, 'access')).toBe(!!role);
});
it('requires independent platform authority', () => {
  for (const action of ['console', 'checkout', 'access'] as const)
    expect(assertCan({ platformAdmin: true }, action)).toBeUndefined();
});
