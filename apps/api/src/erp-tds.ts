import type { ErpCommand } from '@mba/contracts';
import type { ScopedTransaction } from '@mba/db';
import {
  ErpError,
  parseQuarter,
  quarterDates,
  type TdsEntry,
  tdsReturn,
} from '@mba/erp-core';
import { sql } from 'drizzle-orm';

import { fail } from './billing-book';

// E12: TDS return (Form 26Q data) from vendor bills and debit notes. Read
// only; the rules are in @mba/erp-core (tds.ts).

type Ctx = { tx: ScopedTransaction; org: string; user: string; role: string };
type Cmd = Extract<ErpCommand, { action: 'tds' }>;

export async function tds(c: Ctx, x: Cmd) {
  let quarter;
  try {
    quarter = quarterDates(parseQuarter(x.quarter));
  } catch (e) {
    if (e instanceof ErpError) fail(e.code);
    throw e;
  }
  const { from, to, returnDue } = quarter;
  const unit = (
    await c.tx.execute(sql`select 1 from erp_org_unit where id=${x.unit}`)
  ).rows[0];
  if (!unit) fail('UNIT_NOT_FOUND', 404);
  const entries = (
    await c.tx.execute<TdsEntry & { docNo: string; vendorName: string }>(
      sql`select 'bill' kind,p.doc_date::text date,v.code vendor,v.name "vendorName",v.gstin,p.tds_section section,p.taxable::bigint::float8 amount,p.tds::bigint::float8 tds,p.doc_no "docNo"
            from erp_purchase_invoice p join erp_vendor v on v.id=p.vendor_id
           where p.ou_id=${x.unit} and p.tds>0 and p.doc_date between ${from}::date and ${to}::date
          union all
          select 'debit_note',d.doc_date::text,v.code,v.name,v.gstin,p.tds_section,d.taxable::bigint::float8,d.tds::bigint::float8,d.doc_no
            from erp_debit_note d join erp_purchase_invoice p on p.id=d.invoice_id join erp_vendor v on v.id=d.vendor_id
           where d.ou_id=${x.unit} and d.tds>0 and d.doc_date between ${from}::date and ${to}::date`,
    )
  ).rows;
  // TDS payable still in the books at the end of the quarter (deducted and
  // not yet paid to the government), from the ledger.
  const payable = (
    await c.tx.execute<{ balance: string }>(
      sql`select coalesce(sum(l.credit-l.debit),0)::bigint::text balance
            from erp_journal_line l join erp_journal j on j.id=l.journal_id join erp_account a on a.id=l.account_id
           where a.system_key='TDS_PAYABLE' and j.ou_id=${x.unit} and j.on_date<=${to}::date`,
    )
  ).rows[0];
  return {
    period: { from, to, returnDue },
    ...tdsReturn(entries),
    payableAtEnd: Number(payable?.balance ?? 0),
  };
}
