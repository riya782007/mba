import { expect, it } from 'vitest';

import { permissions, roles } from '../src/commands';
import { readCount, readPacketSize } from '../src/counts';
it.each(['12', '12.0', '12 PCS', '12 PCS/BOX', 'X12', '1 DZN', '1 dozen'])(
  'reads %s',
  (n) => expect(readPacketSize(n)).toBe('12'),
);
it.each(['unclear', '2.5', '1,2', '0'])('keeps ambiguous %s for review', (n) =>
  expect(readCount(n)).toBe(n),
);
it.each(roles)('grants print without reading costs to %s', () => {
  expect(permissions(false, ['labels.print', 'purchases.ai_save'])).toEqual({
    owner: false,
    print: true,
    design: false,
    save: false,
    read: false,
  });
  expect(permissions(false, ['cost.view', 'purchases.ai_save'])).toMatchObject({
    save: true,
    read: false,
    print: false,
  });
});
it('parses Hindi counts and Indian grouping only on valid quantity inputs', () => {
  expect(readCount('२३ PCS')).toBe('23');
  expect(readCount('१,१०,५००')).toBe('110500');
  expect(readPacketSize('१ DZN')).toBe('12');
  expect(readPacketSize('६ PCS/PKT')).toBe('6');
  expect(readCount('१,२')).toBe('1,2');
});
