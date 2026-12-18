import type { ErpCommand } from '@mba/contracts';
import { mulDiv, returnShare } from '@mba/erp-core';
import { sql } from 'drizzle-orm';
import { v7 } from 'uuid';

import { fail } from './billing-book';
import { cr, dr, financeReady, post, signed } from './erp-finance';
import { type Ctx, docNo, guard, issue, periodOpen, rows } from './erp-stock';

// ERP E8 books: debit notes for goods sent back to a vendor, bank statement
// import and reconciliation (auto and manual matching, booking bank charges
// and interest), the bank reconciliation statement, and year-end closing.

type Cmd<A extends ErpCommand['action']> = Extract<ErpCommand, { action: A }>;
const LOCKED = new Set([
  'INVENTORY',
  'GOODS_IN_TRANSIT',
  'GRNI',
  'ACCOUNTS_PAYABLE',
  'CUSTOMER_RECEIVABLE',
  'WIP_AT_JOBBER',
  'RETAINED_EARNINGS',
]);

async function ready(c: Ctx) {
  if (!(await financeReady(c))) fail('FINANCE_NOT_SET_UP', 409);
}

// ---- Debit notes (purchase returns) ------------------------------------------------

export async function billLines(c: Ctx, x: Cmd<'billLines'>) {
  return {
    lines: await rows(
      c.tx,
      sql`select l.id,i.sku,l.qty,l.rate,l.taxable,l.tax_bp "taxBp",coalesce((select sum(d.qty) from erp_debit_note_line d where d.invoice_line_id=l.id),0) returned from erp_purchase_invoice_line l join erp_grc_line g on g.id=l.grc_line_id join erp_item i on i.id=g.item_id where l.invoice_id=${x.invoice} order by i.sku`,
    ),
  };
}

export async function purchaseBills(c: Ctx) {
  return {
    bills: await rows(
      c.tx,
      sql`select p.id,p.doc_no "docNo",p.doc_date::text date,p.vendor_invoice_no "vendorNo",v.name vendor,p.taxable+p.cgst+p.sgst+p.igst total,(select coalesce(sum(total),0) from erp_debit_note d where d.invoice_id=p.id) returned from erp_purchase_invoice p join erp_vendor v on v.id=p.vendor_id where exists(select 1 from erp_purchase_invoice_line l where l.invoice_id=p.id) order by p.doc_date desc limit 100`,
    ),
  };
}

const KEYS = ['taxable', 'cgst', 'sgst', 'igst'] as const;

export async function purchaseReturn(c: Ctx, x: Cmd<'purchaseReturn'>) {
  await ready(c);
  await c.tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(${'erp-pinv:' + x.invoice},0))`,
  );
  const inv = (
    await rows<{
      ou: string;
      vendor: string;
      date: string;
      taxable: string;
      tds: string;
      no: string;
    }>(
      c.tx,
      sql`select ou_id ou,vendor_id vendor,doc_date::text date,taxable,tds,vendor_invoice_no no from erp_purchase_invoice where id=${x.invoice}`,
    )
  )[0];
  if (!inv) fail('INVOICE_NOT_FOUND', 404);
  if (x.date < inv.date) fail('RETURN_BEFORE_INVOICE');
  if (new Set(x.lines.map((l) => l.line)).size !== x.lines.length)
    fail('DUPLICATE_LINE');
  const found = await rows<Record<string, string>>(
    c.tx,
    sql`select l.id,l.qty,l.taxable,l.cgst,l.sgst,l.igst,g.item_id item,gr.site_id site,
      coalesce((select sum(d.qty) from erp_debit_note_line d where d.invoice_line_id=l.id),0) bq,
      coalesce((select sum(d.taxable) from erp_debit_note_line d where d.invoice_line_id=l.id),0) bt,
      coalesce((select sum(d.cgst) from erp_debit_note_line d where d.invoice_line_id=l.id),0) bc,
      coalesce((select sum(d.sgst) from erp_debit_note_line d where d.invoice_line_id=l.id),0) bs,
      coalesce((select sum(d.igst) from erp_debit_note_line d where d.invoice_line_id=l.id),0) bi
      from erp_purchase_invoice_line l join erp_grc_line g on g.id=l.grc_line_id join erp_grc gr on gr.id=g.grc_id where l.invoice_id=${x.invoice}`,
  );
  const map = new Map(found.map((r) => [r.id as string, r]));
  const sites = new Set<string>();
  const parts = x.lines.map((l) => {
    const r = map.get(l.line);
    if (!r) fail('INVOICE_LINE_NOT_FOUND', 404);
    sites.add(r.site as string);
    const n = (k: string) => Number(r[k] ?? 0);
    const share = guard(() =>
      returnShare(
        {
          qty: n('qty'),
          taxable: n('taxable'),
          cgst: n('cgst'),
          sgst: n('sgst'),
          igst: n('igst'),
        },
        {
          qty: n('bq'),
          taxable: n('bt'),
          cgst: n('bc'),
          sgst: n('bs'),
          igst: n('bi'),
        },
        l.qty,
        KEYS,
      ),
    );
    return { l, r, share };
  });
  if (sites.size > 1) fail('RETURN_FROM_SEVERAL_SITES');
  const site = [...sites][0] as string;
  await periodOpen(c, inv.ou, x.date);
  const id = v7(),
    no = await docNo(c, inv.ou, 'debit_note', x.date);
  const costs: number[] = [];
  for (const p of parts)
    costs.push(
      (
        await issue(c, {
          site,
          item: p.r.item as string,
          date: x.date,
          docType: 'purchase_return',
          doc: id,
          qty: p.l.qty,
        })
      ).cost,
    );
  const sum = (k: (typeof KEYS)[number]) =>
    parts.reduce((a, p) => a + p.share[k], 0);
  const taxable = sum('taxable'),
    total = taxable + sum('cgst') + sum('sgst') + sum('igst');
  // TDS deducted on the bill comes back in proportion to the value returned.
  const tds = Number(inv.taxable)
    ? mulDiv(Number(inv.tds), taxable, Number(inv.taxable))
    : 0;
  const cost = costs.reduce((a, v) => a + v, 0);
  await c.tx.execute(
    sql`insert into erp_debit_note(id,org_id,created_by,ou_id,invoice_id,vendor_id,site_id,doc_no,doc_date,reason,taxable,cgst,sgst,igst,tds,total,cost)values(${id},${c.org},${c.user},${inv.ou},${x.invoice},${inv.vendor},${site},${no},${x.date},${x.reason},${taxable},${sum('cgst')},${sum('sgst')},${sum('igst')},${tds},${total},${cost})`,
  );
  for (const [i, p] of parts.entries())
    await c.tx.execute(
      sql`insert into erp_debit_note_line(id,org_id,note_id,invoice_line_id,qty,taxable,cgst,sgst,igst,cost)values(${v7()},${c.org},${id},${p.l.line},${p.l.qty},${p.share.taxable},${p.share.cgst},${p.share.sgst},${p.share.igst},${costs[i] ?? 0})`,
    );
  // Stock leaves at FIFO cost; the billed value comes off the vendor's account;
  // input GST is reversed; any gap between the two is price variance.
  await post(c, {
    unit: inv.ou,
    date: x.date,
    source: 'debit_note',
    sourceId: id,
    reference: no,
    narration: `Goods returned against bill ${inv.no}`,
    lines: [
      dr('ACCOUNTS_PAYABLE', total - tds, { vendor: inv.vendor }),
      dr('TDS_PAYABLE', tds, { vendor: inv.vendor }),
      cr('GST_IN_CGST', sum('cgst')),
      cr('GST_IN_SGST', sum('sgst')),
      cr('GST_IN_IGST', sum('igst')),
      cr('INVENTORY', cost, { site }),
      signed('PURCHASE_PRICE_VARIANCE', cost - taxable),
    ],
  });
  return { id, docNo: no, total, tds, cost };
}

// ---- Bank reconciliation ----------------------------------------------------------

async function bankAccount(c: Ctx, id: string) {
  const a = (
    await rows<{ cash: boolean; key: string | null }>(
      c.tx,
      sql`select is_cash cash,system_key key from erp_account where id=${id}`,
    )
  )[0];
  if (!a) fail('ACCOUNT_NOT_FOUND', 404);
  if (!a.cash || a.key === 'CASH') fail('NOT_A_BANK_ACCOUNT');
}

export async function bankImport(c: Ctx, x: Cmd<'bankImport'>) {
  await ready(c);
  await bankAccount(c, x.account);
  let added = 0;
  const seen = new Map<string, number>();
  for (const l of x.lines) {
    // Same date, amount, reference and text twice in one file are two lines;
    // the same file imported again adds nothing.
    const base = [l.date, l.amount, l.reference ?? '', l.description].join('|');
    const n = (seen.get(base) ?? 0) + 1;
    seen.set(base, n);
    const done = await c.tx.execute(
      sql`insert into erp_bank_line(id,org_id,created_by,account_id,value_date,description,reference,amount,import_key)values(${v7()},${c.org},${c.user},${x.account},${l.date},${l.description},${l.reference ?? null},${l.amount},${(base + '#' + n).slice(0, 300)}) on conflict do nothing`,
    );
    added += done.rowCount ?? 0;
  }
  return { added, skipped: x.lines.length - added };
}

type Open = { id: string; date: string; amount: number; ref: string };

async function openBank(c: Ctx, account: string, asOf?: string) {
  return (
    await rows<{
      id: string;
      date: string;
      amount: string;
      ref: string | null;
      description: string;
    }>(
      c.tx,
      sql`select b.id,b.value_date::text date,b.amount,b.reference ref,b.description from erp_bank_line b where b.account_id=${account} and (${asOf ?? null}::date is null or b.value_date<=${asOf ?? null}::date) and not exists(select 1 from erp_bank_match m where m.bank_line_id=b.id) order by b.value_date,b.id`,
    )
  ).map((r) => ({ ...r, amount: Number(r.amount) }));
}

async function openBook(c: Ctx, account: string, asOf?: string) {
  return (
    await rows<{
      id: string;
      date: string;
      amount: string;
      ref: string;
      narration: string;
    }>(
      c.tx,
      sql`select l.id,j.on_date::text date,(l.debit-l.credit) amount,j.reference ref,j.narration from erp_journal_line l join erp_journal j on j.id=l.journal_id where l.account_id=${account} and (${asOf ?? null}::date is null or j.on_date<=${asOf ?? null}::date) and not exists(select 1 from erp_bank_match m where m.journal_line_id=l.id) order by j.on_date,l.id`,
    )
  ).map((r) => ({ ...r, amount: Number(r.amount) }));
}

const dayGap = (a: string, b: string) =>
  Math.abs(Date.parse(a) - Date.parse(b)) / 86_400_000;

// Same amount within 7 days; a shared reference (UTR, cheque no.) wins, then
// the closest date. Each line is used once.
export async function bankAutoMatch(c: Ctx, x: Cmd<'bankAutoMatch'>) {
  await ready(c);
  await bankAccount(c, x.account);
  const bank = await openBank(c, x.account);
  const book: (Open & { used?: boolean })[] = (
    await openBook(c, x.account)
  ).map((b) => ({ ...b, ref: `${b.ref} ${b.narration}` }));
  let matched = 0;
  for (const s of bank) {
    const ref = (s.ref ?? '').trim().toUpperCase();
    const candidates = book
      .filter(
        (b) => !b.used && b.amount === s.amount && dayGap(b.date, s.date) <= 7,
      )
      .sort(
        (a, b) =>
          Number(!!ref && b.ref.toUpperCase().includes(ref)) -
            Number(!!ref && a.ref.toUpperCase().includes(ref)) ||
          dayGap(a.date, s.date) - dayGap(b.date, s.date),
      );
    const hit = candidates[0];
    if (!hit) continue;
    hit.used = true;
    await c.tx.execute(
      sql`insert into erp_bank_match(id,org_id,created_by,bank_line_id,journal_line_id,how)values(${v7()},${c.org},${c.user},${s.id},${hit.id},'auto') on conflict do nothing`,
    );
    matched++;
  }
  return { matched, left: bank.length - matched };
}

export async function bankMatch(c: Ctx, x: Cmd<'bankMatch'>) {
  await ready(c);
  const pair = (
    await rows<{ ba: string; bamt: string; ja: string; jamt: string }>(
      c.tx,
      sql`select b.account_id ba,b.amount bamt,l.account_id ja,(l.debit-l.credit) jamt from erp_bank_line b, erp_journal_line l where b.id=${x.bankLine} and l.id=${x.journalLine}`,
    )
  )[0];
  if (!pair) fail('NOT_FOUND', 404);
  if (pair.ba !== pair.ja) fail('DIFFERENT_ACCOUNT');
  if (pair.bamt !== pair.jamt) fail('AMOUNT_DIFFERS');
  try {
    await c.tx.execute(
      sql`insert into erp_bank_match(id,org_id,created_by,bank_line_id,journal_line_id,how)values(${v7()},${c.org},${c.user},${x.bankLine},${x.journalLine},'manual')`,
    );
  } catch {
    fail('ALREADY_MATCHED', 409);
  }
  return { ok: true };
}

export async function bankUnmatch(c: Ctx, x: Cmd<'bankUnmatch'>) {
  await ready(c);
  const done = await c.tx.execute(
    sql`delete from erp_bank_match where bank_line_id=${x.bankLine}`,
  );
  if (!done.rowCount) fail('NOT_MATCHED', 404);
  return { ok: true };
}

// Bank charges, interest and the like appear only on the statement: book them
// against an account of your choice and clear the line in one step.
export async function bankBook(c: Ctx, x: Cmd<'bankBook'>) {
  await ready(c);
  const b = (
    await rows<{
      account: string;
      amount: string;
      date: string;
      description: string;
      matched: boolean;
    }>(
      c.tx,
      sql`select account_id account,amount,value_date::text date,description,exists(select 1 from erp_bank_match m where m.bank_line_id=b.id) matched from erp_bank_line b where id=${x.bankLine}`,
    )
  )[0];
  if (!b) fail('NOT_FOUND', 404);
  if (b.matched) fail('ALREADY_MATCHED', 409);
  const against = (
    await rows<{ key: string | null; active: boolean; cash: boolean }>(
      c.tx,
      sql`select system_key key,active,is_cash cash from erp_account where id=${x.against}`,
    )
  )[0];
  if (!against) fail('ACCOUNT_NOT_FOUND', 404);
  if (!against.active) fail('ACCOUNT_INACTIVE');
  if (against.key && LOCKED.has(against.key)) fail('SYSTEM_ACCOUNT_LOCKED');
  if (x.against === b.account) fail('SAME_ACCOUNT');
  const amount = Number(b.amount);
  const lines =
    amount > 0
      ? [
          { account: b.account, debit: amount, credit: 0 },
          { account: x.against, debit: 0, credit: amount },
        ]
      : [
          { account: x.against, debit: -amount, credit: 0 },
          { account: b.account, debit: 0, credit: -amount },
        ];
  await post(c, {
    unit: x.unit,
    date: b.date,
    source: 'bank',
    sourceId: x.bankLine,
    reference: 'BANK',
    narration: b.description.slice(0, 200),
    lines,
  });
  const line = (
    await rows<{ id: string }>(
      c.tx,
      sql`select l.id from erp_journal_line l join erp_journal j on j.id=l.journal_id where j.source_type='bank' and j.source_id=${x.bankLine} and l.account_id=${b.account}`,
    )
  )[0];
  await c.tx.execute(
    sql`insert into erp_bank_match(id,org_id,created_by,bank_line_id,journal_line_id,how)values(${v7()},${c.org},${c.user},${x.bankLine},${line?.id},'booked')`,
  );
  return { ok: true };
}

export async function brs(c: Ctx, x: Cmd<'brs'>) {
  await ready(c);
  await bankAccount(c, x.account);
  const asOf = x.asOf ?? new Date().toISOString().slice(0, 10);
  const book = Number(
    (
      await rows<{ v: string }>(
        c.tx,
        sql`select coalesce(sum(l.debit-l.credit),0)::bigint::text v from erp_journal_line l join erp_journal j on j.id=l.journal_id where l.account_id=${x.account} and j.on_date<=${asOf}::date`,
      )
    )[0]?.v ?? 0,
  );
  const notInBank = await openBook(c, x.account, asOf);
  const notInBooks = await openBank(c, x.account, asOf);
  const s = (l: { amount: number }[]) => l.reduce((a, r) => a + r.amount, 0);
  return {
    asOf,
    bookBalance: book,
    // Cheques issued but not presented (−) and deposits not yet credited (+)
    // are in the books only; charges and interest are on the statement only.
    notInBank,
    notInBooks,
    bankBalance: book - s(notInBank) + s(notInBooks),
  };
}

// ---- Year-end closing --------------------------------------------------------------

export async function yearClose(c: Ctx, x: Cmd<'yearClose'>) {
  if (c.role !== 'owner') fail('OWNER_ONLY', 403);
  await ready(c);
  const start = Number(x.fiscalYear.slice(0, 4));
  if (x.fiscalYear.slice(5) !== String(start + 1).slice(2))
    fail('INVALID_FISCAL_YEAR');
  const from = `${start}-04-01`,
    to = `${start + 1}-03-31`;
  await c.tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(${'erp-year:' + x.unit + x.fiscalYear},0))`,
  );
  const done = await rows(
    c.tx,
    sql`select 1 from erp_journal where source_type='year_close' and ou_id=${x.unit} and reference=${'FY ' + x.fiscalYear}`,
  );
  if (done.length) fail('YEAR_ALREADY_CLOSED', 409);
  const balances = await rows<{ account: string; kind: string; v: string }>(
    c.tx,
    sql`select a.id account,a.kind,sum(l.debit-l.credit)::bigint::text v from erp_journal_line l join erp_journal j on j.id=l.journal_id join erp_account a on a.id=l.account_id where j.ou_id=${x.unit} and j.on_date between ${from}::date and ${to}::date and a.kind in ('income','expense') group by 1,2 having sum(l.debit-l.credit)<>0`,
  );
  // Income and expense accounts start the new year at zero; the year's profit
  // (or loss) moves to retained earnings.
  const lines = balances.map((b) => {
    const v = Number(b.v);
    return v > 0
      ? { account: b.account, debit: 0, credit: v }
      : { account: b.account, debit: -v, credit: 0 };
  });
  const profit = -balances.reduce((a, b) => a + Number(b.v), 0);
  if (lines.length)
    await post(c, {
      unit: x.unit,
      date: to,
      source: 'year_close',
      sourceId: v7(),
      reference: 'FY ' + x.fiscalYear,
      narration: 'Year-end closing: profit to retained earnings',
      lines: [...lines, signed('RETAINED_EARNINGS', -profit)],
    });
  // The closed year is locked for finance and stock, never moved backwards.
  for (const module of ['finance', 'inventory'])
    await c.tx.execute(
      sql`insert into erp_period_lock(id,org_id,created_by,updated_by,ou_id,module,locked_through)values(${v7()},${c.org},${c.user},${c.user},${x.unit},${module},${to}) on conflict(org_id,ou_id,module) do update set locked_through=greatest(erp_period_lock.locked_through,excluded.locked_through),version=erp_period_lock.version+1,updated_at=now(),updated_by=excluded.updated_by`,
    );
  return { profit, lockedThrough: to };
}
