import { expect, it } from 'vitest';

import { billingActions, canBill } from '../src';
it.each(['admin', 'manager', 'accountant', 'member', 'viewer'])(
  'requires delegated access for every action for %s',
  (role) => {
    for (const action of billingActions) {
      expect(canBill(role, [], action)).toBe(false);
      expect(canBill(role, [action], action)).toBe(
        !['settings', 'openReturn', 'writeOff'].includes(action),
      );
      expect(canBill('owner', [], action)).toBe(true);
      expect(canBill('stranger', [action], action)).toBe(false);
    }
  },
);
