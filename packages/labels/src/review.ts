import { allocation, perPiece, price } from '@mba/pricing';
import { z } from 'zod';
export const text = z
  .string()
  .trim()
  .max(80)
  .regex(/^[^\p{Cc}]*$/u);
export const name = text.min(1);
const qty = z.int().min(1).max(99999);
const paise = z.int().min(0).max(999999999);
export const row = z.strictObject({
  sr: text,
  name,
  article: text,
  // The supplier's own number when the shop prints its own code in article;
  // a repeat purchase of that number finds the same item (Yogendra, 1 Jan).
  supplierArticle: text.optional(),
  colour: text,
  unit: z.enum(['piece', 'packet', 'dozen', 'box']),
  quantity: qty,
  pack: qty.optional(),
  cost: paise.positive(),
  rate: paise.positive().optional(),
  amount: paise.optional(),
  stickers: z.int().min(0).max(5000).optional(),
});
export type Line = z.infer<typeof row>;
export const purchase = z.strictObject({
  supplier: name,
  bill: name,
  date: z.iso.date(),
  rack: name,
  lines: z.array(row).min(1).max(250),
  tax: paise,
  freight: paise,
  total: paise.optional(),
  photo: z.uuid().optional(),
});
export type PurchaseInput = z.infer<typeof purchase>;
export const normalize = (s: string) =>
  s.normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase();
export function review(line: Line, margin: number | null) {
  const pack =
    line.unit === 'dozen' ? 12 : (line.pack ?? (line.unit === 'piece' ? 1 : 0));
  if (
    !Number.isSafeInteger(pack) ||
    pack < 1 ||
    pack > 99999 ||
    (line.unit === 'dozen' && line.pack !== undefined && line.pack !== 12)
  )
    throw new RangeError('INVALID_CONVERSION');
  const divisor = line.unit === 'piece' ? 1 : pack;
  const pieces = line.quantity * divisor,
    goods = line.quantity * line.cost;
  if (pieces > 10000000 || goods > 999999999)
    throw new RangeError('INVALID_TOTAL');
  const rate = price(line.cost, divisor, margin, line.rate);
  return {
    ...line,
    pack,
    rate,
    pieces,
    goods,
    unitCost: perPiece(line.cost, divisor),
    allocation: allocation(goods, pieces),
    stickers: line.stickers ?? Math.ceil(pieces / pack),
    calculated: line.rate === undefined,
    mismatch: line.amount !== undefined && goods !== line.amount,
  };
}
export function billCheck(input: PurchaseInput, margin: number | null) {
  const lines = input.lines.map((x) => review(x, margin));
  const goods = lines.reduce((n, x) => n + x.goods, 0),
    payable = goods + input.tax + input.freight;
  const stickers = lines.reduce((n, x) => n + x.stickers, 0);
  if (payable > 999999999) throw new RangeError('INVALID_TOTAL');
  return {
    lines,
    goods,
    payable,
    stickers,
    mismatch:
      lines.some((x) => x.mismatch) ||
      (input.total !== undefined && input.total !== payable),
  };
}
export function bulkPacks(rows: Line[], input: string) {
  const packs = input.trim().split(/[\s,]+/);
  if (
    packs.length !== rows.length ||
    packs.some((p) => !/^\d{1,5}$/.test(p) || Number(p) < 1)
  )
    throw new RangeError('INVALID_CONVERSION');
  return rows.map((x, i) => {
    const pack = Number(packs[i]);
    if (x.unit === 'dozen' && pack !== 12)
      throw new RangeError('INVALID_CONVERSION');
    return { ...x, pack };
  });
}
export function applyDefaults(rows: Line[], defaults: Record<string, number>) {
  return rows.map((x) => ({
    ...x,
    pack:
      x.pack ??
      (x.unit === 'dozen'
        ? 12
        : Object.hasOwn(defaults, normalize(x.name))
          ? defaults[normalize(x.name)]
          : undefined),
  }));
}

/**
 * Staff counting (Yogendra): one priced bill line as one line per colour,
 * counted at the counter. Counts must add up to the billed quantity, so the
 * bill total never changes; cost and price stay the owner's.
 */
export function splitByColour(
  line: Line,
  colours: { colour: string; quantity: number }[],
): Line[] | undefined {
  const sum = colours.reduce((n, c) => n + c.quantity, 0);
  const keys = colours.map((c) => normalize(c.colour));
  if (
    !colours.length ||
    sum !== line.quantity ||
    keys.some((k) => !k) ||
    new Set(keys).size !== keys.length
  )
    return undefined;
  return colours.map((c) => ({
    ...line,
    colour: c.colour.trim(),
    quantity: c.quantity,
    ...(line.amount !== undefined ? { amount: line.cost * c.quantity } : {}),
    ...(line.stickers === 0 ? { stickers: 0 } : { stickers: undefined }),
  }));
}
