import {
  normalize,
  numericDigits,
  readCount,
  readPacketSize,
} from '@mba/labels';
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
export type Row = Record<(typeof fields)[number], string> & {
  // The bill's printed cost and total while bill costing is applied.
  printed?: string;
  printedAmount?: string;
  /** The supplier's own number when the article column holds the shop's code. */
  supplierArticle?: string;
  /** A photo of this piece for the catalogue, kept on this device until the bill is saved. */
  photo?: string;
};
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
export type UnitTotals = Partial<
  Record<'piece' | 'packet' | 'box' | 'dozen', number>
>;
export function fresh() {
  return {
    printedQuantities: undefined as UnitTotals | undefined,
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
    printedQuantities: undefined,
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
  renewConsent?: boolean;
  /** The owner saved a cost-code word (owner only). */
  coded?: boolean;
  /** This person may add catalogue photos from purchase rows. */
  photos?: boolean;
  /** Own codes: item codes by item name (for people who may save bills). */
  itemCodes?: Record<string, string>;
  /** Owner only: channels where a bill's items can be listed from Purchase. */
  online?: { ready: boolean; retail: boolean; trade: boolean; auto: boolean };
  reader?: 'off' | 'consent' | 'configured';
  device: { profile: Profile; version: number; verified: boolean };
  racks: { code: string }[];
  margin: number | null;
  terms?: Record<string, { mult: number; less: number }>;
  suppliers: {
    name: string;
    defaults: Record<string, number>;
    code?: string;
  }[];
  stock: {
    sku: string;
    name: string;
    article?: string;
    supplier?: string;
    colour?: string;
    pack?: number;
    unit?: string;
    rack: string;
    pieces: number;
  }[];
  jobs: Batch[];
  draft?: {
    id: string;
    version: number;
    payload: Draft & { expected?: number };
  };
};
export const money = (value: string) =>
  value.trim()
    ? Number(parse(numericDigits(value), 'INR').amountMinor)
    : undefined;
export const rupees = (value?: number | null) =>
  value == null ? '' : (value / 100).toFixed(2);
function parseRow(l: Row) {
  // Only send purchase fields. Costing originals belong to the editable draft,
  // and a product photo is uploaded separately after the purchase succeeds.
  return {
    sr: l.sr,
    name: l.name,
    article: l.article,
    colour: l.colour,
    unit: l.unit,
    quantity: Number(readCount(l.quantity)),
    pack: l.pack ? Number(readPacketSize(l.pack)) : undefined,
    cost: money(l.cost),
    rate: money(l.rate),
    amount: money(l.amount),
    stickers: l.stickers ? Number(numericDigits(l.stickers)) : undefined,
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
      (!line.quantity ||
        (raw.quantity && raw.cost && raw.quantity * raw.cost !== raw.amount)) &&
      raw.cost &&
      raw.cost > 0 &&
      raw.amount % raw.cost === 0 &&
      raw.amount / raw.cost <= 99999
    )
      hints.quantity = String(raw.amount / raw.cost);
    if (
      (!line.cost || (raw.cost && raw.quantity * raw.cost !== raw.amount)) &&
      raw.quantity > 0 &&
      raw.amount % raw.quantity === 0
    )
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
    const { printedQuantities, ...fields } = data;
    const raw = {
      ...fields,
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
    const differences = Object.entries(printedQuantities ?? {}).flatMap(
      ([unit, printed]) => {
        const actual = checked.lines.reduce(
          (sum, l) => sum + (l.unit === unit ? l.quantity : 0),
          0,
        );
        return actual === printed ? [] : [{ unit, actual, printed }];
      },
    );
    return {
      input: input.data,
      ...checked,
      differences,
      mismatch: checked.mismatch || differences.length > 0,
    };
  } catch {
    return undefined;
  }
}
export const id = z.object({ id: z.uuid() });
export const confirmed = z.object({
  pieces: z.number(),
  stickers: z.number(),
  // Where each bill row landed in the catalogue, in row order.
  lines: z
    .array(
      z
        .object({
          variant: z.string(),
          version: z.number(),
          product: z.string().optional(),
        })
        .nullable(),
    )
    .optional(),
});
const val = z.number().nullish(),
  word = z.string().nullish();
export const readResult = z.object({
  supplier: word,
  date: word,
  bill: word,
  total: val,
  tax: val,
  freight: val,
  lineCount: val,
  printedQuantities: z
    .partialRecord(z.enum(['piece', 'packet', 'box', 'dozen']), val)
    .nullish(),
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
  const b = readResult.parse(value);
  return {
    photo,
    rack,
    printedQuantities: b.printedQuantities
      ? (Object.fromEntries(
          Object.entries(b.printedQuantities).filter(
            ([, value]) => value != null,
          ),
        ) as UnitTotals)
      : undefined,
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
export async function compress(
  file: File,
  edges = { left: 0, right: 0, top: 0, bottom: 0 },
) {
  if (
    file.size > 15000000 ||
    !['image/png', 'image/jpeg', 'image/webp'].includes(file.type)
  )
    throw new Error();
  const bitmap = await createImageBitmap(file);
  try {
    const canvas = document.createElement('canvas'),
      width = (bitmap.width * (100 - edges.left - edges.right)) / 100,
      height = (bitmap.height * (100 - edges.top - edges.bottom)) / 100,
      scale = Math.min(1, 1600 / Math.max(width, height));
    if (width < 1 || height < 1) throw new Error();
    canvas.width = Math.round(width * scale);
    canvas.height = Math.round(height * scale);
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error();
    ctx.fillStyle = 'white';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(
      bitmap,
      (bitmap.width * edges.left) / 100,
      (bitmap.height * edges.top) / 100,
      width,
      height,
      0,
      0,
      canvas.width,
      canvas.height,
    );
    for (const quality of [0.9, 0.78, 0.62, 0.46]) {
      const src = canvas.toDataURL('image/jpeg', quality);
      if (src.length < 950000) return src;
    }
    throw new Error();
  } finally {
    bitmap.close();
  }
}

// Suggest only within a supplier's confirmed stock. Never join on a fuzzy name
// alone or transfer purchase prices from another invoice.
export function supplierItems(
  stock: State['stock'],
  supplier: string,
  line: Row,
) {
  const key = normalize(supplier),
    article = normalize(line.article),
    name = normalize(line.name),
    colour = normalize(line.colour);
  if (!key || (!article && !name)) return [];
  const seen = new Set<string>();
  return stock
    .filter((item) => {
      if (normalize(item.supplier ?? '') !== key || seen.has(item.sku))
        return false;
      if (
        article
          ? normalize(item.article ?? '') !== article
          : normalize(item.name) !== name
      )
        return false;
      if (colour && normalize(item.colour ?? '') !== colour) return false;
      seen.add(item.sku);
      return true;
    })
    .slice(0, 4);
}
export function repeatedSerials(lines: { sr?: string | null }[]) {
  const seen = new Set<string>(),
    repeated = new Set<string>();
  for (const l of lines) {
    const sr = numericDigits(l.sr)
      .trim()
      .toLowerCase()
      .replace(/^0+(?=\d+$)/, '');
    if (!sr) continue;
    if (seen.has(sr)) repeated.add(sr);
    seen.add(sr);
  }
  return [...repeated];
}
