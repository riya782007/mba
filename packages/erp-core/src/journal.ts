import { ErpError, int } from './units';

// Double-entry journals. Every business document (POS sale, GRC, purchase
// invoice, transfer, OMS order) posts through these builders, so a ledger can
// never hold an unbalanced voucher.

export interface JournalLine {
  account: string;
  debit: number;
  credit: number;
  memo?: string;
}

export function journal(lines: readonly JournalLine[]): JournalLine[] {
  const kept = lines.filter((l) => l.debit || l.credit);
  if (kept.length < 2) throw new ErpError('JOURNAL_TOO_SHORT');
  let dr = 0,
    cr = 0;
  for (const l of kept) {
    int(l.debit, 'debit');
    int(l.credit, 'credit');
    if (l.debit && l.credit)
      throw new ErpError('LINE_BOTH_SIDES', { account: l.account });
    if (!l.account) throw new ErpError('MISSING_ACCOUNT');
    dr += l.debit;
    cr += l.credit;
  }
  if (dr !== cr)
    throw new ErpError('JOURNAL_NOT_BALANCED', { debit: dr, credit: cr });
  return kept;
}

const dr = (account: string, amount: number, memo?: string): JournalLine => ({
  account,
  debit: amount,
  credit: 0,
  ...(memo ? { memo } : {}),
});
const cr = (account: string, amount: number, memo?: string): JournalLine => ({
  account,
  debit: 0,
  credit: amount,
  ...(memo ? { memo } : {}),
});

// Default chart codes; a shop's chart of accounts maps these to its own ledgers.
export const ACCOUNTS = {
  sales: 'SALES',
  outputCgst: 'GST_OUT_CGST',
  outputSgst: 'GST_OUT_SGST',
  outputIgst: 'GST_OUT_IGST',
  inputCgst: 'GST_IN_CGST',
  inputSgst: 'GST_IN_SGST',
  inputIgst: 'GST_IN_IGST',
  roundOff: 'ROUND_OFF',
  inventory: 'INVENTORY',
  cogs: 'COGS',
  grni: 'GOODS_RECEIVED_NOT_INVOICED',
  payables: 'ACCOUNTS_PAYABLE',
  tdsPayable: 'TDS_PAYABLE',
} as const;

export interface SaleDoc {
  taxable: number;
  cgst: number;
  sgst: number;
  igst: number;
  roundOff: number; // signed paise added to reach the billed total
  tenders: { account: string; amount: number }[]; // cash, UPI clearing, card clearing, customer AR
  cogs: number; // provisional FIFO cost of the goods sold
}

export function postSale(s: SaleDoc) {
  const total = s.taxable + s.cgst + s.sgst + s.igst + s.roundOff;
  const paid = s.tenders.reduce((a, t) => a + int(t.amount, 'tender'), 0);
  if (paid !== total)
    throw new ErpError('TENDERS_DO_NOT_MATCH_BILL', { total, paid });
  return journal([
    ...s.tenders.map((t) => dr(t.account, t.amount)),
    cr(ACCOUNTS.sales, s.taxable),
    cr(ACCOUNTS.outputCgst, s.cgst),
    cr(ACCOUNTS.outputSgst, s.sgst),
    cr(ACCOUNTS.outputIgst, s.igst),
    s.roundOff >= 0
      ? cr(ACCOUNTS.roundOff, s.roundOff)
      : dr(ACCOUNTS.roundOff, -s.roundOff),
    dr(ACCOUNTS.cogs, s.cogs),
    cr(ACCOUNTS.inventory, s.cogs),
  ]);
}

// GRC: stock in at landed cost against goods-received-not-invoiced.
export function postReceipt(landed: number) {
  return journal([dr(ACCOUNTS.inventory, landed), cr(ACCOUNTS.grni, landed)]);
}

// Purchase invoice: clears GRNI, books input tax credit, payable net of TDS.
// A rate difference between GRC and invoice goes to inventory (a later cost
// adjustment for the final COGS run).
export function postPurchaseInvoice(p: {
  grni: number;
  taxable: number;
  cgst: number;
  sgst: number;
  igst: number;
  tds: number;
}) {
  const payable = p.taxable + p.cgst + p.sgst + p.igst - p.tds;
  const rateDiff = p.taxable - p.grni;
  return journal([
    dr(ACCOUNTS.grni, p.grni),
    rateDiff >= 0
      ? dr(ACCOUNTS.inventory, rateDiff)
      : cr(ACCOUNTS.inventory, -rateDiff),
    dr(ACCOUNTS.inputCgst, p.cgst),
    dr(ACCOUNTS.inputSgst, p.sgst),
    dr(ACCOUNTS.inputIgst, p.igst),
    cr(ACCOUNTS.tdsPayable, p.tds),
    cr(ACCOUNTS.payables, payable),
  ]);
}

// Final COGS variance journal from the periodic restatement.
export function postCogsVariance(delta: number) {
  int(delta, 'delta', Number.MIN_SAFE_INTEGER);
  if (!delta) return [];
  return journal(
    delta > 0
      ? [
          dr(ACCOUNTS.cogs, delta, 'Final COGS'),
          cr(ACCOUNTS.inventory, delta, 'Final COGS'),
        ]
      : [
          dr(ACCOUNTS.inventory, -delta, 'Final COGS'),
          cr(ACCOUNTS.cogs, -delta, 'Final COGS'),
        ],
  );
}
