import { type ErpCommand } from '@mba/contracts';
import {
  ErpError,
  matchSettlements,
  mdrBp,
  type SettlementMode,
  settlementTotals,
} from '@mba/erp-core';
import { sql } from 'drizzle-orm';
import { v7 } from 'uuid';

import { fail } from './billing-book';
import { istToday } from './erp-counters';
import { cr, dr, financeReady, post } from './erp-finance';
import { store } from './erp-retail';
import { type Ctx, rows } from './erp-stock';

// Card and UPI settlements: what the payment provider paid into the bank for a
// store's card and UPI takings, less its charge (MDR) and GST on the charge.
// Saving one posts Dr Bank (net), Dr Card and UPI charges (MDR), Dr input GST,
// Cr Card and UPI settlements due (gross), so the bank statement line matches
// the journal and the clearing account keeps only takings not yet paid.
// Matching compares settlements with the counter's takings by day and mode.

type Cmd<A extends ErpCommand['action']> = Extract<ErpCommand, { action: A }>;

const engine = <T>(f: () => T): T => {
  try {
    return f();
  } catch (e) {
    if (e instanceof ErpError) fail(e.code);
    throw e;
  }
};

async function ready(c: Ctx) {
  if (!(await financeReady(c))) fail('FINANCE_NOT_SET_UP', 409);
}

async function bankAccount(c: Ctx, id?: string) {
  const a = (
    await rows<{ id: string; cash: boolean; key: string | null }>(
      c.tx,
      id
        ? sql`select id,is_cash cash,system_key key from erp_account where id=${id}`
        : sql`select id,is_cash cash,system_key key from erp_account where system_key='BANK'`,
    )
  )[0];
  if (!a) fail('ACCOUNT_NOT_FOUND', 404);
  if (!a.cash || a.key === 'CASH') fail('NOT_A_BANK_ACCOUNT');
  return a.id;
}

export async function settlementSave(c: Ctx, x: Cmd<'settlementSave'>) {
  await ready(c);
  const s = await store(c, x.site);
  const account = await bankAccount(c, x.account);
  const t = engine(() => settlementTotals(x.lines));
  const late = x.lines.find((l) => l.date > x.settledOn);
  if (late) fail('SETTLED_BEFORE_SALE');
  const id = v7();
  try {
    await c.tx.execute(
      sql`insert into erp_settlement(id,org_id,created_by,ou_id,site_id,account_id,provider,reference,settled_on,gross,fee,fee_gst,net,fee_tax,note)values(${id},${c.org},${c.user},${s.ou},${x.site},${account},${x.provider},${x.reference},${x.settledOn},${t.gross},${t.fee},${t.feeGst},${t.net},${x.feeTax},${x.note ?? null})`,
    );
  } catch (e) {
    const code = (e as { cause?: { code?: string } }).cause?.code;
    if (code === '23505') fail('SETTLEMENT_ALREADY_SAVED', 409);
    throw e;
  }
  for (const l of x.lines)
    await c.tx.execute(
      sql`insert into erp_settlement_line(id,org_id,settlement_id,business_date,mode,gross,fee,fee_gst)values(${v7()},${c.org},${id},${l.date},${l.mode},${l.gross},${l.fee},${l.feeGst})`,
    );
  const site = { site: x.site };
  const half = Math.floor(t.feeGst / 2);
  await post(c, {
    unit: s.ou,
    date: x.settledOn,
    source: 'settlement',
    sourceId: id,
    reference: x.reference,
    narration: `${x.provider} card and UPI payout`.slice(0, 200),
    lines: [
      { account, debit: t.net, credit: 0, site: x.site },
      dr('PAYMENT_CHARGES', t.fee, site),
      ...(x.feeTax === 'igst'
        ? [dr('GST_IN_IGST', t.feeGst, site)]
        : [
            dr('GST_IN_CGST', t.feeGst - half, site),
            dr('GST_IN_SGST', half, site),
          ]),
      t.gross >= 0
        ? cr('CARD_UPI_CLEARING', t.gross, site)
        : dr('CARD_UPI_CLEARING', -t.gross, site),
    ],
  });
  return {
    id,
    gross: t.gross,
    fee: t.fee,
    feeGst: t.feeGst,
    net: t.net,
    mdrBp: mdrBp(t.fee, t.gross),
    gstLooksOff: t.gstLooksOff,
  };
}

export async function settlements(c: Ctx, x: Cmd<'settlements'>) {
  if (x.site) await store(c, x.site);
  const to = x.to ?? istToday();
  const from =
    x.from ??
    new Date(Date.parse(to) - 60 * 86_400_000).toISOString().slice(0, 10);
  const list = await rows<Record<string, unknown>>(
    c.tx,
    sql`select s.id,s.site_id site,t.name "siteName",s.provider,s.reference,s.settled_on::text "settledOn",s.gross,s.fee,s.fee_gst "feeGst",s.net,s.fee_tax "feeTax",s.note,s.cancelled_at "cancelledAt",a.name "accountName",
      exists(select 1 from erp_journal j join erp_journal_line l on l.journal_id=j.id join erp_bank_match m on m.journal_line_id=l.id where j.source_type='settlement' and j.source_id=s.id) "bankMatched",
      (select coalesce(json_agg(json_build_object('date',e.business_date,'mode',e.mode,'gross',e.gross,'fee',e.fee,'feeGst',e.fee_gst) order by e.business_date,e.mode),'[]') from erp_settlement_line e where e.settlement_id=s.id) lines
      from erp_settlement s join erp_site t on t.id=s.site_id join erp_account a on a.id=s.account_id
      where s.settled_on between ${from}::date and ${to}::date ${x.site ? sql`and s.site_id=${x.site}` : sql``}
      order by s.settled_on desc,s.created_at desc limit 500`,
  );
  return {
    from,
    to,
    settlements: list.map((r) => {
      const gross = Number(r.gross),
        fee = Number(r.fee);
      return {
        ...r,
        gross,
        fee,
        feeGst: Number(r.feeGst),
        net: Number(r.net),
        mdrBp: mdrBp(fee, gross),
        lines: (r.lines as Record<string, unknown>[]).map((l) => ({
          ...l,
          gross: Number(l.gross),
          fee: Number(l.fee),
          feeGst: Number(l.feeGst),
        })),
      };
    }),
  };
}

export async function settlementMatch(c: Ctx, x: Cmd<'settlementMatch'>) {
  await store(c, x.site);
  const today = istToday();
  const to = x.to ?? today;
  const from =
    x.from ??
    new Date(Date.parse(to) - 30 * 86_400_000).toISOString().slice(0, 10);
  if (from > to) fail('FROM_AFTER_TO');
  // Card, UPI and wallet takings: bill tenders (refunds are negative) and gift
  // vouchers sold for card or UPI.
  const pos = await rows<{
    date: string;
    mode: SettlementMode;
    amount: string;
  }>(
    c.tx,
    sql`select date::text,mode,sum(amount) amount from (
        select b.bill_date date,t.mode,t.amount from erp_bill_tender t join erp_bill b on b.id=t.bill_id
          where b.site_id=${x.site} and b.bill_date between ${from}::date and ${to}::date and t.mode in ('card','upi','wallet')
        union all
        select v.sold_on,v.mode,v.value from erp_gift_voucher v
          where v.site_id=${x.site} and v.sold_on between ${from}::date and ${to}::date and v.mode in ('card','upi')
      ) z group by date,mode`,
  );
  const settled = await rows<{
    date: string;
    mode: SettlementMode;
    gross: string;
    fee: string;
  }>(
    c.tx,
    sql`select l.business_date::text date,l.mode,sum(l.gross) gross,sum(l.fee) fee from erp_settlement_line l join erp_settlement s on s.id=l.settlement_id
      where s.site_id=${x.site} and s.cancelled_at is null and l.business_date between ${from}::date and ${to}::date group by 1,2`,
  );
  const out = engine(() =>
    matchSettlements(
      pos.map((p) => ({ ...p, amount: Number(p.amount) })),
      settled.map((s) => ({
        ...s,
        gross: Number(s.gross),
        fee: Number(s.fee),
      })),
      { today, lagDays: x.lagDays },
    ),
  );
  return { from, to, today, lagDays: x.lagDays, ...out };
}

export async function settlementCancel(c: Ctx, x: Cmd<'settlementCancel'>) {
  await ready(c);
  const s = (
    await rows<{ cancelled: string | null; settledOn: string }>(
      c.tx,
      sql`select cancelled_at::text cancelled,settled_on::text "settledOn" from erp_settlement where id=${x.settlement} for update`,
    )
  )[0];
  if (!s) fail('NOT_FOUND', 404);
  if (s.cancelled) fail('ALREADY_CANCELLED', 409);
  const j = (
    await rows<{ id: string; unit: string; reference: string }>(
      c.tx,
      sql`select id,ou_id unit,reference from erp_journal where source_type='settlement' and source_id=${x.settlement}`,
    )
  )[0];
  if (j) {
    const matched = await rows(
      c.tx,
      sql`select 1 from erp_bank_match m join erp_journal_line l on l.id=m.journal_line_id where l.journal_id=${j.id}`,
    );
    // Unmatch the bank line first, so the statement is never left pointing at
    // a cancelled payout.
    if (matched.length) fail('SETTLEMENT_MATCHED_TO_BANK', 409);
    const lines = await rows<{
      account: string;
      debit: string;
      credit: string;
      site: string | null;
    }>(
      c.tx,
      sql`select account_id account,debit,credit,site_id site from erp_journal_line where journal_id=${j.id} order by line_no`,
    );
    const today = istToday();
    await post(c, {
      unit: j.unit,
      date: today > s.settledOn ? today : s.settledOn,
      source: 'reversal',
      sourceId: j.id,
      reference: ('REV ' + j.reference).slice(0, 40),
      narration: ('Payout cancelled: ' + x.reason).slice(0, 200),
      reverses: j.id,
      lines: lines.map((l) => ({
        account: l.account,
        debit: Number(l.credit),
        credit: Number(l.debit),
        site: l.site,
      })),
    });
  }
  await c.tx.execute(
    sql`update erp_settlement set cancelled_at=now(),cancelled_by=${c.user} where id=${x.settlement}`,
  );
  return { ok: true };
}
