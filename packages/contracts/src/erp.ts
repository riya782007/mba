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
  'job_receipt',
  'receipt',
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
const importCell = z.string().max(200).optional();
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

// What a workspace note or task is about, found by its document number or code.
export const workspaceSubject = z.strictObject({
  type: z.enum(['bill', 'invoice', 'purchase', 'style', 'customer', 'vendor']),
  ref: z.string().trim().min(1).max(24),
});

export const erpCommand = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('view') }),
  z.strictObject({
    action: z.literal('unit'),
    id: id.optional(),
    version: version.optional(),
    code,
    legalName: z.string().trim().min(2).max(100),
    gstin: z.string().trim().toUpperCase().optional(),
    // Regular taxpayers charge GST; composition and unregistered units issue
    // a bill of supply with no GST. Left out on an edit: unchanged.
    gstScheme: z.enum(['regular', 'composition', 'none']).optional(),
    stateCode: stateCode.optional(),
    address: z.string().trim().max(300).optional(),
    // E-invoice address (IRP schema): town and PIN code.
    city: z.string().trim().min(3).max(50).optional(),
    pin: z
      .string()
      .regex(/^[1-9][0-9]{5}$/)
      .optional(),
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
  // E13: opening stock at one store or warehouse, from Excel (SKU or
  // barcode, quantity, cost per unit). dryRun only reports.
  z.strictObject({
    action: z.literal('openingStock'),
    dryRun: z.boolean(),
    unit: id,
    site: id,
    date,
    rows: z
      .array(
        z.strictObject({
          sku: importCell,
          qty: importCell,
          rate: importCell,
        }),
      )
      .min(1)
      .max(1000),
  }),
  z.strictObject({ action: z.literal('openings') }),
  // E16: stock count at one store or warehouse (SKU or barcode, counted
  // quantity, optional cost for an excess). A full count also zeroes what the
  // books hold but the file leaves out. dryRun only reports.
  z.strictObject({
    action: z.literal('stockCount'),
    dryRun: z.boolean(),
    unit: id,
    site: id,
    date,
    full: z.boolean(),
    note: z.string().trim().max(200).optional(),
    rows: z
      .array(
        z.strictObject({
          sku: importCell,
          qty: importCell,
          rate: importCell,
        }),
      )
      .min(1)
      .max(2000),
  }),
  z.strictObject({ action: z.literal('stockCounts'), site: id.optional() }),
  z.strictObject({ action: z.literal('stockCountLines'), id }),
  // E14: shop-in-shop counters. Terms are the department store (a customer)
  // and its margin from a date; a sales report bills the store for what it
  // sold less the margin. Raw cell text; dryRun only reports.
  z.strictObject({
    action: z.literal('sisTerm'),
    site: id,
    customer: id,
    marginBp: z.number().int().min(0).max(9999),
    from: date,
  }),
  z.strictObject({ action: z.literal('sisTerms'), site: id.optional() }),
  z.strictObject({
    action: z.literal('sisSale'),
    dryRun: z.boolean(),
    site: id,
    reportRef: z.string().trim().min(1).max(40),
    from: date,
    to: date,
    rows: z
      .array(
        z.strictObject({
          sku: importCell,
          qty: importCell,
          value: importCell,
        }),
      )
      .min(1)
      .max(1000),
  }),
  z.strictObject({ action: z.literal('sisSales'), site: id.optional() }),
  // E15: a franchise (unmanaged) store's sales report, kept for
  // sell-through only; no stock or invoice.
  z.strictObject({
    action: z.literal('franchiseSale'),
    dryRun: z.boolean(),
    site: id,
    reportRef: z.string().trim().min(1).max(40),
    from: date,
    to: date,
    rows: z
      .array(
        z.strictObject({
          sku: importCell,
          qty: importCell,
          value: importCell,
        }),
      )
      .min(1)
      .max(1000),
  }),
  z.strictObject({ action: z.literal('franchiseSales'), site: id.optional() }),
  // E10: item master import from Excel (CSV or pasted cells). Raw cell text;
  // the server parses and checks every row. dryRun only reports.
  z.strictObject({
    action: z.literal('importItems'),
    dryRun: z.boolean(),
    rows: z
      .array(
        z.strictObject({
          styleCode: importCell,
          styleName: importCell,
          hsn: importCell,
          uom: importCell,
          department: importCell,
          category: importCell,
          brand: importCell,
          size: importCell,
          colour: importCell,
          mrp: importCell,
          rsp: importCell,
          wsp: importCell,
          barcode: importCell,
        }),
      )
      .min(1)
      .max(1000),
  }),
  // One item list: bring the shop's catalogue items (billing and labels) in.
  z.strictObject({
    action: z.literal('catalogueImport'),
    dryRun: z.boolean(),
    /** HSN for catalogue items that carry none; billing's own by default. */
    hsn: z
      .string()
      .regex(/^[0-9]{4}([0-9]{2}){0,2}$/)
      .optional(),
  }),
  // ERP items on the shop website and shared catalogue: a dry run counts
  // what would be put up; a run puts up to 500 items up and links them.
  z.strictObject({
    action: z.literal('websitePublish'),
    dryRun: z.boolean(),
    items: z.array(z.uuid()).min(1).max(500).optional(),
  }),
  // ERP items on the shop's label printers (the Labels print queue).
  z.strictObject({ action: z.literal('labelCounters') }),
  // The first-day setup guide: what the shop has set up so far.
  z.strictObject({ action: z.literal('setupGuide') }),
  z.strictObject({ action: z.literal('shopLinks') }),
  z.strictObject({
    action: z.literal('labelPrint'),
    counter: z.string().trim().min(1).max(40),
    /** Labels for every piece received on this goods receipt… */
    grc: id.optional(),
    /** …or for these items. */
    lines: z
      .array(z.strictObject({ item: id, copies: z.int().min(1).max(5000) }))
      .max(250)
      .optional(),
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
    // Without a rate the line takes the vendor's list rate for the date.
    lines: lines({ item: id, qty, rate: paise.optional() }),
  }),
  // E11: vendor price lists (insert-only; a later date replaces a rate).
  z.strictObject({
    action: z.literal('vendorPrice'),
    vendor: id,
    target: z.union([
      z.strictObject({ item: id }),
      z.strictObject({ style: id }),
    ]),
    rate: paise,
    from: date,
  }),
  z.strictObject({ action: z.literal('vendorPrices'), vendor: id }),
  z.strictObject({
    action: z.literal('purchaseRates'),
    vendor: id,
    date,
    items: z.array(id).min(1).max(200),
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
    splitDelivery: z.literal(true).optional(),
    lines: lines({
      item: id,
      qty,
      rate: paise.optional(),
      poLine: id.optional(),
      // Another size or colour of the ordered style, received against poLine.
      alternate: z.boolean().optional(),
    }),
  }),
  // Other sizes and colours of an item's style, for an alternate receipt.
  z.strictObject({ action: z.literal('alternates'), item: id }),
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
  z.strictObject({
    action: z.literal('moves'),
    item: id,
    site: id.optional(),
    from: z.iso.date().optional(),
    to: z.iso.date().optional(),
    q: z.string().trim().max(80).optional(),
    page: z.int().min(0).max(10000).optional(),
  }),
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
    customer: id.optional(),
    from: date.optional(),
    to: date.optional(),
  }),
  z.strictObject({
    action: z.literal('trial'),
    unit: id.optional(),
    from: date.optional(),
    to: date.optional(),
  }),
  // ---- Retail and POS (E3) ----
  z.strictObject({
    action: z.literal('promotion'),
    id: id.optional(),
    version: version.optional(),
    code: z
      .string()
      .trim()
      .toUpperCase()
      .regex(/^[A-Z0-9][A-Z0-9-]{0,15}$/),
    name: z.string().trim().min(2).max(80),
    basis: z.enum(['mrp', 'net']).default('net'),
    buyStyles: z.array(id).min(1).max(500),
    getStyles: z.array(id).min(1).max(500).optional(),
    slabs: z
      .array(
        z
          .strictObject({
            min: z.int().min(0).max(100_000_000_000),
            max: z.int().min(0).max(100_000_000_000).optional(),
            percentBp: z.int().min(1).max(10_000).optional(),
            amount: z.int().min(1).max(100_000_000_000).optional(),
          })
          .refine(
            (s) => (s.percentBp === undefined) !== (s.amount === undefined),
            {
              message: 'Give a percent or an amount',
            },
          ),
      )
      .min(1)
      .max(10),
    sites: z.array(id).min(1).max(500),
    startsOn: date,
    endsOn: date,
    priority: z.int().min(1).max(999).default(100),
    status: z.enum(['test', 'active', 'stopped']).default('test'),
  }),
  z.strictObject({ action: z.literal('promotions') }),
  z.strictObject({
    action: z.literal('dayOpen'),
    site: id,
    date,
    openingFloat: z.int().min(0).max(100_000_000),
  }),
  z.strictObject({
    action: z.literal('price'),
    site: id,
    date,
    lines: z
      .array(z.strictObject({ item: id, qty, parityOf: id.optional() }))
      .max(200)
      .default([]),
    returns: z
      .array(z.strictObject({ line: id, qty }))
      .max(200)
      .default([]),
    manualBp: z.int().min(0).max(10_000).default(0),
    // HQ test mode: also apply promotions still in test, without saving anything.
    includeTest: z.boolean().default(false),
  }),
  z.strictObject({
    action: z.literal('bill'),
    site: id,
    date,
    clientRef: z.string().regex(/^[A-Za-z0-9_-]{8,64}$/),
    lines: z
      .array(
        z.strictObject({
          item: id,
          qty,
          parityOf: id.optional(),
          /** Who helped the shopper with this item. */
          salesperson: id.optional(),
        }),
      )
      .max(200)
      .default([]),
    returns: z
      .array(z.strictObject({ line: id, qty }))
      .max(200)
      .default([]),
    manualBp: z.int().min(0).max(10_000).default(0),
    tenders: z
      .array(
        z.strictObject({
          mode: z.enum([
            'cash',
            'card',
            'upi',
            'gift_voucher',
            'wallet',
            'credit',
            'loyalty',
          ]),
          amount: z
            .int()
            .min(-100_000_000_000)
            .max(100_000_000_000)
            .refine((v) => v !== 0),
          reference: z.string().trim().max(40).optional(),
        }),
      )
      .max(10)
      .default([]),
    cashGiven: z.int().min(0).max(100_000_000_000).optional(),
    customerPhone: z
      .string()
      .regex(/^[6-9][0-9]{9}$/)
      .optional(),
    customerName: z.string().trim().max(80).optional(),
    reason: z.string().trim().min(2).max(120).optional(),
    /** The shopper agreed at the counter to receive offers. */
    marketingConsent: z.boolean().optional(),
    /**
     * A bill made at a counter with no internet: the counter's own number,
     * the device time, and the unit prices, offers, rounding and total the
     * shopper was given, so the server can check and keep the printed bill.
     */
    offline: z
      .strictObject({
        counter: id,
        device: id,
        seq: z.int().min(1).max(999_999_999),
        at: z.iso.datetime({ offset: true }),
        printedPayable: z.int().min(-100_000_000_000).max(100_000_000_000),
        roundTo: z.enum(['paise', 'rupee']),
        maxManualBp: z.int().min(0).max(10_000),
        promotions: z.array(id).max(50).default([]),
        lines: z.array(z.strictObject({ price: paise, mrp: paise })).max(200),
      })
      .optional(),
  }),
  z.strictObject({
    action: z.literal('findBill'),
    q: z.string().trim().min(3).max(16),
  }),
  z.strictObject({ action: z.literal('bills'), site: id, date }),
  z.strictObject({
    action: z.literal('billPrint'),
    bill: id,
    /** A reprint: the paper says DUPLICATE. */
    duplicate: z.boolean().default(false),
  }),
  z.strictObject({
    action: z.literal('pettyCash'),
    site: id,
    head: z.string().trim().min(1).max(40),
    amount: z.int().min(1).max(10_000_000),
    narration: z.string().trim().max(120).optional(),
  }),
  z.strictObject({
    action: z.literal('dayClose'),
    site: id,
    counted: z.int().min(0).max(100_000_000_000),
    deposited: z.int().min(0).max(100_000_000_000),
    floatRetained: z.int().min(0).max(100_000_000),
    note: z.string().trim().max(200).optional(),
  }),
  z.strictObject({ action: z.literal('day'), site: id, date: date.optional() }),
  // ---- Sales and distribution (E4) ----
  z.strictObject({
    action: z.literal('customer'),
    id: id.optional(),
    version: version.optional(),
    code,
    name: z.string().trim().min(2).max(100),
    gstin: z.string().trim().toUpperCase().optional(),
    stateCode: stateCode.optional(),
    creditLimit: z.int().min(0).max(100_000_000_000).nullable().default(null),
    creditDays: z.int().min(0).max(365).default(30),
    priceList: id.nullable().optional(),
    phone: z
      .string()
      .regex(/^[6-9][0-9]{9}$/)
      .optional(),
    // Billing address for the e-invoice (IRP schema); optional for B2C.
    address: z.string().trim().min(1).max(100).optional(),
    city: z.string().trim().min(3).max(50).optional(),
    pin: z
      .string()
      .regex(/^[1-9][0-9]{5}$/)
      .optional(),
    active: z.boolean().default(true),
  }),
  z.strictObject({
    action: z.literal('customers'),
    q: z.string().trim().max(40).default(''),
  }),
  z.strictObject({
    action: z.literal('priceList'),
    id: id.optional(),
    version: version.optional(),
    code,
    name: z.string().trim().min(2).max(80),
    rules: z
      .array(
        z
          .strictObject({
            id: z.string().regex(/^[A-Za-z0-9_-]{1,20}$/),
            priority: z.int().min(1).max(999),
            from: date.optional(),
            to: date.optional(),
            match: z
              .strictObject({
                category: z.string().trim().min(1).max(40).optional(),
                brand: z.string().trim().min(1).max(40).optional(),
                style: z.string().trim().min(1).max(24).optional(),
              })
              .default({}),
            mode: z.enum(['fixed', 'markup', 'markdown']),
            price: paise.optional(),
            basis: z.enum(['rsp', 'wsp']).optional(),
            bp: z.int().min(0).max(100_000).optional(),
          })
          .refine(
            (r) =>
              r.mode === 'fixed'
                ? r.price !== undefined
                : r.basis !== undefined && r.bp !== undefined,
            {
              message:
                'Fixed needs a price; markup or markdown needs a basis and percent',
            },
          ),
      )
      .max(500),
  }),
  z.strictObject({ action: z.literal('priceLists') }),
  z.strictObject({
    action: z.literal('so'),
    unit: id,
    site: id,
    customer: id,
    date,
    lines: lines({
      item: id,
      qty,
      rate: paise.optional(),
      discountBp: z.int().min(0).max(10_000).default(0),
    }),
  }),
  z.strictObject({ action: z.literal('soRelease'), so: id, version }),
  z.strictObject({ action: z.literal('soCancel'), so: id, version }),
  z.strictObject({
    action: z.literal('challan'),
    so: id,
    date,
    lines: lines({ soLine: id, qty }),
  }),
  z.strictObject({
    action: z.literal('salesInvoice'),
    challans: z.array(id).min(1).max(50),
    date,
  }),
  z.strictObject({
    action: z.literal('serviceInvoice'),
    unit: id,
    customer: id,
    date,
    lines: lines({
      description: z.string().trim().min(2).max(120),
      sac: z.string().regex(/^99[0-9]{4}$/),
      qty: qty.default(1000),
      rate: paise,
      taxBp: z.int().min(0).max(2800),
    }),
  }),
  z.strictObject({
    action: z.literal('receipt'),
    unit: id,
    customer: id,
    account: id,
    date,
    amount: z.int().min(1).max(100_000_000_000),
    mode: z.enum(['neft', 'rtgs', 'imps', 'upi', 'cheque', 'cash']),
    reference: z.string().trim().max(40).optional(),
  }),
  z.strictObject({
    action: z.literal('salesReturn'),
    invoice: id,
    date,
    reason: z.string().trim().min(2).max(120),
    lines: lines({ line: id, qty }),
  }),
  // The government e-invoice JSON for one B2B tax invoice, with anything
  // that would stop the portal registering it.
  z.strictObject({ action: z.literal('einvoice'), invoice: id }),
  z.strictObject({
    action: z.literal('salesDocs'),
    kind: z.enum(['so', 'challan', 'invoice', 'return', 'receipt']),
    customer: id.optional(),
  }),
  // ---- GST returns (E5) ----
  z.strictObject({
    action: z.literal('gstr1'),
    unit: id,
    month: z.string().regex(/^20[0-9]{2}-(0[1-9]|1[0-2])$/),
  }),
  // E12: TDS return (Form 26Q data) for a quarter, e.g. "2026-27 Q3".
  z.strictObject({
    action: z.literal('tds'),
    unit: id,
    quarter: z.string().regex(/^20[0-9]{2}-[0-9]{2} Q[1-4]$/),
  }),
  z.strictObject({
    action: z.literal('gstr3b'),
    unit: id,
    month: z.string().regex(/^20[0-9]{2}-(0[1-9]|1[0-2])$/),
  }),
  z.strictObject({
    action: z.literal('recon2b'),
    unit: id,
    month: z.string().regex(/^20[0-9]{2}-(0[1-9]|1[0-2])$/),
    portal: z
      .array(
        z.strictObject({
          ims: z.enum(['accepted', 'pending', 'rejected']).optional(),
          itcUnavailable: z.boolean().optional(),
          gstin: z
            .string()
            .trim()
            .toUpperCase()
            .regex(/^[0-9]{2}[A-Z0-9]{13}$/),
          number: z.string().trim().min(1).max(16),
          taxable: z.int().min(-100_000_000_000).max(100_000_000_000),
          tax: z.int().min(-100_000_000_000).max(100_000_000_000),
        }),
      )
      .max(5000),
  }),
  // ---- Production (E6) ----
  z.strictObject({
    action: z.literal('bom'),
    item: id,
    lines: z
      .array(
        z.strictObject({
          material: id,
          perPiece: z.int().min(1).max(1_000_000_000),
          shrinkBp: z.int().min(0).max(9_999).default(0),
        }),
      )
      .min(1)
      .max(100),
    chargePerPiece: paise.default(0),
  }),
  z.strictObject({ action: z.literal('boms') }),
  // Cost sheet: cost per piece from the latest BOM and the projected RSP.
  z.strictObject({
    action: z.literal('costSheet'),
    item: id,
    pricing: z.union([
      z.strictObject({ markupBp: z.int().min(0).max(100_000) }),
      z.strictObject({ marginBp: z.int().min(0).max(9_999) }),
    ]),
    overheadPerPiece: paise.default(0),
    date: date.optional(),
  }),
  z.strictObject({
    action: z.literal('jobOrder'),
    unit: id,
    site: id,
    jobber: id,
    item: id,
    date,
    pieces: z.int().min(1).max(10_000_000),
    rate: paise.optional(),
  }),
  z.strictObject({
    action: z.literal('jobIssue'),
    job: id,
    date,
    lines: lines({ material: id, qty }),
  }),
  z.strictObject({
    action: z.literal('jobReceive'),
    job: id,
    date,
    pieces: z.int().min(1).max(10_000_000),
  }),
  z.strictObject({
    action: z.literal('jobReturn'),
    job: id,
    date,
    lines: lines({ material: id, qty }),
  }),
  z.strictObject({
    action: z.literal('jobCancel'),
    job: id,
    version,
    date,
    pieces: z.int().min(1).max(10_000_000),
  }),
  z.strictObject({ action: z.literal('jobClose'), job: id, version, date }),
  z.strictObject({ action: z.literal('jobs') }),
  // ---- Reports (E7) ----
  // Restock suggestions: transfers from warehouses or slow stores, then
  // quantities to buy, from each store's sales over the last windowDays.
  z.strictObject({
    action: z.literal('restock'),
    adjustForStockouts: z.boolean().optional(),
    demandChange: z.int().min(-50).max(200).optional(),
    unit: id.optional(),
    site: id.optional(),
    windowDays: z.int().min(7).max(365).default(28),
    coverDays: z.int().min(1).max(180).default(21),
    leadDays: z.int().min(0).max(90).default(0),
    asOf: date.optional(),
  }),
  z.strictObject({
    action: z.literal('report'),
    kind: z.enum([
      'sales',
      'crossTab',
      'dashboard',
      'loyalty',
      'stockAge',
      'receivables',
      'payables',
      'statements',
      'franchise',
    ]),
    unit: id.optional(),
    site: id.optional(),
    from: date.optional(),
    to: date.optional(),
    by: z
      .enum(['day', 'month', 'store', 'style', 'brand', 'category'])
      .default('day'),
  }),
  // One book: make the shop's ERP company and store from its bill details.
  z.strictObject({ action: z.literal('provision') }),
  // The owner's first screen: today's sales, cash, dues and what waits.
  z.strictObject({ action: z.literal('today'), on: date.optional() }),
  // Plain-words dashboard summary; ai asks a model to write it up.
  z.strictObject({
    action: z.literal('dashboardBrief'),
    question: z
      .string()
      .trim()
      .min(2)
      .max(180)
      .regex(/^[^\p{Cc}]+$/u)
      .optional(),
    unit: id.optional(),
    from: date,
    to: date,
    ai: z.boolean().default(false),
    language: z.enum(['en', 'hi']).default('en'),
  }),
  // ---- Shared workspace: notes, tasks and mentions ----
  z.strictObject({
    action: z.literal('workspace'),
    subject: workspaceSubject.optional(),
    filter: z.enum(['all', 'mine', 'open']).default('all'),
    before: id.optional(),
  }),
  z.strictObject({
    action: z.literal('workspacePost'),
    kind: z.enum(['note', 'task']),
    subject: workspaceSubject.optional(),
    body: z.string().trim().min(1).max(2000),
    mentions: z.array(id).max(10).default([]),
    assignee: id.optional(),
    due: date.optional(),
  }),
  z.strictObject({
    action: z.literal('workspaceTask'),
    post: id,
    done: z.boolean(),
    version: z.number().int().positive(),
  }),
  z.strictObject({ action: z.literal('workspaceSeen') }),
  z.strictObject({ action: z.literal('workspaceUnread') }),
  // ---- Books (E8) ----
  z.strictObject({
    action: z.literal('purchaseReturn'),
    invoice: id,
    date,
    reason: z.string().trim().min(2).max(120),
    lines: lines({ line: id, qty }),
  }),
  z.strictObject({ action: z.literal('billLines'), invoice: id }),
  z.strictObject({ action: z.literal('purchaseBills') }),
  z.strictObject({
    action: z.literal('bankImport'),
    account: id,
    lines: z
      .array(
        z.strictObject({
          date,
          description: z.string().trim().min(1).max(200),
          reference: z.string().trim().max(60).optional(),
          amount: z
            .int()
            .min(-100_000_000_000)
            .max(100_000_000_000)
            .refine((v) => v !== 0),
        }),
      )
      .min(1)
      .max(5000),
  }),
  z.strictObject({ action: z.literal('bankAutoMatch'), account: id }),
  z.strictObject({
    action: z.literal('bankMatch'),
    bankLine: id,
    journalLine: id,
  }),
  z.strictObject({ action: z.literal('bankUnmatch'), bankLine: id }),
  z.strictObject({
    action: z.literal('bankBook'),
    bankLine: id,
    unit: id,
    against: id,
  }),
  z.strictObject({
    action: z.literal('brs'),
    account: id,
    asOf: date.optional(),
  }),
  z.strictObject({
    action: z.literal('yearClose'),
    unit: id,
    fiscalYear: z.string().regex(/^20[0-9]{2}-[0-9]{2}$/),
  }),
  // ---- Gift vouchers and store access (E9) ----
  z.strictObject({
    action: z.literal('voucherSell'),
    site: id,
    value: z.int().min(100).max(100_000_000),
    validDays: z.int().min(30).max(1100).default(365),
    mode: z.enum(['cash', 'card', 'upi']),
    reference: z.string().trim().max(40).optional(),
  }),
  z.strictObject({
    action: z.literal('voucher'),
    code: z
      .string()
      .trim()
      .toUpperCase()
      .regex(/^GV[A-Z0-9]{10}$/),
  }),
  // ---- Store customer profiles ----
  z.strictObject({
    action: z.literal('shoppers'),
    q: z.string().trim().max(40).default(''),
    group: z.enum(['new', 'regular', 'occasional', 'lapsed', 'top']).optional(),
    site: id.optional(),
    asOf: date.optional(),
    lapseDays: z.int().min(7).max(1095).default(90),
    consented: z.boolean().optional(),
  }),
  z.strictObject({
    action: z.literal('shopper'),
    phone: z.string().regex(/^[6-9][0-9]{9}$/),
  }),
  z.strictObject({
    action: z.literal('shopperConsent'),
    phone: z.string().regex(/^[6-9][0-9]{9}$/),
    granted: z.boolean(),
    site: id.optional(),
  }),
  z.strictObject({
    action: z.literal('shopperErase'),
    phone: z.string().regex(/^[6-9][0-9]{9}$/),
    /** The mobile number typed again, so one slip cannot erase a shopper. */
    confirm: z.string(),
    reason: z.string().trim().min(2).max(200),
    /** The erasure request this answers; it is closed as done. */
    request: id.optional(),
  }),
  // ---- Shopper privacy (DPDP) ----
  z.strictObject({ action: z.literal('privacy') }),
  z.strictObject({
    action: z.literal('privacySave'),
    /** Shown at the counter before the mobile number is taken. */
    notice: z.string().trim().min(20).max(600),
    /** Who answers requests and complaints: a name with email or phone. */
    contact: z.string().trim().min(5).max(200),
    /** Erase shoppers not seen for this many months; null never does. */
    retentionMonths: z.int().min(12).max(120).nullable(),
  }),
  z.strictObject({
    action: z.literal('shopperRequest'),
    phone: z.string().regex(/^[6-9][0-9]{9}$/),
    kind: z.enum([
      'access',
      'correction',
      'erasure',
      'withdraw',
      'grievance',
      'nominate',
    ]),
    receivedOn: date.optional(),
    note: z.string().trim().max(500).optional(),
  }),
  z.strictObject({
    action: z.literal('shopperRequestClose'),
    request: id,
    status: z.enum(['done', 'refused']),
    outcome: z.string().trim().min(2).max(500),
  }),
  z.strictObject({
    action: z.literal('shopperRequests'),
    all: z.boolean().default(false),
  }),
  z.strictObject({
    action: z.literal('shopperExport'),
    phone: z.string().regex(/^[6-9][0-9]{9}$/),
  }),
  z.strictObject({
    action: z.literal('shopperRetention'),
    /** Preview only; erase nothing. */
    dryRun: z.boolean().default(true),
  }),
  // ---- Salespeople ----
  z.strictObject({
    action: z.literal('salespeople'),
    /** Switched-off salespeople too. */
    all: z.boolean().default(false),
  }),
  z.strictObject({
    action: z.literal('salesperson'),
    /** Leave out to add a new salesperson. */
    id: id.optional(),
    code: z
      .string()
      .trim()
      .toUpperCase()
      .regex(/^[A-Z0-9]{1,12}$/),
    name: z.string().trim().min(2).max(80),
    active: z.boolean().default(true),
  }),
  z.strictObject({
    action: z.literal('salespersonSales'),
    from: date,
    to: date,
    site: id.optional(),
  }),
  // ---- Warehouse bins ----
  z.strictObject({
    action: z.literal('bins'),
    site: id,
    /** Switched-off bins too. */
    all: z.boolean().default(false),
  }),
  z.strictObject({
    action: z.literal('bin'),
    /** Leave out to add a new bin. */
    id: id.optional(),
    site: id,
    code: z
      .string()
      .trim()
      .toUpperCase()
      .regex(/^[A-Z0-9][A-Z0-9-]{0,15}$/),
    zone: z.string().trim().min(1).max(40).optional(),
    active: z.boolean().default(true),
  }),
  z
    .strictObject({
      action: z.literal('binMove'),
      site: id,
      item: id,
      /** Leave out to put away from the site's unbinned stock. */
      from: id.optional(),
      /** Leave out to pick out of a bin, back to unbinned. */
      to: id.optional(),
      /** Thousandths of a piece, as everywhere else. */
      qty,
      note: z.string().trim().max(200).optional(),
    })
    .refine((x) => x.from || x.to, { message: 'from or to' })
    .refine((x) => x.from !== x.to, { message: 'from and to differ' }),
  z.strictObject({
    action: z.literal('binStock'),
    site: id,
    q: z.string().trim().max(60).default(''),
  }),
  z.strictObject({
    action: z.literal('binFind'),
    site: id,
    item: id,
  }),
  // ---- Connections: the shop's own keys for outside services ----
  z.strictObject({ action: z.literal('connections') }),
  z.strictObject({
    action: z.literal('connectionSave'),
    credentials: z.discriminatedUnion('provider', [
      z.strictObject({
        provider: z.literal('razorpay'),
        keyId: z
          .string()
          .trim()
          .regex(/^rzp_(live|test)_[A-Za-z0-9]{6,30}$/),
        keySecret: z.string().trim().min(8).max(100),
      }),
      z.strictObject({
        provider: z.literal('shiprocket'),
        /** The API user made under Settings > API in Shiprocket. */
        email: z.email().max(120),
        password: z.string().min(6).max(100),
        /** The pickup address's name in Shiprocket; Primary if left out. */
        pickupLocation: z.string().trim().min(1).max(36).optional(),
      }),
      z.strictObject({
        provider: z.literal('whatsapp'),
        phoneNumberId: z
          .string()
          .trim()
          .regex(/^[0-9]{8,20}$/),
        accessToken: z.string().trim().min(20).max(600),
        /** The approved Meta message template for bills; bill_ready if left out. */
        billTemplate: z
          .string()
          .trim()
          .regex(/^[a-z0-9_]{1,60}$/)
          .optional(),
        /** The template's language code; en if left out. */
        language: z
          .string()
          .trim()
          .regex(/^[a-z]{2,3}(_[A-Z]{2})?$/)
          .optional(),
        /** The WhatsApp Business Account; set when connected with Facebook. */
        wabaId: z
          .string()
          .trim()
          .regex(/^[0-9]{8,20}$/)
          .optional(),
        /** The number's two-step PIN, set when Newvora registered it. */
        pin: z
          .string()
          .regex(/^[0-9]{6}$/)
          .optional(),
      }),
    ]),
  }),
  z.strictObject({
    action: z.literal('connectionTest'),
    provider: z.enum(['razorpay', 'shiprocket', 'whatsapp']),
  }),
  // ---- Shipments through the shop's own Shiprocket account ----
  z.strictObject({
    action: z.literal('shipmentBook'),
    challan: id,
    weightGrams: z.int().min(10).max(100000),
    lengthCm: z.int().min(1).max(300),
    breadthCm: z.int().min(1).max(300),
    heightCm: z.int().min(1).max(300),
    /** Cash on delivery; prepaid when false. */
    cod: z.boolean(),
  }),
  z.strictObject({ action: z.literal('shipments'), challan: id }),
  z.strictObject({ action: z.literal('shipmentTrack'), id }),
  z.strictObject({ action: z.literal('shipmentLabel'), id }),
  z.strictObject({ action: z.literal('shipmentCancel'), id }),
  // ---- Channel sales: website orders posted as ERP sales ----
  z.strictObject({
    action: z.literal('channel'),
    channel: z.enum(['website', 'billing']),
    /** The store or warehouse whose stock and books take website sales. */
    site: id,
    active: z.boolean(),
    version: z.number().int().min(0),
  }),
  z.strictObject({
    action: z.literal('channelSales'),
    status: z.enum(['failed']).optional(),
  }),
  z.strictObject({ action: z.literal('channelRetry'), id }),
  // ---- Bills and invoices on WhatsApp (the shop's own number) ----
  z.strictObject({
    action: z.literal('whatsappSend'),
    kind: z.enum(['bill', 'invoice']),
    id,
  }),
  z.strictObject({
    action: z.literal('whatsappSent'),
    kind: z.enum(['bill', 'invoice']),
    id,
  }),
  // ---- Payment links on GST invoices (the shop's own Razorpay) ----
  z.strictObject({
    action: z.literal('paymentLink'),
    invoice: id,
    /** The bank account the receipt goes into once the link is paid. */
    account: id,
    /** Paise; the invoice total when left out. */
    amount: z.int().min(100).max(100_000_000_000).optional(),
  }),
  z.strictObject({ action: z.literal('paymentLinks'), invoice: id }),
  z.strictObject({ action: z.literal('paymentLinkCheck'), id }),
  z.strictObject({ action: z.literal('paymentLinkCancel'), id }),
  z.strictObject({
    action: z.literal('connectionRemove'),
    provider: z.enum(['razorpay', 'shiprocket', 'whatsapp']),
  }),
  // ---- Personal data breaches (DPDP Rules, rule 7) ----
  z.strictObject({
    action: z.literal('breaches'),
    /** Closed breaches too; open ones only by default. */
    all: z.boolean().default(false),
  }),
  z.strictObject({
    action: z.literal('breach'),
    /** When the company found out; the full report is due 72 hours later. */
    awareAt: z.iso.datetime({ offset: true }),
    summary: z.string().trim().min(10).max(1000),
    data: z.string().trim().min(3).max(300),
    affected: z.int().min(0).max(100_000_000).nullable(),
    impact: z.string().trim().min(5).max(600),
    mitigation: z.string().trim().min(5).max(600),
    shopperSteps: z.string().trim().min(5).max(600),
  }),
  z.strictObject({
    action: z.literal('breachUpdate'),
    breach: id,
    version,
    /** Better figures as they come in. */
    affected: z.int().min(0).max(100_000_000).nullable().optional(),
    impact: z.string().trim().min(5).max(600).optional(),
    mitigation: z.string().trim().min(5).max(600).optional(),
    shopperSteps: z.string().trim().min(5).max(600).optional(),
    /** The Board was told (first notice). */
    boardToldAt: z.iso.datetime({ offset: true }).optional(),
    /** The affected shoppers were told, and how many. */
    shoppersToldAt: z.iso.datetime({ offset: true }).optional(),
    shoppersTold: z.int().min(0).max(100_000_000).optional(),
    /** For the full report: what caused it and what stops it again. */
    cause: z.string().trim().min(5).max(1000).optional(),
    remedial: z.string().trim().min(5).max(1000).optional(),
    /** The full report went to the Board. */
    boardReportAt: z.iso.datetime({ offset: true }).optional(),
    /** Closes the breach. */
    outcome: z.string().trim().min(2).max(500).optional(),
  }),
  // ---- Offline counters ----
  z.strictObject({ action: z.literal('counters'), site: id }),
  z.strictObject({
    action: z.literal('counterSave'),
    site: id,
    code: z
      .string()
      .trim()
      .toUpperCase()
      .regex(/^[A-Z0-9]{1,3}$/),
    /** Bill number prefix, 2 to 7 letters or digits; suggested when left out. */
    prefix: z
      .string()
      .trim()
      .toUpperCase()
      .regex(/^[A-Z0-9]{2,7}$/)
      .optional(),
  }),
  z.strictObject({
    action: z.literal('counterClaim'),
    counter: id,
    device: id,
    /** Move the counter from another device (its unsent bills are flagged). */
    force: z.boolean().default(false),
  }),
  z.strictObject({ action: z.literal('counterSnapshot'), site: id }),
  // The shop's own GST rates, for goods beyond clothing and footwear.
  z.strictObject({ action: z.literal('gstRates') }),
  z.strictObject({
    action: z.literal('gstRate'),
    hsn: z.string().regex(/^[0-9]{2}([0-9]{2}){0,3}$/),
    from: date,
    rateBp: z.int().min(0).max(4000),
    // A lower rate up to this value per piece (paise, before GST), then rateAboveBp.
    upTo: z.int().positive().max(100_000_000).optional(),
    rateAboveBp: z.int().min(0).max(4000).optional(),
  }),
  z.strictObject({
    action: z.literal('counterIssues'),
    site: id,
    from: date.optional(),
    to: date.optional(),
  }),
  // ---- Card and UPI settlements ----
  z.strictObject({
    action: z.literal('settlementSave'),
    site: id,
    /** Who paid it: bank POS, Razorpay, Pine Labs, Paytm and the like. */
    provider: z.string().trim().min(2).max(40),
    /** The provider's reference for the payout (UTR or settlement id). */
    reference: z.string().trim().min(1).max(40),
    settledOn: date,
    /** Bank account credited; the default bank account when left out. */
    account: id.optional(),
    /** GST on the charge: one IGST line, or half CGST and half SGST. */
    feeTax: z.enum(['igst', 'cgst_sgst']).default('igst'),
    note: z.string().trim().max(200).optional(),
    lines: z
      .array(
        z.strictObject({
          date,
          mode: z.enum(['card', 'upi', 'wallet']),
          /** Takings settled, refunds already netted off (may be negative). */
          gross: z.int().min(-1_000_000_000).max(1_000_000_000),
          fee: paise,
          feeGst: paise,
        }),
      )
      .min(1)
      .max(400),
  }),
  z.strictObject({
    action: z.literal('settlements'),
    site: id.optional(),
    from: date.optional(),
    to: date.optional(),
  }),
  z.strictObject({
    action: z.literal('settlementMatch'),
    site: id,
    from: date.optional(),
    to: date.optional(),
    /** Days the provider usually takes to pay; later is flagged. */
    lagDays: z.int().min(0).max(30).default(3),
  }),
  z.strictObject({
    action: z.literal('settlementCancel'),
    settlement: id,
    reason: z.string().trim().min(3).max(200),
  }),
  // ---- Loyalty points ----
  z.strictObject({
    action: z.literal('loyaltyRule'),
    from: date,
    pointsPer100: z.int().min(0).max(1000),
    pointValue: z.int().min(1).max(100_000),
    expiryDays: z.int().min(0).max(3650),
    minRedeem: z.int().min(0).max(1_000_000).default(0),
    maxRedeemBp: z.int().min(0).max(10_000).default(10_000),
  }),
  z.strictObject({ action: z.literal('loyaltyProgram') }),
  z.strictObject({
    action: z.literal('loyalty'),
    site: id,
    phone: z.string().regex(/^[6-9][0-9]{9}$/),
    payable: z.int().min(0).max(100_000_000_000).optional(),
    date: date.optional(),
  }),
  z.strictObject({
    action: z.literal('loyaltyExpire'),
    asOf: date.optional(),
  }),
  z.strictObject({ action: z.literal('staff') }),
  z.strictObject({
    action: z.literal('siteAccess'),
    user: id,
    sites: z.array(id).max(500),
  }),
  z.strictObject({
    action: z.literal('styles'),
    q: z.string().trim().max(40).default(''),
    page: z.int().min(0).max(1000).default(0),
  }),
  // ---- WhatsApp connected with Facebook (Meta Embedded Signup) ----
  z.strictObject({
    action: z.literal('whatsappConnect'),
    /** Facebook's one-time code; Meta lets it be exchanged for 30 seconds. */
    code: z.string().trim().min(10).max(2000),
    wabaId: z
      .string()
      .trim()
      .regex(/^[0-9]{8,20}$/),
    phoneNumberId: z
      .string()
      .trim()
      .regex(/^[0-9]{8,20}$/),
  }),
  // ---- WhatsApp inbox: customers' messages to the shop's number ----
  z.strictObject({ action: z.literal('chats') }),
  z.strictObject({ action: z.literal('chatMessages'), chat: id }),
  z.strictObject({ action: z.literal('chatSeen'), chat: id }),
  z.strictObject({
    action: z.literal('chatReply'),
    chat: id,
    text: z.string().trim().min(1).max(4096),
  }),
]);
export type ErpCommand = z.infer<typeof erpCommand>;

// A comparison of existing records, scoped to one shop. Amounts are paise.
// Quantities use the same whole-piece convention as website publication.
export type ShopLinks = {
  features: string[];
  channels: string[];
  failed: number;
  skipped: number;
  linked: number;
  catalogueOnly: number;
  erpOnly: number;
  stockGaps: number;
  priceGaps: number;
  differences: {
    sku: string;
    erpSku: string;
    shopQty: string;
    erpQty: string;
    shopPrice: string;
    erpPrice: string;
  }[];
  billMatches: number | null;
  references: { bill: string; receipt: string; date: string }[];
  sharedGstins: number | null;
};
