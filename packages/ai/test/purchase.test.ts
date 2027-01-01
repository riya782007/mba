import { expect, it, vi } from 'vitest';

import {
  type Attempt,
  flash,
  probe,
  providers,
  readBill,
} from '../src/purchase';
const line = { name: 'Ring', quantity: 2, cost: 10000, amount: 20000 };
const bill = { lines: [line] };
const photo = { image: 'one', strips: ['top', 'bottom'], expected: 0 };
it('rejects unusable answers and retries Groq once without JSON mode', async () => {
  const invoke = vi.fn(async ({ provider, json }: Attempt) =>
    provider === 'openai'
      ? {}
      : provider === 'gemini'
        ? null
        : json
          ? 'unsupported'
          : bill,
  );
  const result = await readBill(photo, providers, invoke);
  expect(result.lines).toHaveLength(1);
  // The proofreading pass starts with Groq, the reader that just worked.
  expect(invoke.mock.calls.map(([a]) => a.provider)).toEqual([
    ...providers,
    'groq',
    'groq',
    'groq',
  ]);
});
it('keeps the first reading when a later pass runs out of time', async () => {
  let calls = 0;
  const invoke = vi.fn(async () => {
    calls += 1;
    if (calls > 1) throw new Error('AI_TIMEOUT');
    return bill;
  });
  const result = await readBill(photo, ['openai'], invoke);
  expect(result.lines).toEqual([line]);
});
it('reads missing lines in strips and proofreads without discarding rows', async () => {
  const invoke = vi.fn(async ({ image }: Attempt) =>
    image === 'bottom' ? { lines: [{ ...line, name: 'Drop' }] } : bill,
  );
  const result = await readBill({ ...photo, expected: 2 }, ['openai'], invoke);
  expect(invoke).toHaveBeenCalledTimes(4);
  expect(result.lines).toHaveLength(2);
});
it('does not dispatch to missing providers', async () => {
  const send = vi.fn();
  await expect(readBill(photo, [], send)).rejects.toThrow('AI_UNAVAILABLE');
  expect(send).not.toHaveBeenCalled();
});
it('reports failed providers and checks all configured providers', async () => {
  const invoke = vi.fn(async ({ provider }: Attempt) =>
    provider === 'openai' ? bill : null,
  );
  expect(await probe(providers, invoke, 'synthetic')).toEqual({
    openai: true,
    gemini: false,
    groq: false,
  });
  await expect(readBill(photo, ['groq'], invoke)).rejects.toThrow('AI_GROQ');
});
it('stops on quota failure', async () => {
  const invoke = vi.fn(async () => {
    throw new Error('quota');
  });
  await expect(readBill(photo, providers, invoke)).rejects.toThrow('quota');
  expect(invoke).toHaveBeenCalledOnce();
});
it('selects the latest plain Flash', () => {
  expect(
    flash([
      'models/gemini-2.5-flash',
      'gemini-3-flash-preview',
      'gemini-3.1-flash-lite',
      'gemini-2.10-flash',
    ]),
  ).toBe('gemini-2.10-flash');
  expect(flash([])).toBeUndefined();
});
it('fails diagnostics when the provider returned a plausible but wrong number', async () => {
  expect(
    await probe(
      ['openai'],
      async () => ({
        lines: [{ name: 'Ring', quantity: 2, cost: 10100, amount: 20000 }],
      }),
      'fixture',
    ),
  ).toEqual({ openai: false });
});
it('does not let proofreading fabricate a selling price or conversion', async () => {
  const response = vi
    .fn()
    .mockResolvedValueOnce(bill)
    .mockResolvedValueOnce({ lines: [{ ...line, rate: 125, pack: 12 }] });
  const result = await readBill(photo, ['openai'], response);
  expect(result.lines[0]?.rate).toBeUndefined();
  expect(result.lines[0]?.pack).toBeUndefined();
});
it('deduplicates overlapping serial rows across strips without losing distinct lines', async () => {
  const s1 = {
    lines: [
      { sr: '1', name: 'Ring', quantity: 2, cost: 10000, amount: 20000 },
      { sr: '2', name: 'Drop', quantity: 3, cost: 15000, amount: 45000 },
    ],
  };
  const s2 = {
    lines: [
      { sr: '2', name: 'Drop', quantity: 3, cost: 15000, amount: 45000 },
      { sr: '3', name: 'Stud', quantity: 4, cost: 12000, amount: 48000 },
    ],
  };
  const invoke = vi
    .fn()
    .mockResolvedValueOnce({ lineCount: 3, lines: [s1.lines[0]] })
    .mockResolvedValueOnce(s1)
    .mockResolvedValueOnce(s2)
    .mockResolvedValueOnce({ lines: [...s1.lines, s2.lines[1]] });
  const result = await readBill({ ...photo, expected: 3 }, ['openai'], invoke);
  expect(result.lines).toHaveLength(3);
  expect(result.lines.map((l) => l.sr)).toEqual(['1', '2', '3']);
});

it('keeps faint rows and sends conflicting handwriting back for human review', async () => {
  const first = { ...line, name: null, unit: 'piece' };
  const send = vi
    .fn()
    .mockResolvedValueOnce({ total: 20000, lineCount: 1, lines: [first] })
    .mockResolvedValueOnce({
      lines: [
        { ...first, unit: 'box', quantity: 7, cost: 18000, amount: 126000 },
      ],
    });
  const result = await readBill(photo, ['openai'], send);
  expect(result).toMatchObject({
    total: 20000,
    lineCount: 1,
    lines: [
      { name: '', quantity: null, cost: null, unit: null, amount: 20000 },
    ],
  });
  expect(send).toHaveBeenCalledTimes(2);
});

it('requires a decision if a handwritten pack or selling rate changes', async () => {
  const first = { ...line, unit: 'packet', pack: 12, rate: 2200 };
  for (const change of [{ pack: 17 }, { rate: 7200 }]) {
    const send = vi
      .fn()
      .mockResolvedValueOnce({ lines: [first] })
      .mockResolvedValueOnce({ lines: [{ ...first, ...change }] });
    const result = await readBill(photo, ['openai'], send);
    expect(result.lines[0]).toMatchObject({
      unit: null,
      pack: change.pack ? null : 12,
      rate: change.rate ? null : 2200,
    });
  }
});
it('recovers Hindi serial gaps even when the independent count was too low, preserving the original article', async () => {
  const rows = ['०१', '२', '३', '४'].map((sr) => ({
    ...line,
    sr,
    article: '०705',
    quantity: '२',
    cost: '१०,०००',
    amount: '२०,०००',
  }));
  const send = vi
    .fn()
    .mockResolvedValueOnce({
      lines: [rows[0], rows[1], rows[3]],
      lineCount: '३',
      total: '८०,०००',
      printedQuantities: { piece: '८' },
    })
    .mockResolvedValueOnce({ lines: rows.slice(0, 3) })
    .mockResolvedValueOnce({ lines: [{ ...rows[2], sr: '03' }, rows[3]] })
    .mockResolvedValueOnce({ lines: rows });
  const result = await readBill(photo, ['bedrock'], send);
  expect(result).toMatchObject({
    lineCount: 4,
    total: 80000,
    printedQuantities: { piece: 8 },
  });
  expect(result.lines.map((l) => l.sr)).toEqual(['०१', '२', '३', '४']);
  expect(result.lines[0]).toMatchObject({
    article: '०705',
    quantity: 2,
    cost: 10000,
    amount: 20000,
  });
  expect(send.mock.calls.map(([a]) => [a.provider, a.image])).toEqual(
    ['one', 'top', 'bottom', 'one'].map((x) => ['bedrock', x]),
  );
});
it('keeps a missing-row warning if crops fail, and ignores sparse product codes', async () => {
  for (const [serials, n] of [
    [['1', '2', '4'], 4],
    [['1', '2', '57'], 0],
    [['1', '2', '1'], 0],
    [['1', 'A2', '4'], 0],
  ] as const) {
    const send = vi
      .fn()
      .mockResolvedValueOnce({ lines: serials.map((sr) => ({ ...line, sr })) })
      .mockResolvedValue(null);
    const draft = await readBill(photo, ['bedrock'], send);
    expect(draft.lineCount ?? 0).toBe(n);
    expect(draft.lines).toHaveLength(3);
    expect(send).toHaveBeenCalledTimes(n ? 4 : 2);
  }
});
it('rejects ambiguous rupees or quantities, preserving zero and Indian grouped paise', async () => {
  for (const cost of ['₹१०', '२.५', '२३₹', '1,00', '-2', '1e9', '9999999999']) {
    await expect(
      readBill(photo, ['bedrock'], async () => ({
        lines: [{ ...line, cost }],
      })),
    ).rejects.toThrow('AI_BEDROCK');
  }
  expect(
    await readBill(photo, ['bedrock'], async () => ({
      lines: [line],
      tax: '०',
      total: '१,१२,०००',
    })),
  ).toMatchObject({ tax: 0, total: 112000 });
});

it('never uses ambiguous strip overlaps to clear a missing row', async () => {
  const first = { ...line, sr: '1' };
  const second = { ...line, sr: '2' };
  for (const [original, top, bottom] of [
    [[line], [line], [line]],
    [[line], [{ ...line, name: 'New' }], [{ ...line, name: 'Other' }]],
    [[first], [first, second], [{ ...second, name: 'Other' }]],
    [[first, first], [first, second], [{ ...line, sr: '3' }]],
  ] as const) {
    const send = vi
      .fn()
      .mockResolvedValueOnce({ lineCount: 3, lines: original })
      .mockResolvedValueOnce({ lines: top })
      .mockResolvedValueOnce({ lines: bottom })
      .mockResolvedValue(null);
    const draft = await readBill(photo, ['bedrock'], send);
    expect(draft.lines).toEqual(original);
    expect(draft.lineCount).toBe(3);
  }
});
it('never combines a different article with a printed price after proofing', async () => {
  const send = vi
    .fn()
    .mockResolvedValueOnce({
      lines: [{ ...line, article: '007', unit: 'piece' }],
    })
    .mockResolvedValueOnce({
      lines: [{ ...line, article: '017', unit: 'piece' }],
    });
  expect((await readBill(photo, ['bedrock'], send)).lines[0]).toMatchObject({
    article: '007',
    unit: null,
    cost: null,
    quantity: null,
  });
});

it('keeps a confirmed vendor but makes conflicting bill identities manual', async () => {
  const send = vi
    .fn()
    .mockResolvedValueOnce({
      ...bill,
      bill: '007',
      date: '2026-07-12',
      supplier: 'Knits',
    })
    .mockResolvedValueOnce({
      ...bill,
      bill: '07',
      date: '2026-12-07',
      supplier: 'knits',
    });
  expect(await readBill(photo, ['bedrock'], send)).toMatchObject({
    supplier: 'Knits',
    bill: null,
    date: null,
  });
});

it('accepts numeric paper serials without stripping article or Hindi serial zeros', async () => {
  const result = await readBill(photo, ['deepseek'], async () => ({
    lines: [
      { ...line, sr: 1, article: '0002' },
      { ...line, sr: '०२', article: '003' },
    ],
  }));
  expect(result.lines.map((row) => [row.sr, row.article])).toEqual([
    ['1', '0002'],
    ['०२', '003'],
  ]);
});

it('keeps design-only bills usable and retains descriptions dropped during proofreading', async () => {
  const code = {
    sr: '02',
    article: 1069,
    unit: 'piece',
    quantity: 30,
    cost: 945,
    amount: 28350,
  };
  const first = { ...line, sr: '01', article: '0010', colour: 'Red' };
  const invoke = vi
    .fn()
    .mockResolvedValueOnce({ lines: [first, code] })
    .mockResolvedValueOnce({
      lines: [
        { ...first, name: null, colour: null },
        { ...code, article: '1069', rate: 945 },
      ],
    });
  const result = await readBill(photo, ['gemini'], invoke);
  expect(result.lines[0]).toMatchObject({
    name: 'Ring',
    article: '0010',
    colour: 'Red',
  });
  expect(result.lines[1]).toMatchObject({ ...code, article: '1069', name: '' });
  expect(result.lines[1]?.rate).toBeUndefined();
  expect(invoke).toHaveBeenCalledTimes(2);
});
