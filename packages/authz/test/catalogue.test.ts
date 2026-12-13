import { expect, it } from 'vitest';

import { canCatalogue, catalogueActions } from '../src';
it('requires each grant independently and keeps owner actions private', () => {
  for (const action of catalogueActions) {
    expect(canCatalogue('owner', [], action)).toBe(true);
    for (const role of [
      'manager',
      'member',
      'admin',
      'viewer',
      'accountant',
      'unknown',
    ]) {
      expect(canCatalogue(role, [], action)).toBe(false);
      expect(canCatalogue(role, [action], action)).toBe(
        role !== 'unknown' &&
          !['settings', 'cancel', 'openReturn'].includes(action),
      );
    }
  }
});
