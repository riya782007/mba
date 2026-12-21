import type { ErpCommand } from '@mba/contracts';
import {
  buildDashboard,
  buildPurchasePlan,
  dashboardPeriod,
  type DashboardSource,
  type LoyaltyMovements,
  type PlanningPrice,
  reconcileLoyalty,
  type RestockSite,
  type RestockStock,
} from '@mba/erp-core';
import { sql } from 'drizzle-orm';

import { fail } from './billing-book';
import { trial } from './erp-finance';
import { type Ctx, guard, rows } from './erp-stock';

// ERP E7 reports (Ginesys BI registers): sales register with margin by day,
// month, store, style, brand or category; store × month cross-tab; stock
// ageing; receivables and payables ageing with credits applied oldest first;
// profit & loss and balance sheet from the ledger.

type Cmd<A extends ErpCommand['action']> = Extract<ErpCommand, { action: A }>;
const today = () => new Date().toISOString().slice(0, 10);
const days = (from: string, to: string) =>
  Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000);

// Every sale line once: store bills, goods invoices, and credit notes negative.
function salesLines(x: { from?: string; to?: string }) {
  const from = x.from ?? '1900-01-01',
    to = x.to ?? '2999-12-31';
  return sql`(
    select b.bill_date d,b.site_id site,b.ou_id ou,l.item_id item,l.qty,l.taxable,l.cgst+l.sgst+l.igst tax,l.cost from erp_bill_line l join erp_bill b on b.id=l.bill_id where b.bill_date between ${from}::date and ${to}::date
    union all
    select i.doc_date,coalesce(ch.site_id,ss.site_id),i.ou_id,l.item_id,l.qty,l.taxable,l.cgst+l.sgst+l.igst,l.cost from erp_sales_invoice_line l join erp_sales_invoice i on i.id=l.invoice_id left join erp_challan_line cl on cl.id=l.challan_line_id left join erp_challan ch on ch.id=cl.challan_id left join erp_sis_sale ss on ss.invoice_id=i.id where l.item_id is not null and i.doc_date between ${from}::date and ${to}::date
    union all
    select r.doc_date,r.site_id,r.ou_id,l.item_id,-rl.qty,-rl.taxable,-(rl.cgst+rl.sgst+rl.igst),-rl.cost from erp_sales_return_line rl join erp_sales_return r on r.id=rl.return_id join erp_sales_invoice_line l on l.id=rl.invoice_line_id where l.item_id is not null and r.doc_date between ${from}::date and ${to}::date
  )`;
}

const keyOf = (by: Cmd<'report'>['by']) =>
  ({
    day: sql`s.d::text`,
    month: sql`to_char(s.d,'YYYY-MM')`,
    store: sql`coalesce(st.code,'—')`,
    style: sql`y.code`,
    brand: sql`coalesce(y.brand,'—')`,
    category: sql`coalesce(y.category,'—')`,
  })[by];

// E15: what franchise stores report selling, by the same groupings. Their
// stock and money are not in the books, so there is no cost or margin.
async function franchise(c: Ctx, x: Cmd<'report'>) {
  const from = x.from ?? '1900-01-01',
    to = x.to ?? '2999-12-31';
  const list = await rows<Record<string, string>>(
    c.tx,
    sql`select ${keyOf(x.by)} key,sum(s.qty)::bigint qty,sum(s.value)::bigint value
      from (select r.period_to d,r.site_id site,l.item_id item,l.qty,l.sale_value value from erp_franchise_sale_line l join erp_franchise_sale r on r.id=l.sale_id where r.period_to between ${from}::date and ${to}::date) s
      join erp_item i on i.id=s.item join erp_style y on y.id=i.style_id left join erp_site st on st.id=s.site
      where (${x.site ?? null}::uuid is null or s.site=${x.site ?? null}::uuid) and (${x.unit ?? null}::uuid is null or st.ou_id=${x.unit ?? null}::uuid)
      group by 1 order by 1`,
  );
  // Sum before converting milli-units for display. The CSV uses the same rows.
  const qty = list.reduce((sum, r) => sum + Number(r.qty), 0);
  const value = list.reduce((sum, r) => sum + Number(r.value), 0);
  return {
    rows: list.map((r) => ({
      key: r.key,
      qty: Number(r.qty) / 1000,
      value: Number(r.value),
    })),
    total: { qty: qty / 1000, value },
  };
}

async function sales(c: Ctx, x: Cmd<'report'>) {
  const list = await rows<Record<string, string>>(
    c.tx,
    sql`select ${keyOf(x.by)} key,sum(s.qty)::bigint qty,sum(s.taxable)::bigint taxable,sum(s.tax)::bigint tax,sum(s.cost)::bigint cost
      from ${salesLines(x)} s join erp_item i on i.id=s.item join erp_style y on y.id=i.style_id left join erp_site st on st.id=s.site
      where (${x.unit ?? null}::uuid is null or s.ou=${x.unit ?? null}::uuid) and (${x.site ?? null}::uuid is null or s.site=${x.site ?? null}::uuid)
      group by 1 order by 1 limit 1000`,
  );
  const out = list.map((r) => {
    const taxable = Number(r.taxable),
      cost = Number(r.cost);
    return {
      key: r.key,
      qty: Number(r.qty) / 1000,
      taxable,
      tax: Number(r.tax),
      cost,
      margin: taxable - cost,
      marginBp: taxable ? Math.round(((taxable - cost) * 10_000) / taxable) : 0,
    };
  });
  const total = out.reduce(
    (a, r) => ({
      qty: a.qty + r.qty,
      taxable: a.taxable + r.taxable,
      tax: a.tax + r.tax,
      cost: a.cost + r.cost,
    }),
    { qty: 0, taxable: 0, tax: 0, cost: 0 },
  );
  return { rows: out, total: { ...total, margin: total.taxable - total.cost } };
}

async function crossTab(c: Ctx, x: Cmd<'report'>) {
  const list = await rows<{ store: string; month: string; v: string }>(
    c.tx,
    sql`select coalesce(st.code,'—') store,to_char(s.d,'YYYY-MM') as month,sum(s.taxable)::bigint v from ${salesLines(x)} s left join erp_site st on st.id=s.site where (${x.unit ?? null}::uuid is null or s.ou=${x.unit ?? null}::uuid) group by 1,2 order by 1,2`,
  );
  const months = [...new Set(list.map((r) => r.month))].sort();
  const stores = [...new Set(list.map((r) => r.store))].sort();
  return {
    months,
    rows: stores.map((store) => ({
      store,
      values: months.map((m) =>
        Number(list.find((r) => r.store === store && r.month === m)?.v ?? 0),
      ),
    })),
  };
}

const BUCKETS = [30, 60, 90, 180] as const;
const bucket = (age: number) => {
  const i = BUCKETS.findIndex((b) => age <= b);
  return i < 0 ? BUCKETS.length : i;
};

// Rebuild FIFO balances on the chosen day. The mutable layer remainder
// incorporates later issues, which would rewrite older reports.
function datedStock(to: string, unit?: string, site?: string) {
  return sql`(
    select m.layer_id, m.item_id, st.code, l.received_on,
           sum(m.qty) qty_left, sum(m.value) value_left
    from erp_stock_move m
    join erp_stock_layer l on l.id=m.layer_id
    join erp_site st on st.id=m.site_id
    where m.on_date<=${to}::date
      and (${unit ?? null}::uuid is null or st.ou_id=${unit ?? null}::uuid)
      and (${site ?? null}::uuid is null or st.id=${site ?? null}::uuid)
    group by m.layer_id,m.item_id,st.code,l.received_on
    having sum(m.qty)<>0 or sum(m.value)<>0
  )`;
}

// One snapshot, independent aggregates. Never join sales to stock or
// journals by site, which would multiply amounts. Only totals leave SQL.
async function dashboard(c: Ctx, x: Cmd<'report'>) {
  if (x.site) return fail('INVALID_SCOPE');
  const period = guard(() => dashboardPeriod(x.from, x.to));
  const { from, to, previousFrom } = period;
  const id = x.unit ?? null;
  const [source] = await rows<DashboardSource & { valid: boolean }>(
    c.tx,
    sql`
    with sold as (
      select s.d,coalesce(st.code,'') code,s.taxable,s.cost
      from ${salesLines({ from: previousFrom, to })} s
      left join erp_site st on st.id=s.site
      where (${id}::uuid is null or s.ou=${id}::uuid)
    ), daily as (
      select d::text date,sum(taxable)::text sales,sum(cost)::text cost from sold group by d
    ), locations as (
      select code,sum(taxable)::text sales,sum(cost)::text cost from sold
      where d>=${from}::date group by code
    ), held as (
      select code,width_bucket(${to}::date-received_on,array[31,61,91,181]) band,
             sum(value_left)::text value, bool_or(qty_left<0 or value_left<0) negative
      from ${datedStock(to, x.unit)} layers group by 1,2
    ), balances as (
      select l.account_id,sum(l.debit-l.credit) balance
      from erp_journal_line l join erp_journal j on j.id=l.journal_id
      where j.on_date<=${to}::date and (${id}::uuid is null or j.ou_id=${id}::uuid)
      group by l.account_id
    )
    select
      (${id}::uuid is null or exists(select 1 from erp_org_unit where id=${id}::uuid)) valid,
      coalesce((select jsonb_agg(daily) from daily),'[]') daily,
      coalesce((select jsonb_agg(locations) from locations),'[]') locations,
      coalesce((select jsonb_agg(held) from held),'[]') stock,
      coalesce((select jsonb_object_agg(a.system_key,coalesce(b.balance,0)::text)
          from erp_account a left join balances b on b.account_id=a.id
          where a.system_key is not null),'{}') accounts,
      exists(select 1 from erp_outbox where processed_at is null) pending,
      exists(select 1 from held where negative) negative,
      exists(select 1 from erp_stock_deficit d join erp_site st on st.id=d.site_id
        where d.on_date between ${previousFrom}::date and ${to}::date
          and (${id}::uuid is null or st.ou_id=${id}::uuid)) deficits`,
  );
  if (!source?.valid) return fail('UNIT_NOT_FOUND', 404);
  return guard(() => buildDashboard(period, source));
}

async function stockAge(c: Ctx, x: Cmd<'report'>) {
  const asOf = x.to ?? today();
  const list = await rows<{
    key: string;
    at: string;
    qty: string;
    value: string;
  }>(
    c.tx,
    sql`select ${x.by === 'store' ? sql`l.code` : x.by === 'brand' ? sql`coalesce(y.brand,'—')` : x.by === 'category' ? sql`coalesce(y.category,'—')` : sql`y.code`} key,l.received_on::text at,l.qty_left qty,l.value_left value
      from ${datedStock(asOf, x.unit, x.site)} l join erp_item i on i.id=l.item_id join erp_style y on y.id=i.style_id`,
  );
  const map = new Map<string, { qty: number[]; value: number[] }>();
  for (const r of list) {
    const k = r.key;
    const row = map.get(k) ?? {
      qty: Array<number>(BUCKETS.length + 1).fill(0),
      value: Array<number>(BUCKETS.length + 1).fill(0),
    };
    const b = bucket(Math.max(days(r.at, asOf), 0));
    row.qty[b] = (row.qty[b] ?? 0) + Number(r.qty) / 1000;
    row.value[b] = (row.value[b] ?? 0) + Number(r.value);
    map.set(k, row);
  }
  return {
    asOf,
    buckets: ['0–30', '31–60', '61–90', '91–180', '180+'],
    rows: [...map.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([key, v]) => ({ key, ...v })),
  };
}

// Credits (receipts, credit notes, payments) settle the oldest documents first.
function age(
  docs: {
    party: string;
    no: string;
    date: string;
    due: string;
    amount: number;
  }[],
  credits: Map<string, number>,
  asOf: string,
) {
  const out = new Map<
    string,
    {
      party: string;
      open: { no: string; due: string; left: number; overdue: number }[];
      buckets: number[];
    }
  >();
  const left = new Map(credits);
  for (const d of [...docs].sort(
    (a, b) => a.date.localeCompare(b.date) || a.no.localeCompare(b.no),
  )) {
    const avail = left.get(d.party) ?? 0;
    const use = Math.min(avail, d.amount);
    left.set(d.party, avail - use);
    const rest = d.amount - use;
    const row = out.get(d.party) ?? {
      party: d.party,
      open: [],
      buckets: [0, 0, 0, 0, 0],
    };
    if (rest > 0) {
      const overdue = days(d.due, asOf);
      row.open.push({ no: d.no, due: d.due, left: rest, overdue });
      const i =
        overdue <= 0
          ? 0
          : overdue <= 30
            ? 1
            : overdue <= 60
              ? 2
              : overdue <= 90
                ? 3
                : 4;
      row.buckets[i] = (row.buckets[i] ?? 0) + rest;
    }
    out.set(d.party, row);
  }
  // Unapplied credits (advances) show as a negative "not due" balance.
  for (const [party, v] of left)
    if (v > 0) {
      const row = out.get(party) ?? {
        party,
        open: [],
        buckets: [0, 0, 0, 0, 0],
      };
      row.buckets[0] = (row.buckets[0] ?? 0) - v;
      out.set(party, row);
    }
  return {
    asOf,
    buckets: ['Not due', '1–30', '31–60', '61–90', '90+'],
    rows: [...out.values()]
      .map((r) => ({ ...r, total: r.buckets.reduce((a, b) => a + b, 0) }))
      .filter((r) => r.total !== 0)
      .sort((a, b) => b.total - a.total),
  };
}

async function receivables(c: Ctx, x: Cmd<'report'>) {
  const asOf = x.to ?? today();
  const docs = await rows<Record<string, string>>(
    c.tx,
    sql`select cu.name party,i.doc_no no,i.doc_date::text date,i.due_date::text due,i.total amount from erp_sales_invoice i join erp_customer cu on cu.id=i.customer_id where i.doc_date<=${asOf}::date and (${x.unit ?? null}::uuid is null or i.ou_id=${x.unit ?? null}::uuid)`,
  );
  const credits = await rows<{ party: string; v: string }>(
    c.tx,
    sql`select party,sum(v)::bigint v from (
      select cu.name party,r.amount v from erp_receipt r join erp_customer cu on cu.id=r.customer_id where r.doc_date<=${asOf}::date and (${x.unit ?? null}::uuid is null or r.ou_id=${x.unit ?? null}::uuid)
      union all select cu.name,s.total from erp_sales_return s join erp_customer cu on cu.id=s.customer_id where s.doc_date<=${asOf}::date and (${x.unit ?? null}::uuid is null or s.ou_id=${x.unit ?? null}::uuid)
    ) t group by 1`,
  );
  return age(
    docs.map((d) => ({
      party: d.party as string,
      no: d.no as string,
      date: d.date as string,
      due: d.due as string,
      amount: Number(d.amount),
    })),
    new Map(credits.map((r) => [r.party, Number(r.v)])),
    asOf,
  );
}

async function payables(c: Ctx, x: Cmd<'report'>) {
  const asOf = x.to ?? today();
  const docs = await rows<Record<string, string>>(
    c.tx,
    sql`select v.name party,p.doc_no no,p.doc_date::text date,p.due_date::text due,p.payable amount from erp_purchase_invoice p join erp_vendor v on v.id=p.vendor_id where p.doc_date<=${asOf}::date and (${x.unit ?? null}::uuid is null or p.ou_id=${x.unit ?? null}::uuid)`,
  );
  const credits = await rows<{ party: string; v: string }>(
    c.tx,
    sql`select v.name party,sum(p.amount)::bigint v from erp_payment p join erp_vendor v on v.id=p.vendor_id where p.doc_date<=${asOf}::date and (${x.unit ?? null}::uuid is null or p.ou_id=${x.unit ?? null}::uuid) group by 1`,
  );
  return age(
    docs.map((d) => ({
      party: d.party as string,
      no: d.no as string,
      date: d.date as string,
      due: d.due as string,
      amount: Number(d.amount),
    })),
    new Map(credits.map((r) => [r.party, Number(r.v)])),
    asOf,
  );
}

async function statements(c: Ctx, x: Cmd<'report'>) {
  // P&L for the period; the balance sheet is everything up to its end.
  const period = await trial(c, {
    action: 'trial',
    unit: x.unit,
    from: x.from,
    to: x.to,
  });
  const upTo = await trial(c, { action: 'trial', unit: x.unit, to: x.to });
  const pick = (kind: string, sign: number, t = period) =>
    t.accounts
      .filter((a) => a.kind === kind)
      .map((a) => ({
        code: a.code,
        name: a.name,
        amount: sign * (Number(a.debit) - Number(a.credit)),
      }))
      .filter((a) => a.amount !== 0);
  const income = pick('income', -1),
    expense = pick('expense', 1),
    assets = pick('asset', 1, upTo),
    liabilities = pick('liability', -1, upTo),
    equity = pick('equity', -1, upTo),
    retained = upTo.profit;
  const sum = (l: { amount: number }[]) => l.reduce((a, r) => a + r.amount, 0);
  return {
    pnl: { income, expense, profit: sum(income) - sum(expense) },
    balanceSheet: {
      assets,
      liabilities,
      equity: [
        ...equity,
        { code: '—', name: 'Profit to date', amount: retained },
      ],
      totalAssets: sum(assets),
      totalLiabilitiesAndEquity: sum(liabilities) + sum(equity) + retained,
    },
  };
}

// Compare independent aggregates in one snapshot. A direct join of journal
// lines to point entries would multiply amounts. Expiry belongs to the day
// it was posted, even if the points became unusable earlier.
async function loyaltyReport(c: Ctx, x: Cmd<'report'>) {
  const { from, to, unit } = x;
  if (!from || !to || from > to) return fail('INVALID_PERIOD');
  if (x.site) return fail('INVALID_SCOPE');
  const totals = await rows<{
    unit: string;
    code: string;
    movements: LoyaltyMovements | null;
    ledger: string | null;
  }>(
    c.tx,
    sql`
    with units as (
      select id, code from erp_org_unit
      where (${unit ?? null}::uuid is null or id=${unit ?? null}::uuid)
    ), entries as (
      select e.ou_id, e.points, e.value,
             case when e.on_date < ${from}::date then 'opening' else e.kind end movement,
             case when l.expires_on is null then 'never'
                  when l.expires_on < ${to}::date then 'overdue'
                  when l.expires_on <= ${to}::date + 30 then 'soon'
                  else 'later' end horizon
      from erp_loyalty_entry e join units u on u.id=e.ou_id
      join erp_loyalty_lot l on l.id=e.lot_id
      where e.on_date <= ${to}::date
    ), grouped as (
      -- One scan, two breakdowns. Current points_left would erase old
      -- balances after a later redemption or expiry run.
      select ou_id, coalesce(movement,horizon) bucket,
             sum(points)::text points, sum(value)::text amount
      from entries
      group by grouping sets ((ou_id,movement),(ou_id,horizon))
    ), activity as (
      select ou_id, jsonb_object_agg(bucket,jsonb_build_object('points',points,'value',amount)) movements
      from grouped group by ou_id
    ), liability as (
      select id from erp_account where system_key='LOYALTY_POINTS'
    ), books as (
      select j.ou_id, sum(l.credit-l.debit) balance
      from liability a join erp_journal_line l on l.account_id=a.id
      join erp_journal j on j.id=l.journal_id join units u on u.id=j.ou_id
      where j.on_date <= ${to}::date
      group by j.ou_id
    )
    select u.id unit, u.code, p.movements,
           case when exists(select 1 from liability) then coalesce(b.balance,0)::text end ledger
    from units u left join activity p on p.ou_id=u.id left join books b on b.ou_id=u.id
    order by u.code`,
  );
  return {
    from,
    to,
    rows: guard(() =>
      totals.map((row) => ({
        unit: row.unit,
        code: row.code,
        ...reconcileLoyalty(row.movements ?? {}, row.ledger),
      })),
    ),
  };
}

export async function report(c: Ctx, x: Cmd<'report'>) {
  switch (x.kind) {
    case 'dashboard':
      return dashboard(c, x);
    case 'loyalty':
      return loyaltyReport(c, x);
    case 'sales':
      return sales(c, x);
    case 'franchise':
      return franchise(c, x);
    case 'crossTab':
      return crossTab(c, x);
    case 'stockAge':
      return stockAge(c, x);
    case 'receivables':
      return receivables(c, x);
    case 'payables':
      return payables(c, x);
    case 'statements':
      return statements(c, x);
  }
}

// Restock suggestions: recent sales per store against stock on hand and on
// the way, filled from warehouses and slow stores of the same legal entity
// before anything is bought. Rules in @mba/erp-core (restock.ts).
export async function restock(c: Ctx, x: Cmd<'restock'>) {
  const asOf =
    x.asOf ??
    new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Kolkata',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date());
  const from = new Date(Date.parse(asOf) - (x.windowDays - 1) * 86_400_000)
    .toISOString()
    .slice(0, 10);
  // Compress each site's history into an opening balance and event days.
  // A sell-out day still counts, as does a sale fulfilled from negative stock.
  // Carry positive balances through gaps without a calendar cross join.
  const history = x.adjustForStockouts
    ? sql`
    events as (
      select m.site_id site,m.item_id item,greatest(m.on_date, ${from}::date-1) d,
        sum(m.qty) delta,bool_or(m.qty>0) supplied
      from erp_stock_move m join sold s on s.item=m.item_id and s.site=m.site_id
      join sites st on st.id=s.site and st.sells
      where s.qty>0 and m.on_date<=${asOf}::date group by 1,2,3
      union all
      select site,item,d,0,true from lines where qty>0 group by 1,2,3
    ), daily as (
      select site,item,d,sum(delta) delta,bool_or(supplied) supplied
      from events group by 1,2,3
    ), balances as (
      select *,sum(delta) over w closing,
        lead(d,1,${asOf}::date+1) over w next_day
      from daily window w as (partition by site,item order by d)
    ), availability as (
      select site,item,sum(
        case when d>=${from}::date and (closing-delta>0 or supplied) then 1 else 0 end
        + case when closing>0 then next_day-d-1 else 0 end
      )::int days from balances group by 1,2
    ),`
    : sql``;
  // One statement keeps receipts and remaining commitments in the same snapshot.
  const [snapshot] = await rows<{
    sites: RestockSite[];
    stock: (RestockStock & { style: string })[];
    prices: PlanningPrice[];
  }>(
    c.tx,
    sql`with sites as (
    select id,code,ou_id as unit,kind in ('store_coco','store_fofo','shop_in_shop') as sells
    from erp_site where active and kind<>'unmanaged' and (${x.unit ?? null}::uuid is null or ou_id=${x.unit ?? null}::uuid)),
    lines as (select s.site,s.item,s.d,s.qty from ${salesLines({ from, to: asOf })} s join sites st on st.id=s.site),
    sold as (select site,item,sum(qty) qty from lines group by 1,2),
    ${history}
        held as (
          select site_id site,item_id item,sum(qty_left) qty,sum(value_left) value from erp_stock_layer where qty_left>0 group by 1,2),
        short as (
          select site_id site,item_id item,sum(qty_left) qty from erp_stock_deficit where qty_left>0 group by 1,2),
        moving as (
          select t.to_site site,l.item_id item,sum(l.qty_sent) qty from erp_transfer_line l join erp_transfer t on t.id=l.transfer_id where t.status='in_transit' group by 1,2),
        ordered as (
          select p.site_id site,l.item_id item,sum(l.qty-l.received) qty
          from erp_po_line l join erp_po p on p.id=l.po_id
          where p.status='approved' and l.qty>l.received group by 1,2),
        keys as (select site,item from sold union select site,item from held union select site,item from short union select site,item from moving union select site,item from ordered),
        inventory as (
          select k.site,k.item,i.sku,i.size,i.colour,i.style_id style,y.uom,coalesce(so.qty,0) sold,
            ${x.adjustForStockouts ? sql`coalesce(av.days,0) "availableDays",` : sql``}
            coalesce(h.qty,0)-coalesce(sh.qty,0) "onHand",coalesce(m.qty,0) "inTransit",
            coalesce(o.qty,0) "onOrder",coalesce(h.value,0) value
          from keys k join sites st on st.id=k.site
          join erp_item i on i.id=k.item and i.active join erp_style y on y.id=i.style_id and y.active
          ${x.adjustForStockouts ? sql`left join availability av on av.site=k.site and av.item=k.item` : sql``}
          left join sold so on so.site=k.site and so.item=k.item
          left join held h on h.site=k.site and h.item=k.item
          left join short sh on sh.site=k.site and sh.item=k.item
          left join moving m on m.site=k.site and m.item=k.item
          left join ordered o on o.site=k.site and o.item=k.item),
        prices as (
          select distinct on(p.vendor_id,p.item_id,p.style_id)
            p.id,p.vendor_id vendor,v.code,v.name,p.item_id item,p.style_id style,p.rate,p.valid_from::text "from"
          from erp_vendor_price p join erp_vendor v on v.id=p.vendor_id and v.active
          where p.valid_from<=${asOf}::date and
            (p.item_id in (select item from inventory where sold>0) or p.style_id in (select style from inventory where sold>0))
          order by p.vendor_id,p.item_id,p.style_id,p.valid_from desc)
        select coalesce((select jsonb_agg(s) from sites s),'[]') sites,
               coalesce((select jsonb_agg(i) from inventory i),'[]') stock,
               coalesce((select jsonb_agg(p) from prices p),'[]') prices`,
  );
  if (!snapshot) return fail('INVALID_SCOPE');
  const plan = guard(() =>
    buildPurchasePlan(snapshot.sites, snapshot.stock, snapshot.prices, {
      ...x,
      asOf,
    }),
  );
  return { asOf, from, ...plan };
}
