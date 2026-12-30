import { z } from 'zod';
const text = z
  .string()
  .trim()
  .max(100)
  .regex(/^[^\p{Cc}]*$/u);
const name = text.min(1);
const id = z.uuid();
const amount = z.int().min(0).max(99999999999);
const positive = amount.positive();
const pct = z.int().min(0).max(10000);
const version = z.int().nonnegative();
const ref = { id, version };
// A customer's short code, typed and printed in place of the name.
const customerCode = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z0-9-]{0,12}$/);
const party = {
  name,
  phone: z
    .string()
    .regex(/^(?:[0-9]{7,15})?$/)
    .default(''),
  address: text.default(''),
  state: z
    .string()
    .regex(/^(?:[0-9]{2})?$/)
    .default(''),
  gstin: z
    .string()
    .toUpperCase()
    .regex(/^(?:[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][A-Z0-9]Z[A-Z0-9])?$/)
    .default(''),
};
const method = z.strictObject({
  name,
  kind: z.enum(['cash', 'upi', 'bank']),
  upi: z
    .string()
    .regex(/^(?:[\w.-]+@[\w.-]+)?$/)
    .default(''),
});
const taxCode = z.strictObject({
  hsn: z.string().regex(/^\d{4,8}$/),
  bps: pct,
});
export const billingSettings = z.strictObject({
  seller: z.strictObject(party),
  tax: taxCode.optional(),
  holdDays: z.int().min(1).max(365),
  methods: z.array(method).min(1).max(30),
  grants: z.partialRecord(
    z.enum(['manager', 'member', 'viewer', 'admin', 'accountant']),
    z.array(name).max(30),
  ),
  limit: pct,
  prices: z.record(id, positive),
  taxes: z.record(id, taxCode),
  aliases: z.record(
    name,
    z.strictObject({
      variant: id,
      rate: positive,
      pieces: z.int().min(1).max(99999),
    }),
  ),
  strictIssuedLabels: z.boolean().optional(),
  // How the shop bills (docs/plans/BILLING-STYLES.md). Unset means
  // quotation: estimates hold stock until the customer collects.
  style: z.enum(['quotation', 'pakka', 'both']).optional(),
  // How an estimate prints. Only the print changes: every amount is
  // stored as it really is.
  estimatePrint: z
    .strictObject({
      // The shop's initials in place of its name, address and phone.
      initials: z.boolean(),
      // Rates and amounts printed divided by this trade code (1 = as is).
      divisor: z.int().min(1).max(1000),
      // Leave the GST lines off the estimate.
      hideGst: z.boolean(),
      // The customer's short code in place of their name and address.
      customerCode: z.boolean().optional(),
    })
    .optional(),
  // Kachha book lock for the "both" style. The code is kept only as a
  // salted scrypt hash and never sent back to any screen.
  kachha: z
    .strictObject({
      salt: z.string().regex(/^[0-9a-f]{32}$/),
      hash: z.string().regex(/^[0-9a-f]{128}$/),
      minutes: z.int().min(1).max(120),
    })
    .optional(),
  scanPatterns: z
    .array(
      z.strictObject({
        id: name,
        name: name,
        sep: z.string().max(4),
        count: z.int().min(1).max(20),
        prefix: z.string().max(40),
        map: z.array(z.string().max(20)).max(20),
        rateDiv: z.number().positive(),
      }),
    )
    .max(30)
    .optional(),
  receipt: z
    .strictObject({
      transport: z.enum(['browser', 'qz', 'serial']),
      printer: z.string().max(120),
      widthCols: z.union([z.literal(32), z.literal(42), z.literal(48)]),
      dpi: z.union([z.literal(203), z.literal(300)]),
      cut: z.enum(['partial', 'full', 'manual']),
      baudRate: z.int().min(1200).max(115200).optional(),
      footer: z.string().max(200).optional(),
    })
    .optional(),
});
export type BillingSettings = z.infer<typeof billingSettings>;
const line = z.strictObject({
  variant: id,
  rack: id,
  pieces: z.int().min(1).max(10000000),
  rate: positive,
  discount: pct.optional(),
  off: amount.optional(),
  scan: z.string().max(512).optional(),
  pack: z.int().min(1).max(99999).optional(),
});
const tender = z.strictObject({ method: name, amount: positive });
const payments = z.array(tender).max(12).default([]);
export const billInput = z.strictObject({
  counter: name.regex(/^[\p{L}\p{N} _-]{1,24}$/u),
  salesperson: name,
  customer: id.optional(),
  lines: z.array(line).min(1).max(250),
  tier: z.enum(['retail', 'wholesale']).default('retail'),
  tax: z.enum(['inclusive', 'exclusive']).default('inclusive'),
  place: z
    .string()
    .regex(/^\d{2}$/)
    .optional(),
  discount: pct.default(0),
  fixed: amount.default(0),
  packing: amount.default(0),
  courier: amount.default(0),
  adjustment: z.int().min(-999999999).max(999999999).default(0),
  tcs: amount.default(0),
});
export type BillInput = z.infer<typeof billInput>;
const sale = z.enum(['cash', 'gst']);
const action = <T extends string>(a: T) => ({ action: z.literal(a) });
export const billingCommand = z.discriminatedUnion('action', [
  z.strictObject({
    ...action('view'),
    before: id.optional(),
    query: text.optional(),
  }),
  z.strictObject({ ...action('settings'), version, config: billingSettings }),
  z.strictObject({
    ...action('customer'),
    ...party,
    code: customerCode.default(''),
  }),
  z.strictObject({
    ...action('customerCode'),
    customer: id,
    code: customerCode,
  }),
  z.strictObject({
    ...action('save'),
    kind: z.enum(['cash', 'gst', 'estimate', 'order', 'openReturn']),
    mode: z.enum(['cod', 'backorder', 'online', 'trade']).optional(),
    input: billInput,
    payments,
    reason: name.optional(),
    refund: name.optional(),
    settingsVersion: version.optional(),
  }),
  z.strictObject({ ...action('edit'), ...ref, input: billInput }),
  ...(['hold', 'resume', 'deny'] as const).map((a) =>
    z.strictObject({ ...action(a), ...ref }),
  ),
  z.strictObject({
    ...action('convert'),
    ...ref,
    kind: z.enum(['cash', 'gst', 'order']),
    input: billInput,
    payments,
  }),
  z.strictObject({ ...action('confirm'), ...ref, kind: sale, payments }),
  z.strictObject({
    ...action('replace'),
    ...ref,
    kind: sale,
    input: billInput,
    reason: name,
  }),
  z.strictObject({
    ...action('void'),
    ...ref,
    reason: name,
    refund: name.optional(),
  }),
  z.strictObject({
    ...action('return'),
    ...ref,
    index: version,
    pieces: z.int().positive(),
    reason: name,
    refund: name.optional(),
  }),
  z.strictObject({
    ...action('dispatch'),
    ...ref,
    carrier: name,
    tracking: name,
    delivered: z.boolean(),
  }),
  z.strictObject({
    ...action('receive'),
    customer: id,
    method: name,
    amount: positive,
    bill: id.optional(),
    advance: z.boolean().default(false),
  }),
  z.strictObject({
    ...action('writeOff'),
    ...ref,
    reason: name,
    amount: positive,
  }),
  z.strictObject({
    ...action('kachhaCode'),
    code: z.string().regex(/^[0-9]{4,8}$/),
    minutes: z.int().min(1).max(120),
  }),
  z.strictObject({
    ...action('unlock'),
    code: z.string().regex(/^[0-9]{4,8}$/),
  }),
  z.strictObject({
    ...action('debit'),
    customer: id,
    reason: name,
    amount: positive,
  }),
  // Moving in from Vyapar, Busy or Tally: customers and suppliers, with
  // customers' opening balances (positive when the customer owes the shop).
  z.strictObject({
    ...action('importParties'),
    rows: z
      .array(
        z.strictObject({
          type: z.enum(['customer', 'supplier']),
          ...party,
          code: customerCode.default(''),
          opening: z.int().min(-99999999999).max(99999999999).default(0),
        }),
      )
      .min(1)
      .max(1000),
  }),
  // Void up to 25 open estimates at once with one reason. They leave every
  // list and total but stay in the records and in the owner's kachha log.
  z.strictObject({
    ...action('archive'),
    estimates: z.array(z.strictObject(ref)).min(1).max(25),
    reason: name,
  }),
  // Carry on the old software's numbering: the next number for one series.
  z.strictObject({
    ...action('seriesStart'),
    kind: z.enum(['estimate', 'cash', 'gst', 'order']),
    counter: name.regex(/^[\p{L}\p{N} _-]{1,24}$/u),
    next: z.int().min(2).max(999999),
  }),
]);
export type BillingCommand = z.infer<typeof billingCommand>;
