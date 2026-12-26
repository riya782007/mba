import { readCount, readPacketSize } from '@mba/labels';
import {
  billCheck,
  type Job,
  type permissions,
  type Profile,
  purchase,
  review as priceRow,
  type Settings,
} from '@mba/labels';
import { parse } from '@mba/money';
import { z } from 'zod';
export const fields = [
  'sr',
  'name',
  'article',
  'colour',
  'unit',
  'quantity',
  'pack',
  'cost',
  'amount',
  'rate',
  'stickers',
] as const;
export type Row = Record<(typeof fields)[number], string>;
export const empty: Row = {
  sr: '',
  name: '',
  article: '',
  colour: '',
  unit: '',
  quantity: '',
  pack: '',
  cost: '',
  amount: '',
  rate: '',
  stickers: '',
};
export function fresh() {
  return {
    supplier: '',
    bill: '',
    date: '',
    rack: '',
    tax: '',
    freight: '',
    total: '',
    photo: undefined as string | undefined,
    lines: [empty],
  };
}
export function sampleDemoBill(rack = ''): ReturnType<typeof fresh> {
  const date = new Date().toLocaleDateString('sv-SE', {
    timeZone: 'Asia/Kolkata',
  });
  return {
    supplier: 'Sample Kundan Palace',
    bill: 'DEMO-' + String(Date.now()).slice(-4),
    date,
    rack,
    tax: '0',
    freight: '0',
    total: '3400',
    photo: undefined,
    lines: [
      {
        sr: '1',
        name: 'Kundan Bridal Choker',
        article: 'KND-101',
        colour: 'Gold',
        unit: 'piece',
        quantity: '10',
        pack: '1',
        cost: '120',
        amount: '1200',
        rate: '299',
        stickers: '10',
      },
      {
        sr: '2',
        name: 'Pearl Chandbali Drop',
        article: 'ER-204',
        colour: 'Pearl',
        unit: 'packet',
        quantity: '10',
        pack: '1',
        cost: '80',
        amount: '800',
        rate: '199',
        stickers: '10',
      },
      {
        sr: '3',
        name: 'Meenakari Bangle Pair',
        article: 'BG-309',
        colour: 'Ruby',
        unit: 'box',
        quantity: '5',
        pack: '2',
        cost: '140',
        amount: '700',
        rate: '189',
        stickers: '10',
      },
      {
        sr: '4',
        name: 'Antique Brass Jhumka',
        article: 'JH-412',
        colour: 'Antique',
        unit: 'piece',
        quantity: '10',
        pack: '1',
        cost: '70',
        amount: '700',
        rate: '179',
        stickers: '10',
      },
    ],
  };
}
export type Draft = ReturnType<typeof fresh>;
export type Batch = {
  id: string;
  state: 'ready' | 'sending' | 'done' | 'stopped';
  version: number;
  total: number;
  confirmed: number;
  sent: number;
  snapshot: Job[];
};
export type State = {
  version: number;
  can: ReturnType<typeof permissions>;
  shop: string;
  config?: Settings;
  providers?: string[];
  device: { profile: Profile; version: number; verified: boolean };
  racks: { code: string }[];
  margin: number | null;
  suppliers: { name: string; defaults: Record<string, number> }[];
  stock: { sku: string; name: string; rack: string; pieces: number }[];
  jobs: Batch[];
  draft?: {
    id: string;
    version: number;
    payload: Draft & { expected?: number };
  };
};
export const money = (value: string) =>
  value.trim() ? Number(parse(value, 'INR').amountMinor) : undefined;
export const rupees = (value?: number | null) =>
  value == null ? '' : (value / 100).toFixed(2);
function parseRow(l: Row) {
  return {
    ...l,
    quantity: Number(readCount(l.quantity)),
    pack: l.pack ? Number(readPacketSize(l.pack)) : undefined,
    cost: money(l.cost),
    rate: money(l.rate),
    amount: money(l.amount),
    stickers: l.stickers ? Number(l.stickers) : undefined,
  };
}

// Check each row independently. One unreadable digit should not hide the
// checked pieces, prices and sticker counts of every other line on the bill.
export function checkRow(line: Row, margin: number | null) {
  const bad = new Set<keyof Row>();
  const hints: Partial<Record<keyof Row, string>> = {};
  const typed = { ...line };
  for (const field of ['cost', 'amount', 'rate'] as const) {
    try {
      money(line[field]);
    } catch {
      bad.add(field);
      typed[field] = '';
    }
  }
  const raw = parseRow(typed);
  const checked = purchase.shape.lines.element.safeParse(raw);
  if (!checked.success)
    for (const issue of checked.error.issues)
      bad.add(issue.path[0] as keyof Row);
  if (!line.rate && margin === null) bad.add('rate');
  if (
    ((line.unit === 'box' || line.unit === 'packet') && !line.pack) ||
    (line.unit === 'dozen' && line.pack && raw.pack !== 12)
  )
    bad.add('pack');
  if (raw.amount && raw.amount > 0) {
    if (
      !line.quantity &&
      raw.cost &&
      raw.cost > 0 &&
      raw.amount % raw.cost === 0 &&
      raw.amount / raw.cost <= 99999
    )
      hints.quantity = String(raw.amount / raw.cost);
    if (!line.cost && raw.quantity > 0 && raw.amount % raw.quantity === 0)
      hints.cost = rupees(raw.amount / raw.quantity);
  }
  let result: ReturnType<typeof priceRow> | undefined;
  if (checked.success) {
    try {
      result = priceRow(checked.data, margin);
    } catch {
      // An incomplete pack or price must not hide the other rows.
      if (!bad.size) bad.add('cost');
    }
  }
  if (
    result?.mismatch ||
    (raw.amount !== undefined &&
      raw.cost &&
      raw.quantity &&
      raw.quantity * raw.cost !== raw.amount)
  ) {
    bad.add('amount');
    bad.add('quantity');
    bad.add('cost');
  }
  if (!result && !bad.size) bad.add('cost');
  return { bad, hints, result };
}
export function nameMatches(values: string[], query: string) {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  return [...new Set(values)]
    .filter((name) => {
      const s = name.toLowerCase();
      return (
        s.includes(q) ||
        (s.match(/[\p{L}\p{N}][\p{M}\p{L}\p{N}]*/gu) ?? [])
          .map((w) => w[0])
          .join('')
          .startsWith(q)
      );
    })
    .slice(0, 6);
}

export function summary(data: Draft, margin: number | null) {
  try {
    const raw = {
      ...data,
      tax: money(data.tax) ?? 0,
      freight: money(data.freight) ?? 0,
      total: money(data.total),
      lines: data.lines.map(parseRow),
    };
    const input = purchase.safeParse(raw);
    const checked = billCheck(
      {
        ...raw,
        lines: purchase.shape.lines.parse(raw.lines),
        tax: purchase.shape.tax.parse(raw.tax),
        freight: purchase.shape.freight.parse(raw.freight),
      },
      margin,
    );
    return { input: input.data, ...checked };
  } catch {
    return undefined;
  }
}
export const id = z.object({ id: z.uuid() });
export const confirmed = z.object({ pieces: z.number(), stickers: z.number() });
const val = z.number().nullish(),
  word = z.string().nullish();
const result = z.object({
  supplier: word,
  date: word,
  bill: word,
  total: val,
  tax: val,
  freight: val,
  lineCount: val,
  lines: z.array(
    z.object({
      sr: word,
      name: word,
      article: word,
      colour: word,
      unit: word,
      quantity: val,
      pack: val,
      cost: val,
      amount: val,
      rate: val,
    }),
  ),
});
export function fromRead(
  value: unknown,
  photo: string | undefined,
  rack: string,
) {
  const b = result.parse(value);
  return {
    photo,
    rack,
    supplier: b.supplier ?? '',
    date: b.date ?? '',
    bill: b.bill ?? '',
    tax: rupees(b.tax),
    freight: rupees(b.freight),
    total: rupees(b.total),
    lines: b.lines.map((l) => ({
      ...empty,
      sr: l.sr ?? '',
      name: l.name ?? '',
      article: l.article ?? '',
      colour: l.colour ?? '',
      unit: l.unit ?? '',
      quantity: String(l.quantity ?? ''),
      pack: String(l.pack ?? ''),
      cost: rupees(l.cost),
      rate: rupees(l.rate),
      amount: rupees(l.amount),
    })),
  };
}
export async function compress(file: File) {
  if (
    file.size > 15000000 ||
    !['image/png', 'image/jpeg', 'image/webp'].includes(file.type)
  )
    throw new Error();
  const bitmap = await createImageBitmap(file);
  try {
    const canvas = document.createElement('canvas'),
      scale = Math.min(1, 2200 / Math.max(bitmap.width, bitmap.height));
    canvas.width = bitmap.width * scale;
    canvas.height = bitmap.height * scale;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error();
    ctx.fillStyle = 'white';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    for (const quality of [0.9, 0.78, 0.62, 0.46]) {
      const src = canvas.toDataURL('image/jpeg', quality);
      if (src.length < 950000) return src;
    }
    throw new Error();
  } finally {
    bitmap.close();
  }
}
