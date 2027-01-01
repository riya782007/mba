import { z } from 'zod';

import { DEFAULT_CFG, type LabelCfg, PRESETS } from './layout';
import { name, purchase, text } from './review';
export const roles = [
  'admin',
  'manager',
  'accountant',
  'member',
  'viewer',
] as const;
export const actions = [
  'purchases.ai_read',
  'purchases.ai_save',
  'labels.print',
  'labels.design',
  'cost.view',
] as const;
export type Permission = (typeof actions)[number];
export const settings = z.strictObject({
  margin: z.int().min(0).max(1000).nullable(),
  consent: z.boolean(),
  // Prior bill consent covered AWS only. Expanded processing must be explicit.
  externalProcessing: z.boolean().optional(),
  paidLimit: z.int().min(0).max(100000),
  grants: z.partialRecord(z.enum(roles), z.array(z.enum(actions)).max(5)),
  // Each supplier's way of writing rates, set by the owner (Rungnna's vendor
  // terms): cost = printed rate × mult, less %. Keyed by normalized name.
  terms: z
    .record(
      z.string().min(1).max(120),
      z.strictObject({
        mult: z.number().positive().max(1000),
        less: z.number().min(0).max(90),
      }),
    )
    .refine((t) => Object.keys(t).length <= 500)
    .optional(),
  // The owner's labels write the cost in rupees (₹125 → 3 letters) or, by
  // default, in paise (₹125 → 5 letters), learned in "Copy my label".
  codeIn: z.enum(['paise', 'rupees']).optional(),
  // The shop's own article codes: supplier code + item code + number, e.g.
  // BS + KN + 001 (Yogendra). Item codes by item name, set once by the owner.
  itemCodes: z
    .record(z.string().min(1).max(80), z.string().regex(/^[A-Z0-9]{1,4}$/))
    .refine((t) => Object.keys(t).length <= 500)
    .optional(),
  // What "Copy my label" learned, so reopening shows it instead of asking again.
  copied: z
    .strictObject({
      at: z.iso.datetime(),
      labels: z.int().min(1).max(20),
      lines: z
        .array(
          z.strictObject({
            role: z.string().min(1).max(20),
            text: z.string().max(60),
            fixed: z.boolean(),
            keep: z.boolean(),
          }),
        )
        .max(20),
    })
    .optional(),
});
export type Settings = z.infer<typeof settings>;
export const standard: Settings = {
  margin: null,
  consent: false,
  paidLimit: 0,
  grants: {},
};
export const PROFILE_PRESET_KEYS = [
  'rjrow',
  'rjpage',
  'rj3',
  'rj',
  '50x25',
  '2up50',
  '38x25',
  '2up38',
  '40x30',
  '75x38',
  'tag',
  'rat-tail-81x12',
  'rat-tail-90x12',
  'dumbbell-50x12',
  'dumbbell-55x12',
  'a4-65',
  'a4-48',
  'a4-40',
  'a4-24',
  'die-65',
  'die-48',
  'die-40',
  'die-24',
  'die-64',
  'custom',
] as const;

export const PROFILE_SHOW_FIELD_KEYS = [
  'shop',
  'item',
  'style',
  'color',
  'rate',
  'tk',
  'code',
  'qty',
  'cost_code',
  'line',
  'ref',
  'collection',
  'material',
  'mrp',
  'gross_wt',
  'net_wt',
  'purity',
  'huid',
  'size',
  'polish',
] as const;

export const profile = z.strictObject({
  preset: z.enum(PROFILE_PRESET_KEYS),
  printer: text,
  offX: z.number().min(-10).max(15),
  offY: z.number().min(-10).max(15),
  batch: z.int().min(0).max(5000),
  density: z.int().min(0).max(15),
  speed: z.int().min(1).max(6),
  showShop: z.boolean(),
  dpi: z.union([z.literal(203), z.literal(300)]).optional(),
  protocol: z.enum(['tspl', 'zpl', 'prn']).optional(),
  transport: z.enum(['browser', 'qz', 'serial']).optional(),
  baudRate: z.int().min(1200).max(115200).optional(),
  mediaSensor: z.enum(['gap', 'bline', 'continuous']).optional(),
  symbology: z.enum(['qr', 'code128', 'ean13']).optional(),
  payloadMode: z.enum(['shop', 'rungnna', 'sku', 'rj2']).optional(),
  layoutMode: z.enum(['shop', 'stack']).optional(),
  disguise: z.enum(['cipher', 'wrap', 'none']).optional(),
  disguisePrefix: z.string().max(12).optional(),
  disguiseSuffix: z.string().max(12).optional(),
  fakeLetters: z.string().max(26).optional(),
  cur: z.string().max(4).optional(),
  startCell: z.int().min(0).max(200).optional(),
  shape: z.enum(['rect', 'rat-tail', 'dumbbell']).optional(),
  rollLimitMm: z.number().min(10).max(300).optional(),
  customW: z.number().min(10).max(200).optional(),
  customH: z.number().min(8).max(300).optional(),
  customCols: z.int().min(1).max(20).optional(),
  customRows: z.int().min(1).max(100).optional(),
  customGapX: z.number().min(0).max(30).optional(),
  customGapY: z.number().min(0).max(30).optional(),
  printableW: z.number().min(10).max(150).optional(),
  neckW: z.number().min(2).max(30).optional(),
  foldFlip: z.boolean().optional(),
  prnTemplate: z.string().max(8000).optional(),
  showFields: z.array(z.enum(PROFILE_SHOW_FIELD_KEYS)).max(20).optional(),
});
export type Profile = z.infer<typeof profile>;
export const defaultProfile: Profile = {
  preset: 'rjrow',
  printer: '',
  offX: 2.5,
  offY: 0,
  batch: 60,
  density: 10,
  speed: 2,
  showShop: false,
};
export function layout(shop: string, p: Profile): LabelCfg {
  const preset = PRESETS.find((x) => x.key === p.preset)?.cfg;
  const baseMode = preset?.mode ?? DEFAULT_CFG.mode;
  const transport = p.transport ?? (p.printer ? 'qz' : 'browser');
  const output: LabelCfg['output'] =
    transport === 'qz' ? 'qz' : transport === 'serial' ? 'tspl' : 'browser';

  const defaultShow: LabelCfg['show'] = {
    ...DEFAULT_CFG.show,
    rate: true,
    qty: true,
    line: true,
    cost_code: true,
    shop: p.showShop,
    style: true,
  };
  let show = defaultShow;
  if (p.showFields) {
    const enabled = new Set(p.showFields);
    show = {
      shop: p.showShop || enabled.has('shop'),
      item: enabled.has('item'),
      style: enabled.has('style'),
      color: enabled.has('color'),
      rate: enabled.has('rate'),
      tk: enabled.has('tk'),
      code: enabled.has('code'),
      qty: enabled.has('qty'),
      cost_code: enabled.has('cost_code'),
      line: enabled.has('line'),
      ref: enabled.has('ref'),
      collection: enabled.has('collection'),
      material: enabled.has('material'),
      mrp: enabled.has('mrp'),
      gross_wt: enabled.has('gross_wt'),
      net_wt: enabled.has('net_wt'),
      purity: enabled.has('purity'),
      huid: enabled.has('huid'),
      size: enabled.has('size'),
      polish: enabled.has('polish'),
    };
  }

  const gapY =
    p.customGapY ??
    (baseMode === 'sheet'
      ? (preset?.gapY ?? 0)
      : transport !== 'browser'
        ? preset?.gapY && preset.gapY > 0
          ? preset.gapY
          : 2.6
        : (preset?.gapY ?? 0));

  const w = p.customW ?? preset?.w ?? DEFAULT_CFG.w;
  const h = p.customH ?? preset?.h ?? DEFAULT_CFG.h;
  const cols = p.customCols ?? preset?.cols ?? DEFAULT_CFG.cols;
  const rows = p.customRows ?? preset?.rows ?? DEFAULT_CFG.rows;
  const gapX = p.customGapX ?? preset?.gapX ?? DEFAULT_CFG.gapX;

  return {
    ...DEFAULT_CFG,
    ...preset,
    preset: p.preset,
    ...(baseMode === 'roll' && p.rollLimitMm !== undefined
      ? { rollLimitMm: p.rollLimitMm }
      : {}),
    offX: p.offX,
    offY: p.offY,
    batch: p.batch,
    density: p.density,
    speed: p.speed,
    w,
    h,
    cols,
    rows,
    gapX,
    gapY,
    shop,
    show,
    dpi: p.dpi ?? 203,
    protocol: p.protocol ?? 'tspl',
    transport,
    baudRate: p.baudRate ?? 9600,
    mediaSensor: p.mediaSensor ?? 'gap',
    symbology: p.symbology ?? 'qr',
    payloadMode: p.payloadMode ?? 'shop',
    format: p.payloadMode === 'rungnna' ? 'rungnna' : 'shop',
    layout: p.layoutMode ?? preset?.layout ?? DEFAULT_CFG.layout,
    disguise: p.disguise,
    disguisePrefix: p.disguisePrefix ?? '',
    disguiseSuffix: p.disguiseSuffix ?? '',
    fakeLetters: p.fakeLetters ?? DEFAULT_CFG.fakeLetters,
    compactCostCode: p.disguise === 'cipher',
    startCell: p.startCell ?? 0,
    shape: p.shape ?? preset?.shape ?? 'rect',
    printableW: p.printableW ?? preset?.printableW,
    neckW: p.neckW ?? preset?.neckW,
    foldFlip: p.foldFlip ?? preset?.foldFlip,
    prnTemplate: p.prnTemplate ?? DEFAULT_CFG.prnTemplate,
    cur: p.cur ?? '₹',
    output,
    qzPrinter: p.printer,
  };
}
const action = <A extends string>(a: A) => ({ action: z.literal(a) });
const counter = name,
  version = z.int().nonnegative(),
  id = z.uuid();
const job = { id, version };
export const draftPayload = z.strictObject({
  printedQuantities: z
    .partialRecord(
      z.enum(['piece', 'packet', 'box', 'dozen']),
      z.int().nonnegative().max(999999999),
    )
    .optional(),
  expected: z.int().min(0).max(250).optional(),
  supplier: text,
  bill: text,
  date: text,
  rack: text,
  tax: text,
  freight: text,
  total: text,
  photo: id.optional(),
  lines: z
    .array(
      z.strictObject({
        sr: text,
        name: text,
        article: text,
        supplierArticle: text.optional(),
        colour: text,
        unit: text,
        quantity: text,
        pack: text,
        cost: text,
        amount: text,
        rate: text,
        stickers: text,
        // The bill's own figures while bill costing is applied, for Undo.
        printed: text.optional(),
        printedAmount: text.optional(),
      }),
    )
    .min(1)
    .max(250),
});
export const labelCommand = z.discriminatedUnion('action', [
  z.strictObject({ ...action('view'), counter, before: id.optional() }),
  z.strictObject({
    ...action('supplierArticle'),
    supplier: name,
    article: name,
    colour: text,
  }),
  z.strictObject({
    ...action('settings'),
    version,
    config: settings,
    key: z
      .string()
      .regex(/^[A-Z]{10}$/)
      .optional(),
  }),
  z.strictObject({ ...action('printer'), counter, version, profile }),
  // "Copy my label": a photo of the shop's own label, with any codes the
  // device already decoded from it. The AI reads the printed text and layout.
  // AI product page: a draft title, description and search words for one
  // catalogue item, from its photo and details. Nothing is saved here.
  // Own codes: codes already given to the supplier's numbers, and the next
  // free number for each code prefix.
  z.strictObject({
    ...action('codes'),
    supplier: name,
    articles: z.array(name).max(250),
    prefixes: z.array(z.string().regex(/^[A-Z0-9]{1,12}$/)).max(250),
  }),
  // A suggested count per colour from a photo of the goods (never saved).
  z.strictObject({
    ...action('colours'),
    data: z.base64().max(950000),
    expected: z.int().min(1).max(99999).optional(),
  }),
  z.strictObject({
    ...action('write'),
    variant: id,
    lang: z.enum(['en', 'hi']).default('en'),
  }),
  z.strictObject({
    ...action('look'),
    data: z.base64().max(950000),
    codes: z.array(z.string().max(512)).max(6).default([]),
  }),
  z.strictObject({ ...action('rack'), code: name.regex(/^[^~|]+$/) }),
  // A supplier's short code, typed on a purchase bill in place of the name.
  z.strictObject({
    ...action('supplierCode'),
    supplier: name,
    code: z
      .string()
      .trim()
      .toUpperCase()
      .regex(/^[A-Z0-9-]{0,12}$/),
  }),
  z.strictObject({
    ...action('save'),
    version,
    counter,
    input: purchase,
    draft: id.optional(),
    draftVersion: version.optional(),
  }),
  // Staff counting (Yogendra): the owner sends a priced bill to the counter;
  // staff see items and quantities only, split colours and save & print.
  z.strictObject({
    ...action('handoff'),
    counter,
    input: purchase,
    // The owner's worksheet as typed, so Take back reopens it unchanged.
    sheet: draftPayload.optional(),
    // The owner's open draft of this bill: it becomes the handoff.
    draft: id.optional(),
  }),
  z.strictObject({ ...action('counting'), counter }),
  z.strictObject({
    ...action('counted'),
    id,
    version,
    counter,
    splits: z
      .array(
        z.strictObject({
          line: z.int().min(0).max(249),
          colours: z
            .array(
              z.strictObject({
                colour: name.max(40),
                quantity: z.int().min(1).max(99999),
              }),
            )
            .min(1)
            .max(20),
        }),
      )
      .max(250),
  }),
  z.strictObject({ ...action('takeBack'), id }),
  z.strictObject({
    ...action('draft'),
    id: id.optional(),
    version,
    payload: draftPayload,
  }),
  z.strictObject({
    ...action('claim'),
    ...job,
    printerVersion: version.optional(),
  }),
  z.strictObject({ ...action('confirm'), ...job }),
  z.strictObject({ ...action('stop'), ...job }),
  z.strictObject({
    ...action('reprint'),
    id,
    counter,
    recovered: z.int().min(0).max(5000).optional(),
    rowStart: z.int().min(0).max(4999).optional(),
  }),
  z.strictObject({
    ...action('quick'),
    counter,
    kind: z.enum(['quick', 'bag', 'carton', 'rack', 'legacy']),
    item: name,
    detail: text,
    source: z.string().max(512),
    copies: z.int().min(1).max(5000),
    rate: z.int().min(0).max(999999999),
    pack: z.int().min(1).max(99999),
  }),
  z.strictObject({ ...action('upload'), data: z.base64().max(950000) }),
  z.strictObject({ ...action('photo'), id }),
  z.strictObject({ ...action('keep'), id, keep: z.boolean() }),
  z.strictObject({ ...action('probe') }),
  // A stored photo by id, or the photo itself when the shop keeps no copies
  // (no storage bucket): read once, keep nothing, as rungnna does.
  z.strictObject({
    ...action('read'),
    id: id.optional(),
    data: z.base64().max(950000).optional(),
    expected: z.int().min(0).max(250),
  }),
]);
export type LabelCommand = z.infer<typeof labelCommand>;
export function permissions(owner: boolean, granted: Permission[]) {
  const can = (p: Permission) => owner || granted.includes(p);
  return {
    owner,
    read: can('cost.view') && can('purchases.ai_read'),
    save: can('cost.view') && can('purchases.ai_save'),
    print: can('labels.print'),
    design: can('labels.design'),
  };
}
