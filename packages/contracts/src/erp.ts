import { z } from 'zod';

// ERP Foundation (E0) commands: Admin -> Organization (units, sites),
// numbering series, period locks, and the style x size x colour item master.

const id = z.uuid();
const version = z.int().positive();
const code = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z0-9][A-Z0-9-]{0,11}$/);
const stateCode = z.string().regex(/^(0[1-9]|[12][0-9]|3[0-8]|97|99)$/);
const paise = z.int().min(0).max(1_000_000_000);
const date = z.iso.date();

export const siteKind = z.enum([
  'head_office',
  'warehouse',
  'distribution_center',
  'store_coco',
  'store_fofo',
  'shop_in_shop',
  'unmanaged',
]);
export const docType = z.enum([
  'po',
  'grc',
  'purchase_invoice',
  'purchase_return',
  'debit_note',
  'credit_note',
  'transfer_out',
  'transfer_in',
  'sales_order',
  'delivery_challan',
  'sales_invoice',
  'sales_return',
  'service_invoice',
  'pos_bill',
  'journal',
  'job_order',
  'payment',
]);

// POS master policy enforced at every counter of the site.
export const sitePolicy = z.strictObject({
  negativeStock: z.boolean().default(false),
  maxManualDiscountBp: z.int().min(0).max(10_000).default(0),
  roundTo: z.enum(['paise', 'rupee']).default('rupee'),
  pettyCashHeads: z.array(z.string().trim().min(1).max(40)).max(30).default([]),
  paymentModes: z
    .array(z.enum(['cash', 'card', 'upi', 'gift_voucher', 'wallet', 'credit']))
    .min(1)
    .default(['cash', 'card', 'upi']),
  dayEndRequired: z.boolean().default(true),
});
export type SitePolicy = z.infer<typeof sitePolicy>;

const sizeOrColour = (max: number) => z.string().trim().min(1).max(max);
export const styleInput = z.strictObject({
  code: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z0-9][A-Z0-9._/-]{0,23}$/),
  name: z.string().trim().min(2).max(120),
  hsn: z.string().regex(/^[0-9]{4}([0-9]{2}){0,2}$/),
  uom: z.enum(['PCS', 'PAIR', 'SET', 'MTR', 'KG']).default('PCS'),
  department: z.string().trim().max(40).optional(),
  category: z.string().trim().max(40).optional(),
  brand: z.string().trim().max(40).optional(),
  sizes: z.array(sizeOrColour(12)).min(1).max(40),
  colours: z.array(sizeOrColour(30)).min(1).max(40),
  mrp: paise,
  rsp: paise,
  wsp: paise,
});
export type StyleInput = z.infer<typeof styleInput>;

// Quantities in milli-units (1 piece = 1000), money in paise.
const qty = z.int().min(1).max(1_000_000_000);
const lines = <T extends z.ZodRawShape>(shape: T) =>
  z.array(z.strictObject(shape)).min(1).max(200);

export const erpCommand = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('view') }),
  z.strictObject({
    action: z.literal('unit'),
    id: id.optional(),
    version: version.optional(),
    code,
    legalName: z.string().trim().min(2).max(100),
    gstin: z.string().trim().toUpperCase().optional(),
    stateCode: stateCode.optional(),
    address: z.string().trim().max(300).optional(),
  }),
  z.strictObject({
    action: z.literal('site'),
    id: id.optional(),
    version: version.optional(),
    unit: id,
    code,
    name: z.string().trim().min(2).max(80),
    kind: siteKind,
    stateCode,
    city: z.string().trim().max(60).optional(),
    active: z.boolean().default(true),
    policy: sitePolicy.default(sitePolicy.parse({})),
  }),
  z.strictObject({
    action: z.literal('series'),
    unit: id,
    docType,
    fiscalYear: z.string().regex(/^20[0-9]{2}-[0-9]{2}$/),
    prefix: z.string().regex(/^[A-Za-z0-9/-]{0,12}$/),
    width: z.int().min(1).max(10),
    startAt: z.int().min(1).default(1),
  }),
  z.strictObject({
    action: z.literal('lock'),
    unit: id,
    module: z.enum(['inventory', 'finance']),
    lockedThrough: date,
  }),
  z.strictObject({ action: z.literal('style'), style: styleInput }),
  z.strictObject({
    action: z.literal('items'),
    style: id,
  }),
  z.strictObject({
    action: z.literal('vendor'),
    id: id.optional(),
    version: version.optional(),
    code,
    name: z.string().trim().min(2).max(100),
    gstin: z.string().trim().toUpperCase().optional(),
    stateCode: stateCode.optional(),
    paymentDays: z.int().min(0).max(365).default(30),
    active: z.boolean().default(true),
  }),
  z.strictObject({
    action: z.literal('lookup'),
    q: z.string().trim().min(1).max(40),
  }),
  z.strictObject({
    action: z.literal('po'),
    unit: id,
    site: id,
    vendor: id,
    date,
    lines: lines({ item: id, qty, rate: paise }),
  }),
  z.strictObject({ action: z.literal('approve'), po: id, version }),
  z.strictObject({ action: z.literal('cancel'), po: id, version }),
  z.strictObject({
    action: z.literal('grc'),
    unit: id,
    site: id,
    vendor: id,
    po: id.optional(),
    date,
    vendorRef: z.string().trim().max(40).optional(),
    lines: lines({
      item: id,
      qty,
      rate: paise.optional(),
      poLine: id.optional(),
    }),
  }),
  z.strictObject({
    action: z.literal('send'),
    unit: id,
    from: id,
    to: id,
    date,
    lines: lines({ item: id, qty }),
  }),
  z.strictObject({
    action: z.literal('receive'),
    transfer: id,
    version,
    date,
    lines: lines({
      line: id,
      qty: z.int().min(0).max(1_000_000_000),
      reason: z.string().trim().min(2).max(200).optional(),
    }),
  }),
  z.strictObject({
    action: z.literal('stock'),
    site: id.optional(),
    q: z.string().trim().max(40).default(''),
  }),
  z.strictObject({ action: z.literal('moves'), item: id, site: id.optional() }),
  z.strictObject({
    action: z.literal('documents'),
    kind: z.enum(['po', 'grc', 'transfer']),
  }),
  // ---- Finance (E2) ----
  z.strictObject({ action: z.literal('financeSetup') }),
  z.strictObject({
    action: z.literal('account'),
    id: id.optional(),
    version: version.optional(),
    code: z.string().regex(/^[0-9]{3,6}$/),
    name: z.string().trim().min(2).max(80),
    kind: z.enum(['asset', 'liability', 'equity', 'income', 'expense']),
    isCash: z.boolean().default(false),
    active: z.boolean().default(true),
  }),
  z.strictObject({ action: z.literal('uninvoiced'), vendor: id }),
  z.strictObject({
    action: z.literal('invoice'),
    unit: id,
    vendor: id,
    grcs: z.array(id).min(1).max(50),
    vendorInvoiceNo: z
      .string()
      .trim()
      .regex(/^[A-Za-z0-9/-]{1,16}$/),
    vendorInvoiceDate: date,
    date,
    // Per GRC line: the vendor's billed rate and GST rate when they differ.
    lines: z
      .array(
        z.strictObject({
          grcLine: id,
          rate: paise.optional(),
          taxBp: z.int().min(0).max(2800).optional(),
        }),
      )
      .max(500)
      .default([]),
    tdsBp: z.int().min(0).max(3000).default(0),
    tdsSection: z
      .string()
      .regex(/^[0-9]{3}[A-Z]{0,2}$/)
      .optional(),
  }),
  z.strictObject({
    action: z.literal('payment'),
    unit: id,
    vendor: id,
    account: id,
    date,
    amount: z.int().min(1).max(100_000_000_000),
    mode: z.enum(['neft', 'rtgs', 'imps', 'upi', 'cheque', 'cash']),
    reference: z.string().trim().max(40).optional(),
  }),
  z.strictObject({
    action: z.literal('journal'),
    unit: id,
    date,
    narration: z.string().trim().min(2).max(200),
    lines: z
      .array(
        z.strictObject({
          account: id,
          debit: z.int().min(0).max(100_000_000_000),
          credit: z.int().min(0).max(100_000_000_000),
        }),
      )
      .min(2)
      .max(100),
  }),
  z.strictObject({
    action: z.literal('reverse'),
    journal: id,
    date,
    narration: z.string().trim().min(2).max(200),
  }),
  z.strictObject({
    action: z.literal('ledger'),
    unit: id.optional(),
    account: id.optional(),
    vendor: id.optional(),
    from: date.optional(),
    to: date.optional(),
  }),
  z.strictObject({
    action: z.literal('trial'),
    unit: id.optional(),
    from: date.optional(),
    to: date.optional(),
  }),
  z.strictObject({
    action: z.literal('styles'),
    q: z.string().trim().max(40).default(''),
    page: z.int().min(0).max(1000).default(0),
  }),
]);
export type ErpCommand = z.infer<typeof erpCommand>;
