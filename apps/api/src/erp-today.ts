import type { ErpCommand } from '@mba/contracts';
import { sql } from 'drizzle-orm';

import { type Ctx, rows } from './erp-stock';

// "Aaj ka hisaab": the owner's first screen. Today's counter sales against
// yesterday, cash taken, what customers owe and what is owed to vendors, and
// the things waiting on someone. Dates are Indian dates, whatever the server
// clock says.

type Row = {
  today: string;
  bills: number;
  returns: number;
  sales: string;
  yesterday: string;
  cash: string;
  receivable: string;
  payable: string;
  open_days: number;
  draft_pos: number;
  failed_sales: number;
  my_tasks: number;
  stores: { code: string; name: string; bills: number; sales: string }[];
};

type Cmd = Extract<ErpCommand, { action: 'today' }>;

export async function today(c: Ctx, x: Cmd) {
  const [r] = await rows<Row>(
    c.tx,
    sql`
    with d as (select coalesce(${x.on ?? null}::date,(now() at time zone 'Asia/Kolkata')::date) d),
    b as (
      select b.* from erp_bill b, d where b.bill_date between d.d-1 and d.d
    ),
    bal as (
      select a.system_key key,coalesce(sum(l.debit-l.credit),0) balance
      from erp_account a left join erp_journal_line l on l.account_id=a.id
      where a.system_key in ('CUSTOMER_RECEIVABLE','ACCOUNTS_PAYABLE')
      group by a.system_key
    )
    select
      (select d::text from d) today,
      (select count(*)::int from b,d where b.bill_date=d.d and b.ref_bill_id is null) bills,
      (select count(*)::int from b,d where b.bill_date=d.d and b.ref_bill_id is not null) returns,
      (select coalesce(sum(payable),0)::text from b,d where b.bill_date=d.d) sales,
      (select coalesce(sum(payable),0)::text from b,d where b.bill_date=d.d-1) yesterday,
      (select coalesce(sum(t.amount),0)::text from erp_bill_tender t join b on b.id=t.bill_id, d
        where b.bill_date=d.d and t.mode='cash') cash,
      coalesce((select balance::text from bal where key='CUSTOMER_RECEIVABLE'),'0') receivable,
      coalesce((select (-balance)::text from bal where key='ACCOUNTS_PAYABLE'),'0') payable,
      (select count(*)::int from erp_pos_day p,d where p.status='open' and p.business_date<d.d) open_days,
      (select count(*)::int from erp_po where status='draft') draft_pos,
      (select count(*)::int from erp_channel_sale where status='failed') failed_sales,
      (select count(*)::int from erp_post where kind='task' and status='open'
        and assignee=${c.user}::uuid) my_tasks,
      coalesce((select jsonb_agg(s order by s.sales::bigint desc) from (
        select st.code,st.name,count(*) filter (where b.ref_bill_id is null)::int bills,
               sum(b.payable)::text sales
        from b join erp_site st on st.id=b.site_id, d
        where b.bill_date=d.d group by st.code,st.name) s),'[]') stores`,
  );
  if (!r) throw new Error('today: no row');
  return {
    today: r.today,
    bills: r.bills,
    returns: r.returns,
    sales: Number(r.sales),
    yesterday: Number(r.yesterday),
    cash: Number(r.cash),
    receivable: Number(r.receivable),
    payable: Number(r.payable),
    waiting: {
      openDays: r.open_days,
      draftOrders: r.draft_pos,
      failedSales: r.failed_sales,
      myTasks: r.my_tasks,
    },
    stores: r.stores.map((s) => ({ ...s, sales: Number(s.sales) })),
  };
}
