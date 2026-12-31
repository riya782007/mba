import { billDraft, labelLook } from '@mba/ai';
import { billCheck } from '@mba/labels';
import sharp from 'sharp';
import { expect, it } from 'vitest';

import { samples } from './fixtures/ai/samples';
import { score, type Scores } from './fixtures/ai/score';

it('makes 10 synthetic bills and 5 labels and scores missing, changed and extra fields', async () => {
  const clean: Scores = {},
    corrupt: Scores = {};
  expect(samples.filter((s) => s.kind === 'bill')).toHaveLength(10);
  expect(samples.filter((s) => s.kind === 'label')).toHaveLength(5);
  for (const s of samples) {
    const photo = await sharp(await s.render()).metadata();
    expect(photo.format).toBe('jpeg');
    expect(Math.max(photo.width, photo.height)).toBeLessThanOrEqual(1600);
    score(clean, s, s.expected);
    if (s.kind === 'bill') {
      const d = billDraft.parse(s.expected);
      const lines = d.lines.map((l, i) => ({
        ...l,
        cost: i === 0 ? 999 : l.cost,
      }));
      score(corrupt, s, { ...d, lines });
      if (s.name === 'dense repeated articles') {
        const missing: Scores = {};
        score(missing, s, { ...d, lines: d.lines.slice(0, -1) });
        expect(missing['bill.lines.quantity']).toEqual({
          right: 11,
          total: 12,
        });
      }
      if (s.name === 'printed mismatch') {
        const line = d.lines[0];
        if (!line?.quantity || !line.cost || !line.amount || !d.total)
          throw new Error('Broken fixture');
        const check = billCheck(
          {
            supplier: 'SAMPLE',
            bill: '0009',
            date: '2026-12-19',
            rack: 'S',
            tax: 0,
            freight: 0,
            total: d.total,
            lines: [
              {
                sr: '1',
                name: line.name,
                article: 'A01',
                colour: '',
                unit: 'piece',
                quantity: line.quantity,
                cost: line.cost,
                amount: line.amount,
                stickers: 0,
              },
            ],
          },
          20,
        );
        expect(check).toMatchObject({
          mismatch: true,
          stickers: 0,
          payable: 40000,
          lines: [{ mismatch: true, amount: 40100 }],
        });
      }
    } else {
      const tag = labelLook.parse(s.expected);
      score(corrupt, s, {
        ...tag,
        fields: [...tag.fields, { role: 'other', text: 'extra' }],
      });
    }
  }
  expect(Object.values(clean).every((v) => v.right === v.total)).toBe(true);
  expect(corrupt['bill.lines.cost']).toEqual({ right: 12, total: 22 });
  expect(corrupt['label.fields.length']).toEqual({ right: 0, total: 5 });
}, 15000);
it('refuses an empty tag and a bill with no readable row, but preserves individual gaps', () => {
  expect(labelLook.safeParse({}).success).toBe(false);
  expect(billDraft.safeParse({ lines: [{ name: null }] }).success).toBe(false);
  expect(
    billDraft.parse({
      lines: [{ name: null }, { name: 'Ring', quantity: '६' }],
    }).lines,
  ).toMatchObject([{ name: '' }, { name: 'Ring', quantity: 6 }]);
});
