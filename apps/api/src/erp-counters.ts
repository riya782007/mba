import { type ErpCommand } from '@mba/contracts';
import {
  checkCounterPrefix,
  counterGaps,
  financialYearShort,
  type GstScheme,
  suggestCounterPrefix,
} from '@mba/erp-core';
import { sql } from 'drizzle-orm';
import { v7 } from 'uuid';

import { fail } from './billing-book';
import { ownRates } from './erp-gst-rates';
import { privacySettings } from './erp-privacy';
import { MANAGERS, store } from './erp-retail';
import { salespeople } from './erp-salespeople';
import { type Ctx, guard, rows } from './erp-stock';

// Offline counters: each billing counter in a store gets its own bill number
// series and is tied to one device, which keeps a copy of the store's items,
// prices and offers so it can bill with no internet. Bills made offline reach
// the server through the normal bill command (erp-retail.ts), which checks the
// printed total and flags anything the office should look at.

type Cmd<A extends ErpCommand['action']> = Extract<ErpCommand, { action: A }>;

const SNAPSHOT_ITEMS = 60_000;

export const istToday = () =>
  new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());

const addDays = (d: string, n: number) =>
  new Date(Date.parse(d + 'T00:00:00Z') + n * 86_400_000)
    .toISOString()
    .slice(0, 10);

// Start and end of the Indian financial year holding `date`.
function fyRange(date: string) {
  const start = 2000 + Number(financialYearShort(date));
  return { from: `${start}-04-01`, to: `${start + 1}-03-31` };
}

type CounterRow = {
  id: string;
  ou: string;
  site: string;
  code: string;
  prefix: string;
  device: string | null;
  active: boolean;
};

export async function counterById(c: Ctx, id: string) {
  const r = (
    await rows<CounterRow>(
      c.tx,
      sql`select id,ou_id ou,site_id site,code,prefix,device_id device,active from erp_pos_counter where id=${id}`,
    )
  )[0];
  if (!r) fail('COUNTER_NOT_FOUND', 404);
  return r;
}

export async function counters(c: Ctx, x: Cmd<'counters'>) {
  await store(c, x.site);
  const fy = fyRange(istToday());
  const list = await rows<{
    id: string;
    code: string;
    prefix: string;
    device: string | null;
    claimedAt: string | null;
    active: boolean;
    seqs: number[] | null;
    flagged: number;
  }>(
    c.tx,
    sql`select k.id,k.code,k.prefix,k.device_id device,k.claimed_at "claimedAt",k.active,
     (select array_agg(b.counter_seq order by b.counter_seq) from erp_bill b where b.counter_id=k.id and b.bill_date between ${fy.from}::date and ${fy.to}::date) seqs,
     (select count(*)::int from erp_bill b where b.counter_id=k.id and cardinality(b.sync_flags)>0) flagged
     from erp_pos_counter k where k.site_id=${x.site} order by k.code`,
  );
  return {
    counters: list.map(({ seqs, ...k }) => {
      const s = (seqs ?? []).map(Number);
      return {
        ...k,
        bills: s.length,
        lastSeq: s.length ? Math.max(...s) : 0,
        gaps: counterGaps(s).slice(0, 50),
      };
    }),
  };
}

export async function counterSave(c: Ctx, x: Cmd<'counterSave'>) {
  if (!MANAGERS.has(c.role)) fail('FORBIDDEN', 403);
  const s = await store(c, x.site);
  const code = (
    await rows<{ code: string }>(
      c.tx,
      sql`select code from erp_site where id=${x.site}`,
    )
  )[0]?.code as string;
  const prefix = guard(() =>
    x.prefix
      ? checkCounterPrefix(x.prefix)
      : suggestCounterPrefix(code, x.code),
  );
  const clash = await rows<{ what: string }>(
    c.tx,
    sql`select case when site_id=${x.site} and code=${x.code} then 'code' else 'prefix' end what from erp_pos_counter where (site_id=${x.site} and code=${x.code}) or (ou_id=${s.ou} and prefix=${prefix})`,
  );
  if (clash.some((r) => r.what === 'code')) fail('COUNTER_CODE_TAKEN', 409);
  if (clash.length) fail('COUNTER_PREFIX_TAKEN', 409);
  // The company's own store-bill series must not look like a counter's.
  const series = await rows<{ prefix: string }>(
    c.tx,
    sql`select prefix from erp_number_series where ou_id=${s.ou} and doc_type='pos_bill'`,
  );
  if (series.some((r) => r.prefix && r.prefix.startsWith(prefix + '/')))
    fail('COUNTER_PREFIX_TAKEN', 409);
  const id = v7();
  await c.tx.execute(
    sql`insert into erp_pos_counter(id,org_id,created_by,ou_id,site_id,code,prefix)values(${id},${c.org},${c.user},${s.ou},${x.site},${x.code},${prefix})`,
  );
  return { id, code: x.code, prefix };
}

// Ties a counter to this device. Moving it from another device is for managers,
// because bills still waiting on the old device would use the same numbers.
export async function counterClaim(c: Ctx, x: Cmd<'counterClaim'>) {
  const k = await counterById(c, x.counter);
  await store(c, k.site);
  if (!k.active) fail('COUNTER_INACTIVE');
  if (k.device && k.device !== x.device) {
    if (!x.force) fail('COUNTER_IN_USE', 409);
    if (!MANAGERS.has(c.role)) fail('FORBIDDEN', 403);
  }
  if (k.device !== x.device)
    await c.tx.execute(
      sql`update erp_pos_counter set device_id=${x.device},claimed_at=now(),claimed_by=${c.user} where id=${k.id}`,
    );
  // The highest number used in each financial year, so the device carries on
  // from there.
  const used = await rows<{ date: string; seq: number }>(
    c.tx,
    sql`select max(bill_date)::text date,max(counter_seq) seq from erp_bill where counter_id=${k.id} group by extract(year from bill_date - interval '3 months')`,
  );
  return {
    id: k.id,
    site: k.site,
    code: k.code,
    prefix: k.prefix,
    used: used.map((u) => ({ date: u.date, seq: Number(u.seq) })),
  };
}

// What a counter needs to bill with no internet: items and prices, offers
// running now or within two weeks (in priority order), the store's rules and
// the receipt header.
export async function counterSnapshot(c: Ctx, x: Cmd<'counterSnapshot'>) {
  const s = await store(c, x.site);
  const today = istToday();
  const items = await rows<{
    id: string;
    sku: string;
    barcode: string | null;
    style: string;
    article: string;
    name: string;
    hsn: string;
    mrp: number;
    rsp: number;
  }>(
    c.tx,
    sql`select i.id,i.sku,i.barcode,s.name style,i.style_id article,s.name||' '||i.size||' / '||i.colour name,s.hsn,i.mrp::bigint mrp,i.rsp::bigint rsp from erp_item i join erp_style s on s.id=i.style_id where i.active and s.active order by i.sku limit ${SNAPSHOT_ITEMS + 1}`,
  );
  const promotions = await rows<{
    id: string;
    code: string;
    basis: 'mrp' | 'net';
    buy: string[];
    get: string[] | null;
    slabs: unknown;
    from: string;
    to: string;
  }>(
    c.tx,
    sql`select id,code,basis,buy_styles buy,get_styles get,slabs,starts_on::text "from",ends_on::text "to" from erp_promotion where ${x.site}::uuid=any(sites) and status='active' and ends_on>=${addDays(today, -1)}::date and starts_on<=${addDays(today, 14)}::date order by priority,code`,
  );
  const head = (
    await rows<{
      name: string;
      code: string;
      unit: string;
      gstin: string | null;
      address: string | null;
      stateCode: string | null;
      city: string | null;
      scheme: GstScheme;
    }>(
      c.tx,
      sql`select st.name,st.code,u.legal_name unit,u.gstin,u.address,u.state_code "stateCode",st.city,u.gst_scheme scheme from erp_site st join erp_org_unit u on u.id=st.ou_id where st.id=${x.site}`,
    )
  )[0];
  return {
    site: x.site,
    at: new Date().toISOString(),
    today,
    privacy: await privacyNotice(c),
    store: head,
    policy: s.policy,
    truncated: items.length > SNAPSHOT_ITEMS,
    items: items.slice(0, SNAPSHOT_ITEMS).map((i) => ({
      ...i,
      mrp: Number(i.mrp),
      rsp: Number(i.rsp),
    })),
    promotions,
    // The shop's own GST rates, so bills made offline are taxed as online.
    gstRates: await ownRates(c),
    // Who can be named on a bill line while the internet is down.
    salespeople: (await salespeople(c, {})).salespeople,
  };
}

// Offline bills the office should look at: a price or offer that changed
// before the bill reached the server, stock sold below zero, a day already
// closed, a device that had lost the counter, or a bill sent late.
export async function counterIssues(c: Ctx, x: Cmd<'counterIssues'>) {
  await store(c, x.site);
  const to = x.to ?? istToday();
  const from = x.from ?? addDays(to, -30);
  return {
    from,
    to,
    bills: await rows(
      c.tx,
      sql`select b.id,b.doc_no no,b.bill_date::text date,b.offline_at at,b.created_at "syncedAt",k.code counter,b.payable::bigint payable,b.printed_payable::bigint "printedPayable",b.sync_flags flags from erp_bill b join erp_pos_counter k on k.id=b.counter_id where b.site_id=${x.site} and b.bill_date between ${from}::date and ${to}::date and cardinality(b.sync_flags)>0 order by b.bill_date desc,b.doc_no desc limit 500`,
    ),
  };
}

async function privacyNotice(c: Ctx) {
  const { notice, contact } = await privacySettings(c);
  return { notice, contact };
}
