import { z } from 'zod';
const fraction = z.number().min(0).max(1000).multipleOf(0.01);
const money = z.int().nonnegative().max(999999999);
const positive = money.positive();
const id = z.uuid(),
  version = z.int().nonnegative();
const text = z
  .string()
  .trim()
  .max(100)
  .regex(/^[^\p{Cc}]*$/u);
const name = text.min(1);
const pieces = z.int().positive().max(99999);
const position = { variant: id, rack: id };
const overrides = z.strictObject({
  wholesale: positive.optional(),
  retail: positive.optional(),
  mrp: positive.optional(),
});
export const catalogueSettings = z.strictObject({
  formula: z.strictObject({
    wholesaleMarkupPct: fraction,
    retailMultiplier: fraction.positive(),
    mrpMultiplier: fraction.positive(),
    roundToPaise: positive,
    useBuildup: z.boolean(),
    shippingPct: fraction,
    packingFlat: money,
    promotionFlat: money,
    resellerPct: fraction,
    customerDiscountPct: fraction,
    mrpPct: fraction,
    retailEnding: z.boolean(),
    mrpEnding: z.boolean(),
  }),
  lowQty: z.int().nonnegative().max(99999),
  deadDays: z.int().min(1).max(3650),
  grants: z.partialRecord(
    z.enum(['admin', 'manager', 'member', 'viewer', 'accountant']),
    z.array(name).max(20),
  ),
});
const details = z.strictObject({
  category: text,
  subcategory: text,
  style: text,
  tags: text,
});
const token = z.string().regex(/^[0-9a-f]{64}$/);
const aliases = z.array(name).max(12);
const action = <A extends string>(a: A) => ({ action: z.literal(a) });
const reason = name;
const targets = z.array(z.strictObject({ id, version })).min(1).max(100);
export const catalogueCommand = z.discriminatedUnion('action', [
  z.strictObject({
    ...action('view'),
    query: text.default(''),
    variant: id.optional(),
    after: id.optional(),
    status: z
      .enum(['healthy', 'low', 'dead', 'inactive', 'visible', 'hidden'])
      .optional(),
  }),
  z.strictObject({
    ...action('ledger'),
    variant: id.optional(),
    product: id.optional(),
    rack: id.optional(),
    kind: text.optional(),
    before: z.int().optional(),
    from: z.iso.date().optional(),
    to: z.iso.date().optional(),
    export: z.boolean().optional(),
  }),
  z.strictObject({ ...action('preview'), config: catalogueSettings }),
  z.strictObject({
    ...action('settings'),
    version,
    token,
    config: catalogueSettings,
  }),
  z.strictObject({ ...action('rack'), code: name }),
  z.strictObject({
    ...action('create'),
    product: id.optional(),
    supplier: name,
    article: name,
    name,
    colour: text,
    size: text,
    polish: text,
    details,
    pack: pieces,
    rate: positive.optional(),
    base: positive.optional(),
    sku: z.string().regex(/^[a-zA-Z0-9]{4,24}$/),
    aliases,
  }),
  z.strictObject({
    ...action('edit'),
    targets,
    details,
    name: name.optional(),
    aliases: aliases.optional(),
  }),
  z.strictObject({
    ...action('visibility'),
    targets,
    visible: z.boolean(),
    hideOos: z.boolean(),
  }),
  z.strictObject({
    ...action('price'),
    variant: id,
    version,
    base: positive.optional(),
    overrides,
    design: overrides.optional(),
    approveBelowCost: z.boolean().optional(),
  }),
  z.strictObject({
    ...action('adjust'),
    ...position,
    reason,
    version,
    pieces: z.int().nonnegative().max(9999999),
    mode: z.enum(['add', 'remove', 'opening', 'count', 'correction']),
    negative: z.boolean().optional(),
  }),
  z.strictObject({
    ...action('move'),
    ...position,
    reason,
    pieces,
    toVariant: id,
    toRack: id,
  }),
  z.strictObject({
    ...action('import'),
    reason,
    mode: z.enum(['opening', 'count']),
    format: z.enum(['csv', 'xlsx']),
    data: z.string().min(1).max(750000),
    token: token.optional(),
  }),
  z.strictObject({
    ...action('purchase'),
    supplier: name,
    bill: name,
    date: z.iso.date(),
    packing: money,
    shipping: money,
    tax: money,
    adjustment: z.int().min(-999999999).max(999999999),
    payments: z
      .array(z.strictObject({ account: name, amount: positive }))
      .max(20),
    lines: z
      .array(
        z.strictObject({
          ...position,
          quantity: pieces,
          pack: pieces,
          cost: positive,
        }),
      )
      .min(1)
      .max(250),
  }),
  z.strictObject({ ...action('purchases'), before: id.optional() }),
  z.strictObject({
    ...action('supplierReturn'),
    line: id,
    rack: id,
    pieces,
    tax: money,
    charges: money,
    reason,
  }),
  z.strictObject({
    ...action('openReturn'),
    supplier: name,
    ...position,
    pieces,
    credit: positive,
    reason,
  }),
  z.strictObject({ ...action('cancel'), id, reason }),
  z.strictObject({
    ...action('print'),
    variant: id,
    pack: pieces,
    copies: pieces.max(5000),
    counter: name,
  }),
  z.strictObject({
    ...action('photo'),
    variant: id,
    version,
    data: z.base64().min(1).max(750000),
  }),
  z.strictObject({ ...action('image'), variant: id }),
]);
export type CatalogueCommand = z.infer<typeof catalogueCommand>;
export type CatalogueSettings = z.infer<typeof catalogueSettings>;
