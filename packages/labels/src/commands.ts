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
  paidLimit: z.int().min(0).max(100000),
  grants: z.partialRecord(z.enum(roles), z.array(z.enum(actions)).max(5)),
});
export type Settings = z.infer<typeof settings>;
export const standard: Settings = {
  margin: null,
  consent: false,
  paidLimit: 0,
  grants: {},
};
export const profile = z.strictObject({
  preset: z.enum(['rjrow', 'rj', '2up38', '50x25']),
  printer: text,
  offX: z.number().min(-2).max(4),
  offY: z.number().min(-2).max(2),
  batch: z.int().min(0).max(5000),
  density: z.int().min(0).max(15),
  speed: z.int().min(1).max(6),
  showShop: z.boolean(),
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
  return {
    ...DEFAULT_CFG,
    ...preset,
    ...p,
    shop,
    show: {
      ...DEFAULT_CFG.show,
      rate: true,
      qty: true,
      line: true,
      cost_code: true,
      shop: p.showShop,
      style: true,
    },
    compactCostCode: false,
    cur: '₹',
    output: p.printer ? 'qz' : 'browser',
    qzPrinter: p.printer,
    gapY: p.printer ? 2.6 : 0,
  };
}
const action = <A extends string>(a: A) => ({ action: z.literal(a) });
const counter = name,
  version = z.int().nonnegative(),
  id = z.uuid();
const job = { id, version };
export const draftPayload = z.strictObject({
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
        colour: text,
        unit: text,
        quantity: text,
        pack: text,
        cost: text,
        amount: text,
        rate: text,
        stickers: text,
      }),
    )
    .min(1)
    .max(250),
});
export const labelCommand = z.discriminatedUnion('action', [
  z.strictObject({ ...action('view'), counter, before: id.optional() }),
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
  z.strictObject({ ...action('rack'), code: name }),
  z.strictObject({
    ...action('save'),
    version,
    counter,
    input: purchase,
    draft: id.optional(),
    draftVersion: version.optional(),
  }),
  z.strictObject({
    ...action('draft'),
    id: id.optional(),
    version,
    payload: draftPayload,
  }),
  z.strictObject({ ...action('claim'), ...job }),
  z.strictObject({ ...action('confirm'), ...job }),
  z.strictObject({ ...action('stop'), ...job }),
  z.strictObject({ ...action('reprint'), id, counter }),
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
  z.strictObject({ ...action('read'), id, expected: z.int().min(0).max(250) }),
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
