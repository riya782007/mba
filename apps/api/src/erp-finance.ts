import type { ErpCommand } from '@mba/contracts';
import {
  ErpError,
  journal as balanced,
  mulDiv,
  normaliseInvoiceNo,
  rateFor,
  splitTax,
  UNIT,
} from '@mba/erp-core';
import { sql } from 'drizzle-orm';
import { v7 } from 'uuid';

import { fail } from './billing-book';
import { purchaseRules } from './erp-gst-rates';
import type { Ctx } from './erp-stock';

// ERP E2 finance. Every posting goes through post(): balanced (checked here and
// again by a deferred database trigger), inside an open finance period, and at
// most once per source document.

type Cmd<A extends ErpCommand['action']> = Extract<ErpCommand, { action: A }>;
async function rows<T extends Record<string, unknown>>(
  c: Ctx,
  q: ReturnType<typeof sql>,
) {
  return (await c.tx.execute<T>(q)).rows as T[];
}
const conflict = (code: string): never => fail(code, 409);

// Default chart of accounts (Indian retail). System keys are what posting rules use.
export const CHART: [
  string,
  string,
  'asset' | 'liability' | 'equity' | 'income' | 'expense',
  string | null,
  boolean?,
][] = [
  ['1100', 'Cash in hand', 'asset', 'CASH', true],
  ['1110', 'Bank', 'asset', 'BANK', true],
  ['1120', 'Card and UPI settlements due', 'asset', 'CARD_UPI_CLEARING'],
  ['1400', 'Customer receivables', 'asset', 'CUSTOMER_RECEIVABLE'],
  ['1200', 'Inventory', 'asset', 'INVENTORY'],
  ['1210', 'Goods in transit', 'asset', 'GOODS_IN_TRANSIT'],
  ['1220', 'Material at job workers', 'asset', 'WIP_AT_JOBBER'],
  ['1300', 'Input CGST', 'asset', 'GST_IN_CGST'],
  ['1301', 'Input SGST', 'asset', 'GST_IN_SGST'],
  ['1302', 'Input IGST', 'asset', 'GST_IN_IGST'],
  ['2100', 'Accounts payable (vendors)', 'liability', 'ACCOUNTS_PAYABLE'],
  ['2110', 'Goods received not invoiced', 'liability', 'GRNI'],
  ['2200', 'TDS payable', 'liability', 'TDS_PAYABLE'],
  ['2300', 'Output CGST', 'liability', 'GST_OUT_CGST'],
  ['2301', 'Output SGST', 'liability', 'GST_OUT_SGST'],
  ['2302', 'Output IGST', 'liability', 'GST_OUT_IGST'],
  ['2400', 'Gift vouchers outstanding', 'liability', 'GIFT_VOUCHERS'],
  ['2410', 'Loyalty points outstanding', 'liability', 'LOYALTY_POINTS'],
  ['3000', "Owner's capital", 'equity', 'CAPITAL'],
  ['3100', 'Retained earnings', 'equity', 'RETAINED_EARNINGS'],
  // E13: opening stock lands here; the accountant moves it into capital.
  ['3200', 'Opening balance', 'equity', 'OPENING_BALANCE'],
  ['4000', 'Sales', 'income', 'SALES'],
  ['5000', 'Cost of goods sold', 'expense', 'COGS'],
  ['5100', 'Purchase price variance', 'expense', 'PURCHASE_PRICE_VARIANCE'],
  ['5200', 'Stock shortage and damage', 'expense', 'STOCK_SHORTAGE'],
  ['5210', 'Production wastage', 'expense', 'PRODUCTION_WASTAGE'],
  ['5300', 'Store petty expenses', 'expense', 'PETTY_CASH'],
  ['5400', 'Loyalty points cost', 'expense', 'LOYALTY_EXPENSE'],
  ['5600', 'Card and UPI charges (MDR)', 'expense', 'PAYMENT_CHARGES'],
  ['5900', 'Rounding off', 'expense', 'ROUND_OFF'],
  ['5910', 'Cash short and excess', 'expense', 'CASH_SHORT_EXCESS'],
];
// Sub-ledger accounts only documents may post to, so the stock book and the
// vendor ledger always agree with the general ledger.
const PROTECTED = new Set([
  'INVENTORY',
  'GOODS_IN_TRANSIT',
  'GRNI',
  'ACCOUNTS_PAYABLE',
  'CUSTOMER_RECEIVABLE',
  'WIP_AT_JOBBER',
  'RETAINED_EARNINGS',
  'LOYALTY_POINTS',
]);

type Key = string;
interface PostLine {
  key?: Key;
  account?: string;
  debit: number;
  credit: number;
  vendor?: string | null;
  customer?: string | null;
  site?: string | null;
}

async function keys(c: Ctx, fill = true): Promise<Map<string, string>> {
  const found = await rows<{ key: string; id: string }>(
    c,
    sql`select system_key key,id from erp_account where system_key is not null`,
  );
  const map = new Map(found.map((r) => [r.key, r.id]));
  // Accounts added by later modules (e.g. POS) appear for shops that switched
  // finance on earlier.
  if (fill && map.size && CHART.some(([, , , key]) => key && !map.has(key))) {
    await seed(c);
    return keys(c, false);
  }
  return map;
}

export async function seed(c: Ctx) {
  for (const [code, name, kind, key, cash] of CHART)
    await c.tx.execute(
      sql`insert into erp_account(id,org_id,created_by,updated_by,code,name,kind,system_key,is_cash)values(${v7()},${c.org},${c.user},${c.user},${code},${name},${kind},${key},${cash ?? false}) on conflict do nothing`,
    );
}

export async function financeReady(c: Ctx) {
  return (await keys(c)).size > 0;
}

async function financeOpen(c: Ctx, unit: string, date: string) {
  try {
    await c.tx.execute(
      sql`select erp_assert_period_open(${unit}::uuid,'finance',${date}::date)`,
    );
  } catch (e) {
    if (
      (e instanceof Error ? (e.cause as Error | undefined)?.message : '') ===
      'PERIOD_LOCKED'
    )
      fail('FINANCE_PERIOD_LOCKED', 409);
    throw e;
  }
}

async function docNo(c: Ctx, unit: string, type: string, date: string) {
  try {
    return (
      await rows<{ n: string }>(
        c,
        sql`select erp_next_doc_no(${unit}::uuid,${type},${date}::date) n`,
      )
    )[0]?.n as string;
  } catch (e) {
    const m = e instanceof Error ? (e.cause as Error | undefined)?.message : '';
    if (m === 'NO_NUMBER_SERIES' || m === 'NUMBER_SERIES_EXHAUSTED')
      fail(m, 409);
    throw e;
  }
}

export async function post(
  c: Ctx,
  j: {
    unit: string;
    date: string;
    source:
      | 'grc'
      | 'transfer_out'
      | 'transfer_in'
      | 'purchase_invoice'
      | 'payment'
      | 'manual'
      | 'reversal'
      | 'pos_bill'
      | 'petty_cash'
      | 'day_end'
      | 'deficit'
      | 'challan'
      | 'sales_invoice'
      | 'sales_return'
      | 'receipt'
      | 'job_issue'
      | 'job_receipt'
      | 'job_return'
      | 'job_close'
      | 'debit_note'
      | 'bank'
      | 'year_close'
      | 'voucher_sale'
      | 'opening'
      | 'sis_sale'
      | 'stock_count'
      | 'loyalty'
      | 'settlement';
    sourceId: string | null;
    reference: string;
    narration?: string;
    reverses?: string;
    lines: PostLine[];
  },
) {
  const map = await keys(c);
  if (!map.size) fail('FINANCE_NOT_SET_UP', 409);
  const lines = j.lines
    .filter((l) => l.debit || l.credit)
    .map((l) => {
      const account = l.account ?? map.get(l.key as Key);
      if (!account) fail('ACCOUNT_MISSING');
      return { ...l, account: account as string };
    });
  // A document that moved no money (an even exchange of the same item at
  // the same cost) has nothing to post.
  if (!lines.length) return null;
  try {
    balanced(
      lines.map((l) => ({
        account: l.account,
        debit: l.debit,
        credit: l.credit,
      })),
    );
  } catch (e) {
    if (e instanceof ErpError) fail(e.code);
    throw e;
  }
  await financeOpen(c, j.unit, j.date);
  const id = v7();
  const made = await c.tx.execute(
    sql`insert into erp_journal(id,org_id,created_by,ou_id,on_date,source_type,source_id,reference,narration,reverses)values(${id},${c.org},${c.user},${j.unit},${j.date},${j.source},${j.sourceId},${j.reference.slice(0, 40)},${j.narration ?? null},${j.reverses ?? null}) on conflict (org_id,source_type,source_id) where source_id is not null do nothing`,
  );
  if (!made.rowCount) return null; // already posted: retries and backfills are no-ops
  let n = 0;
  for (const l of lines)
    await c.tx.execute(
      sql`insert into erp_journal_line(id,org_id,journal_id,line_no,account_id,debit,credit,vendor_id,customer_id,site_id)values(${v7()},${c.org},${id},${++n},${l.account},${l.debit},${l.credit},${l.vendor ?? null},${l.customer ?? null},${l.site ?? null})`,
    );
  return id;
}

export const dr = (
  key: Key,
  v: number,
  extra: Partial<PostLine> = {},
): PostLine => ({
  key,
  debit: v,
  credit: 0,
  ...extra,
});
export const cr = (
  key: Key,
  v: number,
  extra: Partial<PostLine> = {},
): PostLine => ({
  key,
  debit: 0,
  credit: v,
  ...extra,
});
// Signed amount on one account: positive debits, negative credits.
export const signed = (key: Key, v: number, extra: Partial<PostLine> = {}) =>
  v >= 0 ? dr(key, v, extra) : cr(key, -v, extra);

// ---- Outbox: post journals for stock documents (now, or later on setup) -------

type Event = {
  id: string;
  event: string;
  doc: string;
  payload: Record<string, unknown>;
};

async function postEvent(c: Ctx, e: Event) {
  const p = e.payload as Record<string, string | number>;
  if (e.event === 'grc.posted') {
    const g = (
      await rows<{ no: string }>(
        c,
        sql`select doc_no no from erp_grc where id=${e.doc}`,
      )
    )[0];
    const value = Number(p.value);
    if (value)
      await post(c, {
        unit: String(p.unit),
        date: String(p.date),
        source: 'grc',
        sourceId: e.doc,
        reference: g?.no ?? 'GRC',
        narration: 'Goods received',
        lines: [
          dr('INVENTORY', value, { site: String(p.site) }),
          cr('GRNI', value, { vendor: String(p.vendor) }),
        ],
      });
    return true;
  }
  // E16: a stock count's shortage and excess against Stock shortage and
  // damage, at the store or warehouse counted.
  if (e.event === 'count.posted') {
    const site = { site: String(p.site) };
    const short = Number(p.short),
      excess = Number(p.excess);
    if (short || excess)
      await post(c, {
        unit: String(p.unit),
        date: String(p.date),
        source: 'stock_count',
        sourceId: e.doc,
        reference: 'COUNT ' + String(p.date),
        narration: 'Stock count difference',
        lines: [
          dr('STOCK_SHORTAGE', short, site),
          cr('INVENTORY', short, site),
          dr('INVENTORY', excess, site),
          cr('STOCK_SHORTAGE', excess, site),
        ],
      });
    return true;
  }
  if (e.event === 'opening.posted') {
    const value = Number(p.value);
    if (value)
      await post(c, {
        unit: String(p.unit),
        date: String(p.date),
        source: 'opening',
        sourceId: e.doc,
        reference: 'OPENING',
        narration: 'Opening stock',
        lines: [
          dr('INVENTORY', value, { site: String(p.site) }),
          cr('OPENING_BALANCE', value),
        ],
      });
    return true;
  }
  if (e.event === 'sis.posted') {
    const cost = Number(p.cost);
    if (cost)
      await post(c, {
        unit: String(p.unit),
        date: String(p.date),
        source: 'sis_sale',
        sourceId: e.doc,
        reference: String(p.no),
        narration: 'Shop-in-shop sales report',
        lines: [
          dr('COGS', cost, { site: String(p.site) }),
          cr('INVENTORY', cost, { site: String(p.site) }),
        ],
      });
    return true;
  }
  if (e.event === 'transfer.sent') {
    const t = (
      await rows<{ no: string }>(
        c,
        sql`select doc_no no from erp_transfer where id=${e.doc}`,
      )
    )[0];
    const value = Number(p.value);
    if (value)
      await post(c, {
        unit: String(p.unit),
        date: String(p.date),
        source: 'transfer_out',
        sourceId: e.doc,
        reference: t?.no ?? 'TRANSFER',
        narration: 'Stock sent to another store',
        lines: [
          dr('GOODS_IN_TRANSIT', value, { site: String(p.to) }),
          cr('INVENTORY', value, { site: String(p.from) }),
        ],
      });
    return true;
  }
  if (e.event === 'transfer.received') {
    const t = (
      await rows<{ no: string; value: string }>(
        c,
        sql`select received_no no,value from erp_transfer where id=${e.doc}`,
      )
    )[0];
    const sent = Number(t?.value ?? 0),
      short = Number(p.shortageValue);
    if (sent)
      await post(c, {
        unit: String(p.unit),
        date: String(p.date),
        source: 'transfer_in',
        sourceId: e.doc,
        reference: t?.no ?? 'TRANSFER',
        narration: short ? 'Stock received with shortage' : 'Stock received',
        lines: [
          dr('INVENTORY', sent - short, { site: String(p.site) }),
          dr('STOCK_SHORTAGE', short, { site: String(p.site) }),
          cr('GOODS_IN_TRANSIT', sent, { site: String(p.site) }),
        ],
      });
    return true;
  }
  if (e.event === 'bill.posted') {
    const b = (
      await rows<Record<string, string>>(
        c,
        sql`select doc_no no,site_id site,taxable,cgst,sgst,igst,round_off,cost,customer_phone phone from erp_bill where id=${e.doc}`,
      )
    )[0];
    if (!b) return false;
    const site = { site: b.site };
    const tenders = await rows<{ mode: string; amount: string }>(
      c,
      sql`select mode,sum(amount) amount from erp_bill_tender where bill_id=${e.doc} group by mode`,
    );
    const tenderKey: Record<string, Key> = {
      cash: 'CASH',
      card: 'CARD_UPI_CLEARING',
      upi: 'CARD_UPI_CLEARING',
      wallet: 'CARD_UPI_CLEARING',
      gift_voucher: 'GIFT_VOUCHERS',
      credit: 'CUSTOMER_RECEIVABLE',
      loyalty: 'LOYALTY_POINTS',
    };
    await post(c, {
      unit: String(p.unit),
      date: String(p.date),
      source: 'pos_bill',
      sourceId: e.doc,
      reference: b.no as string,
      narration: 'Store bill',
      lines: [
        ...tenders.map((t) =>
          signed(tenderKey[t.mode] as Key, Number(t.amount), site),
        ),
        signed('SALES', -Number(b.taxable), site),
        signed('GST_OUT_CGST', -Number(b.cgst), site),
        signed('GST_OUT_SGST', -Number(b.sgst), site),
        signed('GST_OUT_IGST', -Number(b.igst), site),
        signed('ROUND_OFF', -Number(b.round_off), site),
        signed('COGS', Number(b.cost), site),
        signed('INVENTORY', -Number(b.cost), site),
      ],
    });
    return true;
  }
  if (e.event === 'deficit.settled') {
    const cost = Number(p.cost);
    if (cost)
      await post(c, {
        unit: String(p.unit),
        date: String(p.date),
        source: 'deficit',
        sourceId: e.doc,
        reference: 'NEG-STOCK',
        narration: 'Cost of stock sold before it arrived',
        lines: [
          dr('COGS', cost, { site: String(p.site) }),
          cr('INVENTORY', cost, { site: String(p.site) }),
        ],
      });
    return true;
  }
  if (e.event === 'petty.posted') {
    await post(c, {
      unit: String(p.unit),
      date: String(p.date),
      source: 'petty_cash',
      sourceId: e.doc,
      reference: 'PETTY',
      narration: String(p.head).slice(0, 200),
      lines: [
        dr('PETTY_CASH', Number(p.amount), { site: String(p.site) }),
        cr('CASH', Number(p.amount), { site: String(p.site) }),
      ],
    });
    return true;
  }
  if (e.event === 'day.opened') {
    const site = { site: String(p.site) },
      moved = Number(p.moved);
    if (moved)
      await post(c, {
        unit: String(p.unit),
        date: String(p.date),
        source: 'day_end',
        sourceId: e.doc,
        reference: 'DAY-OPEN',
        narration: 'Store day open: float into the drawer',
        lines: [signed('CASH', moved, site), signed('BANK', -moved, site)],
      });
    return true;
  }
  if (e.event === 'day.closed') {
    const site = { site: String(p.site) };
    const deposited = Number(p.deposited),
      variance = Number(p.variance);
    if (deposited || variance)
      await post(c, {
        unit: String(p.unit),
        date: String(p.date),
        source: 'day_end',
        sourceId: e.doc,
        reference: 'DAY-END',
        narration: 'Store day end: cash to bank',
        lines: [
          dr('BANK', deposited, site),
          cr('CASH', deposited, site),
          // Shortage: expense; excess: income on the same account.
          signed('CASH', variance, site),
          signed('CASH_SHORT_EXCESS', -variance, site),
        ],
      });
    return true;
  }
  if (e.event === 'challan.posted') {
    const cost = Number(p.cost);
    if (cost)
      await post(c, {
        unit: String(p.unit),
        date: String(p.date),
        source: 'challan',
        sourceId: e.doc,
        reference: String(p.no),
        narration: 'Goods dispatched to customer',
        lines: [
          dr('COGS', cost, { site: String(p.site) }),
          cr('INVENTORY', cost, { site: String(p.site) }),
        ],
      });
    return true;
  }
  if (e.event === 'invoice.posted') {
    const i = (
      await rows<Record<string, string>>(
        c,
        sql`select doc_no no,customer_id customer,taxable,cgst,sgst,igst,round_off,total from erp_sales_invoice where id=${e.doc}`,
      )
    )[0];
    if (!i) return false;
    await post(c, {
      unit: String(p.unit),
      date: String(p.date),
      source: 'sales_invoice',
      sourceId: e.doc,
      reference: i.no as string,
      narration: 'Sales invoice',
      lines: [
        dr('CUSTOMER_RECEIVABLE', Number(i.total), { customer: i.customer }),
        cr('SALES', Number(i.taxable)),
        cr('GST_OUT_CGST', Number(i.cgst)),
        cr('GST_OUT_SGST', Number(i.sgst)),
        cr('GST_OUT_IGST', Number(i.igst)),
        signed('ROUND_OFF', -Number(i.round_off)),
      ],
    });
    return true;
  }
  if (e.event === 'return.posted') {
    const r = (
      await rows<Record<string, string>>(
        c,
        sql`select doc_no no,customer_id customer,site_id site,taxable,cgst,sgst,igst,total,cost from erp_sales_return where id=${e.doc}`,
      )
    )[0];
    if (!r) return false;
    await post(c, {
      unit: String(p.unit),
      date: String(p.date),
      source: 'sales_return',
      sourceId: e.doc,
      reference: r.no as string,
      narration: 'Credit note for goods returned',
      lines: [
        dr('SALES', Number(r.taxable)),
        dr('GST_OUT_CGST', Number(r.cgst)),
        dr('GST_OUT_SGST', Number(r.sgst)),
        dr('GST_OUT_IGST', Number(r.igst)),
        cr('CUSTOMER_RECEIVABLE', Number(r.total), { customer: r.customer }),
        dr('INVENTORY', Number(r.cost), { site: r.site ?? null }),
        cr('COGS', Number(r.cost), { site: r.site ?? null }),
      ],
    });
    return true;
  }
  // Points earned are a cost of the sale and a debt to the customer until
  // used; points taken back on a return or past their date undo that.
  if (e.event === 'loyalty.posted' || e.event === 'loyalty.expired') {
    const site = p.site ? { site: String(p.site) } : {};
    const net =
      e.event === 'loyalty.posted'
        ? Number(p.earned) - Number(p.reversed)
        : -Number(p.value);
    if (net)
      await post(c, {
        unit: String(p.unit),
        date: String(p.date),
        source: 'loyalty',
        sourceId: e.doc,
        reference: e.event === 'loyalty.posted' ? 'POINTS' : 'POINTS-EXPIRY',
        narration:
          e.event === 'loyalty.posted'
            ? 'Loyalty points earned and taken back'
            : 'Loyalty points expired',
        lines: [
          signed('LOYALTY_EXPENSE', net, site),
          signed('LOYALTY_POINTS', -net, site),
        ],
      });
    return true;
  }
  if (e.event === 'voucher.sold') {
    const v = Number(p.value),
      site = { site: String(p.site) };
    await post(c, {
      unit: String(p.unit),
      date: String(p.date),
      source: 'voucher_sale',
      sourceId: e.doc,
      reference: String(p.code),
      narration: 'Gift voucher sold',
      lines: [
        dr(p.mode === 'cash' ? 'CASH' : 'CARD_UPI_CLEARING', v, site),
        cr('GIFT_VOUCHERS', v, site),
      ],
    });
    return true;
  }
  if (e.event.startsWith('job.')) {
    const site = { site: String(p.site) };
    const v = Number(p.value ?? 0),
      charges = Number(p.charges ?? 0);
    const kind = e.event.slice(4);
    const lines =
      kind === 'issued'
        ? [dr('WIP_AT_JOBBER', v), cr('INVENTORY', v, site)]
        : kind === 'returned'
          ? [dr('INVENTORY', v, site), cr('WIP_AT_JOBBER', v)]
          : kind === 'received'
            ? [
                dr('INVENTORY', v + charges, site),
                cr('WIP_AT_JOBBER', v),
                cr('ACCOUNTS_PAYABLE', charges, { vendor: String(p.jobber) }),
              ]
            : [dr('PRODUCTION_WASTAGE', v, site), cr('WIP_AT_JOBBER', v)];
    if (v || charges)
      await post(c, {
        unit: String(p.unit),
        date: String(p.date),
        source: (
          {
            issued: 'job_issue',
            returned: 'job_return',
            received: 'job_receipt',
            closed: 'job_close',
          } as const
        )[kind as 'issued'],
        sourceId: e.doc,
        reference: String(p.no),
        narration: {
          issued: 'Material issued to job worker',
          returned: 'Material back from job worker',
          received: 'Finished goods from job worker',
          closed: 'Job closed: material not returned written off',
        }[kind as 'issued'],
        lines,
      });
    return true;
  }
  return false; // unknown events wait for the module that understands them
}

// Posts every pending stock event in order. Called after each write, and on setup
// to post everything that happened before finance was switched on.
export async function drain(c: Ctx) {
  if (!(await financeReady(c))) return 0;
  const pending = await rows<Event>(
    c,
    sql`select id,event,doc_id doc,payload from erp_outbox where processed_at is null order by created_at,id for update skip locked`,
  );
  let done = 0;
  for (const e of pending)
    if (await postEvent(c, e)) {
      await c.tx.execute(
        sql`update erp_outbox set processed_at=now() where id=${e.id}`,
      );
      done++;
    }
  return done;
}

export async function setup(c: Ctx) {
  if (c.role !== 'owner') fail('OWNER_ONLY', 403);
  await seed(c);
  return { accounts: CHART.length, posted: await drain(c) };
}

// ---- Chart of accounts ------------------------------------------------------

export async function account(c: Ctx, x: Cmd<'account'>) {
  if (!x.id) {
    const id = v7();
    await c.tx.execute(
      sql`insert into erp_account(id,org_id,created_by,updated_by,code,name,kind,is_cash,active)values(${id},${c.org},${c.user},${c.user},${x.code},${x.name},${x.kind},${x.isCash},${x.active})`,
    );
    return { id };
  }
  const now = (
    await rows<{ code: string; kind: string; key: string | null }>(
      c,
      sql`select code,kind,system_key key from erp_account where id=${x.id}`,
    )
  )[0];
  if (!now) fail('NOT_FOUND', 404);
  if (now.code !== x.code || now.kind !== x.kind) fail('IMMUTABLE_FIELD');
  if (now.key && !x.active) fail('SYSTEM_ACCOUNT_LOCKED');
  const done = await c.tx.execute(
    sql`update erp_account set name=${x.name},is_cash=${x.isCash},active=${x.active},version=version+1,updated_at=now(),updated_by=${c.user} where id=${x.id} and version=${x.version ?? 0}`,
  );
  if (!done.rowCount) conflict('VERSION_CONFLICT');
  return { id: x.id };
}

// ---- Purchase invoice ---------------------------------------------------------

export async function uninvoiced(c: Ctx, x: Cmd<'uninvoiced'>) {
  return {
    grcs: await rows(
      c,
      sql`select g.id,g.doc_no "docNo",g.doc_date::text date,g.value::text value,g.vendor_ref "vendorRef",(select json_agg(json_build_object('id',l.id,'sku',i.sku,'hsn',s.hsn,'qty',l.qty,'rate',l.rate,'value',l.value) order by l.line_no) from erp_grc_line l join erp_item i on i.id=l.item_id join erp_style s on s.id=i.style_id where l.grc_id=g.id) lines from erp_grc g where g.vendor_id=${x.vendor} and g.invoice_id is null order by g.doc_date,g.doc_no`,
    ),
  };
}

export async function invoice(c: Ctx, x: Cmd<'invoice'>) {
  if (!(await financeReady(c))) fail('FINANCE_NOT_SET_UP', 409);
  if (x.date < x.vendorInvoiceDate) fail('INVOICE_BEFORE_VENDOR_BILL');
  if (x.tdsBp && !x.tdsSection) fail('TDS_SECTION_REQUIRED');
  const vendor = (
    await rows<{
      state: string;
      gstin: string | null;
      days: number;
      active: boolean;
    }>(
      c,
      sql`select state_code state,gstin,payment_days days,active from erp_vendor where id=${x.vendor}`,
    )
  )[0];
  if (!vendor) fail('VENDOR_NOT_FOUND', 404);
  const unit = (
    await rows<{ state: string }>(
      c,
      sql`select state_code state from erp_org_unit where id=${x.unit}`,
    )
  )[0];
  if (!unit) fail('UNIT_NOT_FOUND', 404);
  const key = normaliseInvoiceNo(x.vendorInvoiceNo).full;
  const dup = await rows(
    c,
    sql`select 1 from erp_purchase_invoice where vendor_id=${x.vendor} and vendor_invoice_key=${key} and vendor_fiscal_year=erp_fiscal_year(${x.vendorInvoiceDate}::date)`,
  );
  if (dup.length) conflict('VENDOR_BILL_ALREADY_BOOKED');
  if (new Set(x.grcs).size !== x.grcs.length) fail('DUPLICATE_GRC');
  const grcs = await rows<{
    id: string;
    vendor: string;
    unit: string;
    invoiced: string | null;
    date: string;
  }>(
    c,
    sql`select id,vendor_id vendor,ou_id unit,invoice_id invoiced,doc_date::text date from erp_grc where id in (${sql.join(
      x.grcs.map((g) => sql`${g}::uuid`),
      sql`,`,
    )}) for update`,
  );
  if (grcs.length !== x.grcs.length) fail('GRC_NOT_FOUND', 404);
  for (const g of grcs) {
    if (g.vendor !== x.vendor || g.unit !== x.unit) fail('GRC_MISMATCH');
    if (g.invoiced) conflict('GRC_ALREADY_INVOICED');
    if (g.date > x.date) fail('INVOICE_BEFORE_RECEIPT');
  }
  const lines = await rows<{
    id: string;
    qty: string;
    rate: string;
    value: string;
    hsn: string;
  }>(
    c,
    sql`select l.id,l.qty,l.rate,l.value,s.hsn from erp_grc_line l join erp_item i on i.id=l.item_id join erp_style s on s.id=i.style_id where l.grc_id in (${sql.join(
      x.grcs.map((g) => sql`${g}::uuid`),
      sql`,`,
    )})`,
  );
  const overrides = new Map(x.lines.map((l) => [l.grcLine, l]));
  for (const id of overrides.keys())
    if (!lines.some((l) => l.id === id)) fail('LINE_NOT_ON_GRC');
  let grni = 0,
    taxable = 0,
    cgst = 0,
    sgst = 0,
    igst = 0;
  const billed: {
    grcLine: string;
    qty: number;
    rate: number;
    taxable: number;
    bp: number;
    cgst: number;
    sgst: number;
    igst: number;
  }[] = [];
  const taxRules = await purchaseRules(c);
  for (const l of lines) {
    const o = overrides.get(l.id);
    const rate = o?.rate ?? Number(l.rate);
    const value = mulDiv(Number(l.qty), rate, UNIT);
    let bp = o?.taxBp;
    if (bp === undefined) {
      if (!vendor.gstin) bp = 0;
      else
        try {
          bp = rateFor(l.hsn, rate, x.vendorInvoiceDate, taxRules);
        } catch {
          fail('TAX_RATE_REQUIRED');
        }
    }
    // An unregistered supplier cannot charge GST on its bill.
    if (!vendor.gstin && bp) fail('UNREGISTERED_VENDOR_CANNOT_CHARGE_GST');
    const t = splitTax(value, bp as number, vendor.state, unit.state);
    billed.push({
      grcLine: l.id,
      qty: Number(l.qty),
      rate,
      taxable: value,
      bp: bp as number,
      ...t,
    });
    grni += Number(l.value);
    taxable += value;
    cgst += t.cgst;
    sgst += t.sgst;
    igst += t.igst;
  }
  const tds = mulDiv(taxable, x.tdsBp, 10_000);
  const payable = taxable + cgst + sgst + igst - tds;
  const due = new Date(
    Date.parse(x.vendorInvoiceDate) + vendor.days * 86_400_000,
  )
    .toISOString()
    .slice(0, 10);
  const id = v7(),
    no = await docNo(c, x.unit, 'purchase_invoice', x.date);
  await c.tx.execute(
    sql`insert into erp_purchase_invoice(id,org_id,created_by,ou_id,vendor_id,doc_no,doc_date,vendor_invoice_no,vendor_invoice_key,vendor_invoice_date,grni,taxable,cgst,sgst,igst,tds,tds_section,payable,due_date)values(${id},${c.org},${c.user},${x.unit},${x.vendor},${no},${x.date},${x.vendorInvoiceNo},${key},${x.vendorInvoiceDate},${grni},${taxable},${cgst},${sgst},${igst},${tds},${x.tdsSection ?? null},${payable},${due})`,
  );
  // Billed lines are kept so goods can later go back on a debit note.
  for (const b of billed)
    await c.tx.execute(
      sql`insert into erp_purchase_invoice_line(id,org_id,invoice_id,grc_line_id,qty,rate,taxable,tax_bp,cgst,sgst,igst)values(${v7()},${c.org},${id},${b.grcLine},${b.qty},${b.rate},${b.taxable},${b.bp},${b.cgst},${b.sgst},${b.igst})`,
    );
  await c.tx.execute(
    sql`update erp_grc set invoice_id=${id} where id in (${sql.join(
      x.grcs.map((g) => sql`${g}::uuid`),
      sql`,`,
    )})`,
  );
  // Stock stays at receipt cost; a billed price different from the receipt goes
  // to purchase price variance, so the stock book always equals Inventory.
  await post(c, {
    unit: x.unit,
    date: x.date,
    source: 'purchase_invoice',
    sourceId: id,
    reference: no,
    narration: `Vendor bill ${x.vendorInvoiceNo}`,
    lines: [
      dr('GRNI', grni, { vendor: x.vendor }),
      signed('PURCHASE_PRICE_VARIANCE', taxable - grni),
      dr('GST_IN_CGST', cgst),
      dr('GST_IN_SGST', sgst),
      dr('GST_IN_IGST', igst),
      cr('TDS_PAYABLE', tds, { vendor: x.vendor }),
      cr('ACCOUNTS_PAYABLE', payable, { vendor: x.vendor }),
    ],
  });
  return {
    id,
    docNo: no,
    taxable,
    cgst,
    sgst,
    igst,
    tds,
    payable,
    variance: taxable - grni,
    due,
  };
}

// ---- Vendor payment -----------------------------------------------------------

export async function payment(c: Ctx, x: Cmd<'payment'>) {
  const acc = (
    await rows<{ cash: boolean; active: boolean; key: string | null }>(
      c,
      sql`select is_cash cash,active,system_key key from erp_account where id=${x.account}`,
    )
  )[0];
  if (!acc) fail('ACCOUNT_NOT_FOUND', 404);
  if (!acc.cash || !acc.active) fail('NOT_A_CASH_OR_BANK_ACCOUNT');
  if (x.mode === 'cash' && acc.key !== 'CASH')
    fail('CASH_MODE_NEEDS_CASH_ACCOUNT');
  const v = (
    await rows(c, sql`select 1 from erp_vendor where id=${x.vendor}`)
  )[0];
  if (!v) fail('VENDOR_NOT_FOUND', 404);
  const id = v7(),
    no = await docNo(c, x.unit, 'payment', x.date);
  await c.tx.execute(
    sql`insert into erp_payment(id,org_id,created_by,ou_id,vendor_id,account_id,doc_no,doc_date,amount,mode,reference)values(${id},${c.org},${c.user},${x.unit},${x.vendor},${x.account},${no},${x.date},${x.amount},${x.mode},${x.reference ?? null})`,
  );
  await post(c, {
    unit: x.unit,
    date: x.date,
    source: 'payment',
    sourceId: id,
    reference: no,
    narration: `Paid by ${x.mode.toUpperCase()}${x.reference ? ' ' + x.reference : ''}`,
    lines: [
      dr('ACCOUNTS_PAYABLE', x.amount, { vendor: x.vendor }),
      { account: x.account, debit: 0, credit: x.amount },
    ],
  });
  return { id, docNo: no };
}

// ---- Manual journal voucher and reversal ------------------------------------------

export async function manual(c: Ctx, x: Cmd<'journal'>) {
  const ids = [...new Set(x.lines.map((l) => l.account))];
  const accs = await rows<{ id: string; key: string | null; active: boolean }>(
    c,
    sql`select id,system_key key,active from erp_account where id in (${sql.join(
      ids.map((a) => sql`${a}::uuid`),
      sql`,`,
    )})`,
  );
  if (accs.length !== ids.length) fail('ACCOUNT_NOT_FOUND', 404);
  for (const a of accs) {
    if (!a.active) fail('ACCOUNT_INACTIVE');
    if (a.key && PROTECTED.has(a.key)) fail('SYSTEM_ACCOUNT_LOCKED');
  }
  for (const l of x.lines)
    if (l.debit > 0 === l.credit > 0) fail('LINE_BOTH_OR_NEITHER_SIDE');
  const no = await docNo(c, x.unit, 'journal', x.date);
  const id = await post(c, {
    unit: x.unit,
    date: x.date,
    source: 'manual',
    sourceId: null,
    reference: no,
    narration: x.narration,
    lines: x.lines.map((l) => ({
      account: l.account,
      debit: l.debit,
      credit: l.credit,
    })),
  });
  return { id, docNo: no };
}

export async function reverse(c: Ctx, x: Cmd<'reverse'>) {
  const j = (
    await rows<{
      unit: string;
      date: string;
      source: string;
      reference: string;
    }>(
      c,
      sql`select ou_id unit,on_date::text date,source_type source,reference from erp_journal where id=${x.journal}`,
    )
  )[0];
  if (!j) fail('NOT_FOUND', 404);
  // Document journals are corrected by their own documents (return, debit note).
  if (j.source !== 'manual') fail('ONLY_MANUAL_JOURNALS');
  if (x.date < j.date) fail('REVERSAL_BEFORE_ORIGINAL');
  const done = await rows(
    c,
    sql`select 1 from erp_journal where reverses=${x.journal}`,
  );
  if (done.length) conflict('ALREADY_REVERSED');
  const lines = await rows<{
    account: string;
    debit: string;
    credit: string;
    vendor: string | null;
    site: string | null;
  }>(
    c,
    sql`select account_id account,debit,credit,vendor_id vendor,site_id site from erp_journal_line where journal_id=${x.journal} order by line_no`,
  );
  const id = await post(c, {
    unit: j.unit,
    date: x.date,
    source: 'reversal',
    sourceId: x.journal,
    reference: 'REV ' + j.reference,
    narration: x.narration,
    reverses: x.journal,
    lines: lines.map((l) => ({
      account: l.account,
      debit: Number(l.credit),
      credit: Number(l.debit),
      vendor: l.vendor,
      site: l.site,
    })),
  });
  return { id };
}

// ---- Reports --------------------------------------------------------------------

export async function trial(c: Ctx, x: Cmd<'trial'>) {
  if (!(await financeReady(c))) fail('FINANCE_NOT_SET_UP', 409);
  const accounts = await rows<{
    id: string;
    code: string;
    name: string;
    kind: string;
    debit: string;
    credit: string;
  }>(
    c,
    sql`select a.id,a.code,a.name,a.kind,coalesce(sum(l.debit),0)::bigint::text debit,coalesce(sum(l.credit),0)::bigint::text credit from erp_account a left join erp_journal_line l on l.account_id=a.id left join erp_journal j on j.id=l.journal_id and (${x.unit ?? null}::uuid is null or j.ou_id=${x.unit ?? null}::uuid) and (${x.from ?? null}::date is null or j.on_date>=${x.from ?? null}::date) and (${x.to ?? null}::date is null or j.on_date<=${x.to ?? null}::date) where l.id is null or j.id is not null group by a.id order by a.code`,
  );
  const sum = (k: 'debit' | 'credit') =>
    accounts.reduce((a, r) => a + Number(r[k]), 0);
  const by = (kind: string) =>
    accounts
      .filter((a) => a.kind === kind)
      .reduce((s, a) => s + Number(a.debit) - Number(a.credit), 0);
  const income = -by('income'),
    expense = by('expense');
  return {
    accounts,
    debit: sum('debit'),
    credit: sum('credit'),
    profit: income - expense,
    assets: by('asset'),
    liabilities: -by('liability'),
    equity: -by('equity'),
  };
}

export async function ledger(c: Ctx, x: Cmd<'ledger'>) {
  if (!(await financeReady(c))) fail('FINANCE_NOT_SET_UP', 409);
  if (!x.account && !x.vendor && !x.customer)
    fail('ACCOUNT_OR_VENDOR_REQUIRED');
  const filter = sql`(${x.account ?? null}::uuid is null or l.account_id=${x.account ?? null}::uuid) and (${x.vendor ?? null}::uuid is null or (l.vendor_id=${x.vendor ?? null}::uuid and a.system_key='ACCOUNTS_PAYABLE')) and (${x.customer ?? null}::uuid is null or (l.customer_id=${x.customer ?? null}::uuid and a.system_key='CUSTOMER_RECEIVABLE')) and (${x.unit ?? null}::uuid is null or j.ou_id=${x.unit ?? null}::uuid)`;
  const opening = x.from
    ? Number(
        (
          await rows<{ v: string }>(
            c,
            sql`select coalesce(sum(l.debit-l.credit),0)::bigint::text v from erp_journal_line l join erp_journal j on j.id=l.journal_id join erp_account a on a.id=l.account_id where ${filter} and j.on_date<${x.from}::date`,
          )
        )[0]?.v ?? 0,
      )
    : 0;
  const lines = await rows<{
    date: string;
    reference: string;
    narration: string | null;
    debit: string;
    credit: string;
    balance: string;
    journal: string;
  }>(
    c,
    sql`select j.on_date::text date,j.reference,j.narration,l.debit::text debit,l.credit::text credit,(${opening}+sum(l.debit-l.credit) over (order by j.on_date,j.created_at,l.line_no))::bigint::text balance,j.id journal from erp_journal_line l join erp_journal j on j.id=l.journal_id join erp_account a on a.id=l.account_id where ${filter} and (${x.from ?? null}::date is null or j.on_date>=${x.from ?? null}::date) and (${x.to ?? null}::date is null or j.on_date<=${x.to ?? null}::date) order by j.on_date,j.created_at,l.line_no limit 2000`,
  );
  return { opening, lines };
}

export async function accounts(c: Ctx) {
  return {
    accounts: await rows(
      c,
      sql`select id,code,name,kind,system_key "systemKey",is_cash "isCash",active,version from erp_account order by code`,
    ),
  };
}
