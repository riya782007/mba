import { type ErpCommand, sitePolicy } from '@mba/contracts';
import {
  type BillLineIn,
  counterDocNo,
  type GstScheme,
  invoiceView,
  mulDiv,
  priceBill,
  priceCounterBill,
  roundBill,
  settleTenders,
  type SlabPromotion,
  UNIT,
  validateSlabs,
} from '@mba/erp-core';
import { sql } from 'drizzle-orm';
import { v7 } from 'uuid';

import { fail } from './billing-book';
import { counterById, istToday } from './erp-counters';
import { salesRules } from './erp-gst-rates';
import * as loyalty from './erp-loyalty';
import { checkSalespeople } from './erp-salespeople';
import {
  type Ctx,
  docNo,
  guard,
  issue,
  outbox,
  periodOpen,
  receive,
  rows,
} from './erp-stock';

// ERP E3 retail management: promotions (test mode, store allocation, priority),
// POS day open/close with till-to-bank, bills with sale, return and exchange
// lines, petty cash. One bill = one transaction: bill rows, FIFO stock, deficit
// rows and the outbox event that posts its journal.

type Cmd<A extends ErpCommand['action']> = Extract<ErpCommand, { action: A }>;

const STORES = new Set(['store_coco', 'store_fofo', 'shop_in_shop']);
export const POS_ROLES = new Set(['owner', 'admin', 'manager', 'member']);
export const MANAGERS = new Set(['owner', 'admin', 'manager']);
const DIGITS = /^[6-9][0-9]{9}$/;

export async function store(c: Ctx, id: string) {
  const s = (
    await rows<{
      ou: string;
      kind: string;
      active: boolean;
      policy: unknown;
      name: string;
    }>(
      c.tx,
      sql`select ou_id ou,kind,active,policy,name from erp_site where id=${id}`,
    )
  )[0];
  if (!s) fail('SITE_NOT_FOUND', 404);
  if (!s.active) fail('SITE_INACTIVE');
  if (!STORES.has(s.kind)) fail('NOT_A_STORE');
  // Store access: staff given particular stores work only there.
  if (c.role !== 'owner' && c.role !== 'admin') {
    const mine = await rows<{ site: string }>(
      c.tx,
      sql`select site_id site from erp_site_user where user_id=${c.user}`,
    );
    if (mine.length && !mine.some((m) => m.site === id))
      fail('STORE_NOT_ALLOWED', 403);
  }
  return { ...s, policy: sitePolicy.parse(s.policy ?? {}) };
}

async function openDay(c: Ctx, site: string) {
  return (
    await rows<{ id: string; date: string; float: string }>(
      c.tx,
      sql`select id,business_date::text date,opening_float float from erp_pos_day where site_id=${site} and status='open'`,
    )
  )[0];
}

// ---- Promotions -----------------------------------------------------------------

type SlabRow = {
  min: number;
  max?: number;
  percentBp?: number;
  amount?: number;
};
const toSlabs = (s: SlabRow[]) =>
  s.map((x) => ({
    min: x.min,
    max: x.max,
    benefit:
      x.percentBp !== undefined
        ? ({ kind: 'percent', bp: x.percentBp } as const)
        : ({ kind: 'amount', paise: x.amount as number } as const),
  }));

async function activePromotions(
  c: Ctx,
  site: string,
  date: string,
  includeTest: boolean,
): Promise<SlabPromotion[]> {
  const found = await rows<{
    id: string;
    basis: 'mrp' | 'net';
    buy: string[];
    get: string[] | null;
    slabs: SlabRow[];
  }>(
    c.tx,
    sql`select id,basis,buy_styles buy,get_styles get,slabs from erp_promotion where ${site}::uuid=any(sites) and starts_on<=${date}::date and ends_on>=${date}::date and (status='active' or (${includeTest} and status='test')) order by priority,code`,
  );
  return found.map((p) => ({
    id: p.id,
    basis: p.basis,
    buyPool: new Set(p.buy),
    getPool: p.get ? new Set(p.get) : undefined,
    slabs: toSlabs(p.slabs),
  }));
}

const arr = (ids: string[]) => `{${ids.join(',')}}`;

export async function promotion(c: Ctx, x: Cmd<'promotion'>) {
  if (x.endsOn < x.startsOn) fail('PROMOTION_DATES_INVERTED');
  guard(() => validateSlabs(toSlabs(x.slabs)));
  const styles = [...new Set([...x.buyStyles, ...(x.getStyles ?? [])])];
  const found = await rows<{ n: number }>(
    c.tx,
    sql`select count(*)::int n from erp_style where id = any(${arr(styles)}::uuid[])`,
  );
  if (found[0]?.n !== styles.length) fail('STYLE_NOT_FOUND', 404);
  const sites = [...new Set(x.sites)];
  const kinds = await rows<{ kind: string }>(
    c.tx,
    sql`select kind from erp_site where id = any(${arr(sites)}::uuid[])`,
  );
  if (kinds.length !== sites.length) fail('SITE_NOT_FOUND', 404);
  if (kinds.some((k) => !STORES.has(k.kind))) fail('NOT_A_STORE');
  if (!x.id) {
    const id = v7();
    await c.tx.execute(
      sql`insert into erp_promotion(id,org_id,created_by,updated_by,code,name,basis,buy_styles,get_styles,slabs,sites,starts_on,ends_on,priority,status)values(${id},${c.org},${c.user},${c.user},${x.code},${x.name},${x.basis},${arr(x.buyStyles)}::uuid[],${x.getStyles ? arr(x.getStyles) : null}::uuid[],${JSON.stringify(x.slabs)}::jsonb,${arr(sites)}::uuid[],${x.startsOn},${x.endsOn},${x.priority},${x.status})`,
    );
    return { id };
  }
  const cur = (
    await rows<{
      code: string;
      basis: string;
      buy: string[];
      get: string[] | null;
    }>(
      c.tx,
      sql`select code,basis,buy_styles buy,get_styles get from erp_promotion where id=${x.id}`,
    )
  )[0];
  if (!cur) fail('PROMOTION_NOT_FOUND', 404);
  const same = (a: string[] | null, b: string[] | undefined) =>
    [...(a ?? [])].sort().join() === [...(b ?? [])].sort().join();
  // What a promotion is about is fixed once made: a different pool is a new promotion.
  if (
    cur.code !== x.code ||
    cur.basis !== x.basis ||
    !same(cur.buy, x.buyStyles) ||
    !same(cur.get, x.getStyles)
  )
    fail('PROMOTION_POOL_LOCKED');
  const done = await c.tx.execute(
    sql`update erp_promotion set name=${x.name},slabs=${JSON.stringify(x.slabs)}::jsonb,sites=${arr(sites)}::uuid[],starts_on=${x.startsOn},ends_on=${x.endsOn},priority=${x.priority},status=${x.status},version=version+1,updated_at=now(),updated_by=${c.user} where id=${x.id} and version=${x.version ?? 0}`,
  );
  if (!done.rowCount) fail('VERSION_CONFLICT', 409);
  return { id: x.id };
}

export async function promotions(c: Ctx) {
  return {
    promotions: await rows(
      c.tx,
      sql`select p.id,p.code,p.name,p.basis,p.buy_styles "buyStyles",p.get_styles "getStyles",p.slabs,p.sites,p.starts_on::text "startsOn",p.ends_on::text "endsOn",p.priority,p.status,p.version,(select string_agg(s.code,', ' order by s.code) from erp_style s where s.id=any(p.buy_styles)) "buyCodes",(select count(*)::int from erp_bill_line l where l.promotion_id=p.id) uses from erp_promotion p order by p.status='stopped',p.priority,p.code`,
    ),
  };
}

// ---- Pricing ----------------------------------------------------------------------

type Item = {
  id: string;
  style: string;
  hsn: string;
  mrp: string;
  rsp: string;
  active: boolean;
  name: string;
  sku: string;
};

async function itemsById(c: Ctx, ids: string[]) {
  const unique = [...new Set(ids)];
  const found = await rows<Item>(
    c.tx,
    sql`select i.id,i.style_id style,s.hsn,i.mrp,i.rsp,i.active and s.active active,s.name||' '||i.size||' / '||i.colour name,i.sku from erp_item i join erp_style s on s.id=i.style_id where i.id in (${sql.join(
      unique.map((x) => sql`${x}::uuid`),
      sql`,`,
    )})`,
  );
  const map = new Map(found.map((r) => [r.id, r]));
  for (const id of unique) {
    const r = map.get(id);
    if (!r) fail('ITEM_NOT_FOUND', 404);
    if (!r.active) fail('ITEM_INACTIVE');
  }
  return map;
}

type Sold = {
  id: string;
  bill: string;
  ou: string;
  billNo: string;
  item: string;
  style: string;
  qty: number;
  mrp: number;
  price: number;
  rate: number;
  net: number;
  cgst: number;
  sgst: number;
  igst: number;
  cost: number;
  back: {
    qty: number;
    net: number;
    cgst: number;
    sgst: number;
    igst: number;
    cost: number;
  };
};

// Original sale lines with what has already come back against them. Locked per
// line so two counters cannot return the same piece twice.
async function soldLines(c: Ctx, ids: string[]) {
  const map = new Map<string, Sold>();
  if (!ids.length) return map;
  for (const id of [...new Set(ids)].sort())
    await c.tx.execute(
      sql`select pg_advisory_xact_lock(hashtextextended(${'erp-bill-line:' + id},0))`,
    );
  const found = await rows<Record<string, string>>(
    c.tx,
    sql`select l.id,l.bill_id bill,b.ou_id ou,b.doc_no "billNo",l.item_id item,i.style_id style,l.qty,l.mrp,l.price,l.rate,l.net,l.cgst,l.sgst,l.igst,l.cost,
      coalesce(-sum(r.qty),0) bq,coalesce(-sum(r.net),0) bn,coalesce(-sum(r.cgst),0) bc,coalesce(-sum(r.sgst),0) bs,coalesce(-sum(r.igst),0) bi,coalesce(-sum(r.cost),0) bk
      from erp_bill_line l join erp_bill b on b.id=l.bill_id join erp_item i on i.id=l.item_id
      left join erp_bill_line r on r.ref_line_id=l.id
      where l.id in (${sql.join(
        ids.map((x) => sql`${x}::uuid`),
        sql`,`,
      )}) and l.qty>0 group by l.id,b.ou_id,b.doc_no,i.style_id`,
  );
  for (const r of found)
    map.set(
      r.id as string,
      {
        id: r.id as string,
        bill: r.bill as string,
        ou: r.ou as string,
        billNo: r.billNo as string,
        item: r.item as string,
        style: r.style as string,
        ...Object.fromEntries(
          [
            'qty',
            'mrp',
            'price',
            'rate',
            'net',
            'cgst',
            'sgst',
            'igst',
            'cost',
          ].map((k) => [k, Number(r[k])]),
        ),
        back: {
          qty: Number(r.bq),
          net: Number(r.bn),
          cgst: Number(r.bc),
          sgst: Number(r.bs),
          igst: Number(r.bi),
          cost: Number(r.bk),
        },
      } as Sold,
    );
  for (const id of ids) if (!map.has(id)) fail('BILL_LINE_NOT_FOUND', 404);
  return map;
}

// The part of a sold line coming back, in proportion; the last piece back takes
// whatever is left so a fully returned line nets to exactly zero.
function share(o: Sold, qty: number) {
  const left = o.qty - o.back.qty;
  if (qty > left) fail('RETURN_EXCEEDS_SOLD');
  const last = qty === left;
  const part = (k: 'net' | 'cgst' | 'sgst' | 'igst' | 'cost') =>
    last ? o[k] - o.back[k] : mulDiv(o[k], qty, o.qty);
  const net = part('net'),
    cgst = part('cgst'),
    sgst = part('sgst'),
    igst = part('igst');
  return {
    net,
    cgst,
    sgst,
    igst,
    taxable: net - cgst - sgst - igst,
    cost: part('cost'),
  };
}

async function quote(
  c: Ctx,
  s: Awaited<ReturnType<typeof store>>,
  x: {
    site: string;
    date: string;
    lines: { item: string; qty: number; parityOf?: string }[];
    manualBp: number;
    includeTest: boolean;
  },
  sold: Map<string, Sold>,
) {
  const items = await itemsById(
    c,
    x.lines.map((l) => l.item),
  );
  const input: BillLineIn[] = x.lines.map((l, i) => {
    const it = items.get(l.item) as Item;
    const base = {
      id: String(i),
      article: it.style,
      hsn: it.hsn,
      mrp: Number(it.mrp),
      qty: l.qty,
    };
    if (!l.parityOf) return { ...base, price: Number(it.rsp) };
    // Exchange parity: the same article in another size or colour is charged
    // exactly what the customer paid per piece; a different article pays the
    // difference as a normal sale.
    const o = sold.get(l.parityOf);
    if (!o) fail('PARITY_LINE_NOT_RETURNED');
    if (o.style !== it.style) fail('PARITY_DIFFERENT_ARTICLE');
    return { ...base, price: mulDiv(o.net, UNIT, o.qty), fixed: true };
  });
  const promos = await activePromotions(c, x.site, x.date, x.includeTest);
  const rules = await salesRules(c, s.ou);
  const priced = guard(() =>
    priceBill(input, {
      date: x.date,
      promotions: promos,
      manualBp: x.manualBp,
      maxManualBp: s.policy.maxManualDiscountBp,
      rules,
    }),
  );
  return { priced, items, input };
}

export async function price(c: Ctx, x: Cmd<'price'>) {
  if (!x.lines.length && !x.returns.length) fail('EMPTY_BILL');
  const s = await store(c, x.site);
  const sold = await soldLines(c, [
    ...x.returns.map((r) => r.line),
    ...x.lines.flatMap((l) => (l.parityOf ? [l.parityOf] : [])),
  ]);
  const back = x.returns.map((r) => {
    const o = sold.get(r.line) as Sold;
    return {
      line: r.line,
      qty: r.qty,
      item: o.item,
      billNo: o.billNo,
      ...share(o, r.qty),
    };
  });
  const sale = x.lines.length ? await quote(c, s, x, sold) : null;
  const names = await rows<{ id: string; code: string }>(
    c.tx,
    sql`select id,code from erp_promotion where status<>'stopped'`,
  );
  const code = new Map(names.map((n) => [n.id, n.code]));
  const p = sale?.priced;
  const net = (p?.net ?? 0) - back.reduce((a, r) => a + r.net, 0);
  const payable = roundBill(net, s.policy.roundTo);
  return {
    gross: p?.gross ?? 0,
    promoDiscount: p?.promoDiscount ?? 0,
    manualDiscount: p?.manualDiscount ?? 0,
    returned: back.reduce((a, r) => a + r.net, 0),
    net,
    roundOff: payable - net,
    payable,
    modes: s.policy.paymentModes,
    maxManualBp: s.policy.maxManualDiscountBp,
    lines: (p?.lines ?? []).map((l, i) => ({
      ...l,
      item: x.lines[i]?.item,
      name: sale?.items.get(x.lines[i]?.item as string)?.name,
      promotionCode: l.promotion ? code.get(l.promotion) : null,
    })),
    returns: back,
    promotions: (p?.promotions ?? []).map((q) => ({
      ...q,
      code: code.get(q.id),
    })),
  };
}

// ---- Offline counter bills ------------------------------------------------------

type Offline = NonNullable<Cmd<'bill'>['offline']>;
const OFFLINE_TENDERS = new Set(['cash', 'card', 'upi']);
const LATE_MS = 24 * 3_600_000;

// A bill the counter made with no internet has already been printed and handed
// over, so the server keeps it as printed. It prices the bill again with the
// unit prices and offers the counter used, and the totals must match to the
// paisa (a mismatch means a fault or tampering and the bill is refused). What
// has changed since (a price, an offer, the discount cap, the rounding) is
// kept as a flag for the office to look at.
async function offlineQuote(
  c: Ctx,
  s: Awaited<ReturnType<typeof store>>,
  x: Cmd<'bill'>,
  off: Offline,
  flags: Set<string>,
) {
  if (off.lines.length !== x.lines.length) fail('OFFLINE_LINES_MISMATCH');
  const items = await itemsById(
    c,
    x.lines.map((l) => l.item),
  );
  const input: BillLineIn[] = x.lines.map((l, i) => {
    const it = items.get(l.item) as Item;
    const used = off.lines[i] as Offline['lines'][number];
    if (used.price !== Number(it.rsp) || used.mrp !== Number(it.mrp))
      flags.add('PRICE_CHANGED');
    return {
      id: String(i),
      article: it.style,
      hsn: it.hsn,
      mrp: used.mrp,
      price: used.price,
      qty: l.qty,
    };
  });
  const found = off.promotions.length
    ? await rows<{
        id: string;
        basis: 'mrp' | 'net';
        buy: string[];
        get: string[] | null;
        slabs: SlabRow[];
        sites: string[];
        from: string;
        to: string;
        status: string;
      }>(
        c.tx,
        sql`select id,basis,buy_styles buy,get_styles get,slabs,sites,starts_on::text "from",ends_on::text "to",status from erp_promotion where id in (${sql.join(
          off.promotions.map((p) => sql`${p}::uuid`),
          sql`,`,
        )})`,
      )
    : [];
  const byId = new Map(found.map((p) => [p.id, p]));
  // The counter's own order of offers, as it priced the bill.
  const promos: SlabPromotion[] = off.promotions.map((pid) => {
    const p = byId.get(pid);
    if (!p || !p.sites.includes(x.site) || p.from > x.date || p.to < x.date)
      fail('OFFLINE_PROMOTION_INVALID');
    if (p.status !== 'active') flags.add('OFFER_CHANGED');
    return {
      id: p.id,
      basis: p.basis,
      buyPool: new Set(p.buy),
      getPool: p.get ? new Set(p.get) : undefined,
      slabs: toSlabs(p.slabs),
    };
  });
  const current = await activePromotions(c, x.site, x.date, false);
  if (current.map((p) => p.id).join() !== off.promotions.join())
    flags.add('OFFER_CHANGED');
  if (x.manualBp > s.policy.maxManualDiscountBp)
    flags.add('DISCOUNT_ABOVE_CAP');
  if (off.roundTo !== s.policy.roundTo) flags.add('ROUNDING_CHANGED');
  const rules = await salesRules(c, s.ou);
  const priced = guard(() =>
    priceCounterBill(input, {
      date: x.date,
      promotions: promos,
      manualBp: x.manualBp,
      maxManualBp: Math.max(off.maxManualBp, s.policy.maxManualDiscountBp),
      roundTo: off.roundTo,
      rules,
    }),
  );
  if (priced.payable !== off.printedPayable)
    fail('OFFLINE_TOTAL_MISMATCH', 409);
  return { priced, items, input };
}

// ---- Bills -----------------------------------------------------------------------

export async function bill(c: Ctx, x: Cmd<'bill'>) {
  // Offline counters resend: the same client reference returns the same bill.
  const prior = (
    await rows<{ id: string; no: string; payable: string }>(
      c.tx,
      sql`select id,doc_no no,payable from erp_bill where client_ref=${x.clientRef}`,
    )
  )[0];
  if (prior)
    return {
      id: prior.id,
      no: prior.no,
      payable: Number(prior.payable),
      repeated: true,
    };
  if (!x.lines.length && !x.returns.length) fail('EMPTY_BILL');
  const s = await store(c, x.site);
  await periodOpen(c, s.ou, x.date);
  const off = x.offline;
  const flags = new Set<string>();
  let counter: { id: string; prefix: string } | null = null;
  let day: { id: string; date: string } | undefined;
  if (off) {
    // Offline: sales with cash, card or UPI only, on the counter's own series.
    if (x.returns.length || x.lines.some((l) => l.parityOf))
      fail('OFFLINE_NOT_SUPPORTED');
    if (x.tenders.some((t) => !OFFLINE_TENDERS.has(t.mode)))
      fail('OFFLINE_NOT_SUPPORTED');
    if (x.date > istToday()) fail('BILL_DATE_IN_FUTURE');
    const k = await counterById(c, off.counter);
    if (k.site !== x.site) fail('COUNTER_OTHER_STORE');
    if (k.device !== off.device) flags.add('DEVICE_MOVED');
    counter = k;
    const d = (
      await rows<{ id: string; date: string; status: string }>(
        c.tx,
        sql`select id,business_date::text date,status from erp_pos_day where site_id=${x.site} and business_date=${x.date}::date`,
      )
    )[0];
    if (d?.status === 'closed') flags.add('DAY_CLOSED');
    if (!d && s.policy.dayEndRequired) flags.add('NO_DAY');
    day = d;
    if (Date.now() - Date.parse(off.at) > LATE_MS) flags.add('SENT_LATE');
  } else {
    day = await openDay(c, x.site);
    if (day && day.date !== x.date) fail('BILL_DATE_NOT_BUSINESS_DATE', 409);
    if (!day && s.policy.dayEndRequired) fail('DAY_NOT_OPEN', 409);
  }
  await checkSalespeople(
    c,
    x.lines.map((l) => l.salesperson),
    Boolean(off),
  );
  if (x.returns.length && !x.reason) fail('RETURN_REASON_REQUIRED');
  if (new Set(x.returns.map((r) => r.line)).size !== x.returns.length)
    fail('DUPLICATE_LINE');

  const sold = await soldLines(
    c,
    x.returns.map((r) => r.line),
  );
  const refs = new Set([...sold.values()].map((o) => o.bill));
  if (refs.size > 1) fail('ONE_REFERENCE_BILL');
  // A return is a credit against the original GST invoice: same legal entity.
  if ([...sold.values()].some((o) => o.ou !== s.ou))
    fail('REFERENCE_BILL_OTHER_ENTITY');
  const back = x.returns.map((r) => {
    const o = sold.get(r.line) as Sold;
    return { r, o, ...share(o, r.qty) };
  });
  const allowance = new Map(x.returns.map((r) => [r.line, r.qty]));
  for (const l of x.lines)
    if (l.parityOf) {
      const left = allowance.get(l.parityOf);
      if (left === undefined) fail('PARITY_LINE_NOT_RETURNED');
      if (l.qty > left) fail('PARITY_EXCEEDS_RETURN');
      allowance.set(l.parityOf, left - l.qty);
    }

  const sale = !x.lines.length
    ? null
    : off
      ? await offlineQuote(c, s, x, off, flags)
      : await quote(c, s, { ...x, includeTest: false }, sold);
  const p = sale?.priced;
  const net = (p?.net ?? 0) - back.reduce((a, b) => a + b.net, 0);
  const payable = roundBill(net, off ? off.roundTo : s.policy.roundTo);
  const roundOff = payable - net;

  for (const t of x.tenders) {
    // Points are a tender wherever the loyalty program runs.
    if (t.mode !== 'loyalty' && !s.policy.paymentModes.includes(t.mode))
      fail('PAYMENT_MODE_NOT_ALLOWED');
    if (Math.sign(t.amount) !== Math.sign(payable)) fail('TENDER_SIGN');
    if (t.mode === 'credit' && !x.customerPhone) fail('CREDIT_NEEDS_CUSTOMER');
  }
  if (x.customerPhone && !DIGITS.test(x.customerPhone)) fail('INVALID_PHONE');
  if (x.marketingConsent !== undefined && !x.customerPhone)
    fail('CONSENT_NEEDS_CUSTOMER');
  // Gift vouchers: the code goes in the tender's reference; the balance must
  // cover it and the voucher must not have expired. Refunds never go onto a
  // voucher.
  const vouchers: { id: string; amount: number }[] = [];
  for (const t of x.tenders.filter((t) => t.mode === 'gift_voucher')) {
    if (payable < 0) fail('VOUCHER_REFUND_NOT_ALLOWED');
    const code = (t.reference ?? '').trim().toUpperCase();
    const v = (
      await rows<{ id: string; balance: string; expires: string }>(
        c.tx,
        sql`select id,balance,expires_on::text expires from erp_gift_voucher where code=${code} for update`,
      )
    )[0];
    if (!v) fail('VOUCHER_NOT_FOUND', 404);
    if (v.expires < x.date) fail('VOUCHER_EXPIRED');
    const used = vouchers
      .filter((u) => u.id === v.id)
      .reduce((a, u) => a + u.amount, 0);
    if (Number(v.balance) - used < t.amount) fail('VOUCHER_BALANCE_LOW');
    vouchers.push({ id: v.id, amount: t.amount });
  }
  const { change } = guard(() =>
    settleTenders(payable, x.tenders, payable > 0 ? x.cashGiven : undefined),
  );
  const points = await loyalty.planBill(c, {
    ou: s.ou,
    date: x.date,
    phone: x.customerPhone,
    payable,
    tenders: x.tenders,
    refBill: [...refs][0],
    returned: back.reduce((a, b) => a + b.net, 0),
  });

  const id = v7();
  let no: string;
  if (counter && off) {
    no = guard(() => counterDocNo(counter.prefix, x.date, off.seq));
    const taken = await rows<{ id: string }>(
      c.tx,
      sql`select id from erp_bill where ou_id=${s.ou} and doc_no=${no}`,
    );
    if (taken.length) fail('COUNTER_NUMBER_USED', 409);
  } else {
    // A refund is a credit note. It takes the credit note series when the
    // shop has one this year, so GSTR-1 never counts it as an invoice.
    const creditNote =
      payable < 0 &&
      (
        await rows<{ ok: number }>(
          c.tx,
          sql`select 1 ok from erp_number_series where ou_id=${s.ou} and doc_type='credit_note' and fiscal_year=erp_fiscal_year(${x.date}::date)`,
        )
      ).length > 0;
    no = await docNo(c, s.ou, creditNote ? 'credit_note' : 'pos_bill', x.date);
  }
  const costs: number[] = [];
  const short: { item: string; qty: number }[] = [];
  for (const l of x.lines) {
    const out = await issue(c, {
      site: x.site,
      item: l.item,
      date: x.date,
      docType: 'sale',
      doc: id,
      qty: l.qty,
      // An offline bill's goods have already left the store.
      allowNegative: s.policy.negativeStock || !!off,
    });
    costs.push(out.cost);
    if (out.short) short.push({ item: l.item, qty: out.short });
    if (out.short && off && !s.policy.negativeStock) flags.add('OVERSOLD');
  }
  for (const b of back)
    await receive(c, {
      site: x.site,
      item: b.o.item,
      date: x.date,
      source: 'sale_return',
      doc: id,
      qty: b.r.qty,
      value: b.cost,
    });
  const cost =
    costs.reduce((a, v) => a + v, 0) - back.reduce((a, b) => a + b.cost, 0);
  const sum = (k: 'net' | 'taxable' | 'cgst' | 'sgst' | 'igst') =>
    (p?.[k] ?? 0) - back.reduce((a, b) => a + b[k], 0);

  await c.tx.execute(
    sql`insert into erp_bill(id,org_id,created_by,ou_id,site_id,day_id,doc_no,bill_date,client_ref,customer_phone,customer_name,ref_bill_id,reason,gross,promo_discount,manual_bp,manual_discount,net,taxable,cgst,sgst,igst,round_off,payable,cost,counter_id,counter_seq,offline_at,printed_payable,sync_flags)values(${id},${c.org},${c.user},${s.ou},${x.site},${day?.id ?? null},${no},${x.date},${x.clientRef},${x.customerPhone ?? null},${x.customerName ?? null},${[...refs][0] ?? null},${x.reason ?? null},${(p?.gross ?? 0) - back.reduce((a, b) => a + b.net, 0)},${p?.promoDiscount ?? 0},${x.manualBp},${p?.manualDiscount ?? 0},${sum('net')},${sum('taxable')},${sum('cgst')},${sum('sgst')},${sum('igst')},${roundOff},${payable},${cost},${counter?.id ?? null},${off?.seq ?? null},${off?.at ?? null},${off?.printedPayable ?? null},${`{${[...flags].sort().join(',')}}`}::text[])`,
  );
  let n = 0;
  for (const [i, l] of (p?.lines ?? []).entries()) {
    const src = x.lines[i] as (typeof x.lines)[number];
    const inp = sale?.input[i] as BillLineIn;
    await c.tx.execute(
      sql`insert into erp_bill_line(id,org_id,bill_id,line_no,item_id,qty,mrp,price,promotion_id,promo_discount,manual_discount,net,taxable,rate,cgst,sgst,igst,cost,salesperson_id)values(${v7()},${c.org},${id},${++n},${src.item},${src.qty},${inp.mrp},${inp.price},${l.promotion},${l.promoDiscount},${l.manualDiscount},${l.net},${l.taxable},${l.rate},${l.cgst},${l.sgst},${l.igst},${costs[i] ?? 0},${src.salesperson ?? null})`,
    );
  }
  for (const b of back)
    await c.tx.execute(
      sql`insert into erp_bill_line(id,org_id,bill_id,line_no,item_id,qty,mrp,price,net,taxable,rate,cgst,sgst,igst,cost,ref_line_id,salesperson_id)values(${v7()},${c.org},${id},${++n},${b.o.item},${-b.r.qty},${b.o.mrp},${b.o.price},${-b.net},${-b.taxable},${b.o.rate},${-b.cgst},${-b.sgst},${-b.igst},${-b.cost},${b.o.id},(select salesperson_id from erp_bill_line where id=${b.o.id}))`,
    );
  for (const t of x.tenders)
    await c.tx.execute(
      sql`insert into erp_bill_tender(id,org_id,bill_id,mode,amount,reference)values(${v7()},${c.org},${id},${t.mode},${t.amount},${t.reference ?? null})`,
    );
  // One use row per voucher per bill, even when it was split across tenders.
  const perVoucher = new Map<string, number>();
  for (const v of vouchers)
    perVoucher.set(v.id, (perVoucher.get(v.id) ?? 0) + v.amount);
  for (const [voucherId, amount] of perVoucher) {
    await c.tx.execute(
      sql`update erp_gift_voucher set balance=balance-${amount} where id=${voucherId}`,
    );
    await c.tx.execute(
      sql`insert into erp_voucher_use(id,org_id,voucher_id,bill_id,amount)values(${v7()},${c.org},${voucherId},${id},${amount})`,
    );
  }
  const loyaltyPoints = points
    ? await loyalty.applyBill(c, points, id, x.site)
    : null;
  if (x.marketingConsent !== undefined && x.customerPhone) {
    await c.tx.execute(
      sql`insert into erp_shopper_consent(id,org_id,created_by,phone,purpose,granted,source,site_id,bill_id)values(${v7()},${c.org},${c.user},${x.customerPhone},'marketing',${x.marketingConsent},'counter',${x.site},${id})`,
    );
  }
  for (const d of short)
    await c.tx.execute(
      sql`insert into erp_stock_deficit(id,org_id,site_id,item_id,bill_id,on_date,qty,qty_left)values(${v7()},${c.org},${x.site},${d.item},${id},${x.date},${d.qty},${d.qty})`,
    );
  await outbox(c, 'bill.posted', id, {
    unit: s.ou,
    site: x.site,
    date: x.date,
  });
  return {
    id,
    no,
    payable,
    roundOff,
    change,
    net: sum('net'),
    taxable: sum('taxable'),
    cgst: sum('cgst'),
    sgst: sum('sgst'),
    igst: sum('igst'),
    promoDiscount: p?.promoDiscount ?? 0,
    manualDiscount: p?.manualDiscount ?? 0,
    deficits: short.length,
    flags: [...flags].sort(),
    points: loyaltyPoints,
  };
}

export const billLines = (
  where: ReturnType<typeof sql>,
) => sql`select b.id,b.doc_no no,b.bill_date::text date,b.created_at at,st.code site,st.name "siteName",b.customer_phone phone,b.customer_name customer,b.payable,b.net,b.taxable,b.cgst,b.sgst,b.igst,b.round_off "roundOff",b.promo_discount "promoDiscount",b.manual_discount "manualDiscount",b.reason,(select doc_no from erp_bill r where r.id=b.ref_bill_id) "refNo",
 (select coalesce(json_agg(json_build_object('id',l.id,'item',l.item_id,'name',s.name||' '||i.size||' / '||i.colour,'sku',i.sku,'qty',l.qty,'price',l.price,'net',l.net,'rate',l.rate,'promotion',p.code,'returned',coalesce((select -sum(r.qty) from erp_bill_line r where r.ref_line_id=l.id),0)) order by l.line_no),'[]') from erp_bill_line l join erp_item i on i.id=l.item_id join erp_style s on s.id=i.style_id left join erp_promotion p on p.id=l.promotion_id where l.bill_id=b.id) lines,
 (select coalesce(json_agg(json_build_object('mode',t.mode,'amount',t.amount,'reference',t.reference)),'[]') from erp_bill_tender t where t.bill_id=b.id) tenders
 from erp_bill b join erp_site st on st.id=b.site_id where ${where}`;

// Staff given particular stores see only those stores' bills.
export function billScope(c: Ctx) {
  if (c.role === 'owner' || c.role === 'admin') return sql`true`;
  return sql`(not exists(select 1 from erp_site_user u where u.user_id=${c.user}) or b.site_id in (select site_id from erp_site_user u where u.user_id=${c.user}))`;
}

// The printed bill: a GST tax invoice, or a credit note for a refund, with the
// seller, each item's HSN and the tax by rate (Rule 46 and 53). Counter staff
// print only bills of stores they may use.
export async function billPrint(c: Ctx, x: Cmd<'billPrint'>) {
  const b = (
    await rows<{
      legalName: string;
      address: string | null;
      gstin: string | null;
      scheme: GstScheme;
      stateCode: string | null;
      store: string;
      city: string | null;
      no: string;
      date: string;
      at: string;
      phone: string | null;
      name: string | null;
      roundOff: string;
      payable: string;
      refNo: string | null;
      offline: boolean;
      contact: string | null;
    }>(
      c.tx,
      sql`select u.legal_name "legalName",u.address,u.gstin,u.gst_scheme scheme,u.state_code "stateCode",st.name store,st.city,
        b.doc_no no,b.bill_date::text date,b.created_at::text at,b.customer_phone phone,b.customer_name name,
        b.round_off "roundOff",b.payable,(select doc_no from erp_bill r where r.id=b.ref_bill_id) "refNo",
        b.offline_at is not null offline,(select contact from erp_privacy) contact
        from erp_bill b join erp_site st on st.id=b.site_id join erp_org_unit u on u.id=b.ou_id
        where b.id=${x.bill} and ${billScope(c)}`,
    )
  )[0];
  if (!b) fail('BILL_NOT_FOUND', 404);
  const lines = await rows<Record<string, string>>(
    c.tx,
    sql`select s.name||' '||i.size||' / '||i.colour name,s.hsn,l.qty,l.price,(l.promo_discount+l.manual_discount) discount,l.taxable,l.rate,l.cgst,l.sgst,l.igst
      from erp_bill_line l join erp_item i on i.id=l.item_id join erp_style s on s.id=i.style_id where l.bill_id=${x.bill} order by l.line_no`,
  );
  const tenders = await rows<{ mode: string; amount: string }>(
    c.tx,
    sql`select mode,sum(amount) amount from erp_bill_tender where bill_id=${x.bill} group by mode order by mode`,
  );
  return guard(() =>
    invoiceView({
      seller: {
        legalName: b.legalName,
        address: b.address,
        gstin: b.gstin,
        stateCode: b.stateCode,
        store: b.store,
        city: b.city,
        scheme: b.scheme,
      },
      no: b.no,
      date: b.date,
      at: b.at,
      customer: { phone: b.phone, name: b.name },
      lines: lines.map((l) => ({
        name: String(l.name),
        hsn: String(l.hsn),
        qty: Number(l.qty),
        price: Number(l.price),
        discount: Number(l.discount),
        taxable: Number(l.taxable),
        rate: Number(l.rate),
        cgst: Number(l.cgst),
        sgst: Number(l.sgst),
        igst: Number(l.igst),
      })),
      roundOff: Number(b.roundOff),
      payable: Number(b.payable),
      tenders: tenders.map((t) => ({ mode: t.mode, amount: Number(t.amount) })),
      refNo: b.refNo,
      duplicate: x.duplicate,
      offline: b.offline,
      contact: b.contact,
    }),
  );
}

export async function findBill(c: Ctx, x: Cmd<'findBill'>) {
  const q = x.q.trim();
  const scope = billScope(c);
  return {
    bills: await rows(
      c.tx,
      DIGITS.test(q)
        ? sql`${billLines(sql`b.customer_phone=${q} and ${scope}`)} order by b.created_at desc limit 20`
        : sql`${billLines(sql`upper(b.doc_no)=${q.toUpperCase()} and ${scope}`)} order by b.created_at desc limit 20`,
    ),
  };
}

export async function bills(c: Ctx, x: Cmd<'bills'>) {
  await store(c, x.site);
  return {
    bills: await rows(
      c.tx,
      sql`${billLines(sql`b.site_id=${x.site} and b.bill_date=${x.date}::date`)} order by b.created_at desc limit 300`,
    ),
  };
}

// ---- Day open, petty cash, day close (till-to-bank) -------------------------------

export async function dayOpen(c: Ctx, x: Cmd<'dayOpen'>) {
  const s = await store(c, x.site);
  // A day dated ahead would print bills that sync refuses later.
  if (x.date > istToday()) fail('DAY_DATE_IN_FUTURE');
  await periodOpen(c, s.ou, x.date);
  if (await openDay(c, x.site)) fail('DAY_ALREADY_OPEN', 409);
  const last = (
    await rows<{ date: string }>(
      c.tx,
      sql`select max(business_date)::text date from erp_pos_day where site_id=${x.site}`,
    )
  )[0]?.date;
  if (last && x.date <= last) fail('DAY_ALREADY_CLOSED', 409);
  const id = v7();
  await c.tx.execute(
    sql`insert into erp_pos_day(id,org_id,created_by,site_id,business_date,opening_float)values(${id},${c.org},${c.user},${x.site},${x.date},${x.openingFloat})`,
  );
  // The float the last close kept in the drawer is already cash in hand.
  // Anything more (or less) moved between the bank and the drawer.
  const kept = Number(
    (
      await rows<{ f: string | null }>(
        c.tx,
        sql`select float_retained f from erp_pos_day where site_id=${x.site} and status='closed' order by business_date desc limit 1`,
      )
    )[0]?.f ?? 0,
  );
  const moved = x.openingFloat - kept;
  // Its own id: the day id is already the close's journal source.
  if (moved)
    await outbox(c, 'day.opened', v7(), {
      unit: s.ou,
      site: x.site,
      date: x.date,
      day: id,
      moved,
    });
  return { id };
}

async function expectedCash(c: Ctx, dayId: string) {
  const r = (
    await rows<{ float: string; cash: string; petty: string; gv: string }>(
      c.tx,
      sql`select d.opening_float float,
        coalesce((select sum(t.amount) from erp_bill_tender t join erp_bill b on b.id=t.bill_id where b.day_id=d.id and t.mode='cash'),0) cash,
        coalesce((select sum(amount) from erp_petty_cash where day_id=d.id),0) petty,
        coalesce((select sum(value) from erp_gift_voucher where day_id=d.id and mode='cash'),0) gv
        from erp_pos_day d where d.id=${dayId}`,
    )
  )[0];
  return (
    Number(r?.float ?? 0) +
    Number(r?.cash ?? 0) +
    Number(r?.gv ?? 0) -
    Number(r?.petty ?? 0)
  );
}

export async function pettyCash(c: Ctx, x: Cmd<'pettyCash'>) {
  const s = await store(c, x.site);
  const day = await openDay(c, x.site);
  if (!day) fail('DAY_NOT_OPEN', 409);
  const heads = s.policy.pettyCashHeads;
  if (
    heads.length &&
    !heads.some((h) => h.toLowerCase() === x.head.toLowerCase())
  )
    fail('PETTY_HEAD_UNKNOWN');
  await c.tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(${'erp-day:' + day.id},0))`,
  );
  if ((await expectedCash(c, day.id)) < x.amount)
    fail('PETTY_EXCEEDS_CASH', 409);
  const id = v7();
  await c.tx.execute(
    sql`insert into erp_petty_cash(id,org_id,created_by,day_id,site_id,on_date,head,amount,narration)values(${id},${c.org},${c.user},${day.id},${x.site},${day.date},${x.head},${x.amount},${x.narration ?? null})`,
  );
  await outbox(c, 'petty.posted', id, {
    unit: s.ou,
    site: x.site,
    date: day.date,
    amount: x.amount,
    head: x.head,
  });
  return { id };
}

export async function dayClose(c: Ctx, x: Cmd<'dayClose'>) {
  const s = await store(c, x.site);
  const day = await openDay(c, x.site);
  if (!day) fail('DAY_NOT_OPEN', 409);
  await c.tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(${'erp-day:' + day.id},0))`,
  );
  if (x.counted !== x.deposited + x.floatRetained) fail('COUNT_MISMATCH');
  const expected = await expectedCash(c, day.id);
  const variance = x.counted - expected;
  if (variance && !x.note) fail('VARIANCE_NOTE_REQUIRED');
  await c.tx.execute(
    sql`update erp_pos_day set status='closed',closed_at=now(),closed_by=${c.user},cash_expected=${expected},counted=${x.counted},deposited=${x.deposited},float_retained=${x.floatRetained},variance=${variance},note=${x.note ?? null} where id=${day.id}`,
  );
  await outbox(c, 'day.closed', day.id, {
    unit: s.ou,
    site: x.site,
    date: day.date,
    deposited: x.deposited,
    variance,
  });
  return { id: day.id, expected, variance };
}

export async function dayReport(c: Ctx, x: Cmd<'day'>) {
  await store(c, x.site);
  const d = (
    await rows<Record<string, unknown>>(
      c.tx,
      x.date
        ? sql`select id,business_date::text date,status,opening_float "openingFloat",cash_expected "cashExpected",counted,deposited,float_retained "floatRetained",variance,note from erp_pos_day where site_id=${x.site} and business_date=${x.date}::date`
        : sql`select id,business_date::text date,status,opening_float "openingFloat",cash_expected "cashExpected",counted,deposited,float_retained "floatRetained",variance,note from erp_pos_day where site_id=${x.site} order by status='open' desc,business_date desc limit 1`,
    )
  )[0];
  const lastFloat = (
    await rows<{ f: string }>(
      c.tx,
      sql`select float_retained f from erp_pos_day where site_id=${x.site} and status='closed' order by business_date desc limit 1`,
    )
  )[0]?.f;
  if (!d) return { day: null, lastFloat: Number(lastFloat ?? 0) };
  const id = d.id as string;
  const [totals] = await rows<Record<string, string>>(
    c.tx,
    sql`select count(*)::int bills,coalesce(sum(payable) filter (where payable>0),0) sales,coalesce(-sum(payable) filter (where payable<0),0) refunds,coalesce(sum(cgst+sgst+igst),0) tax,coalesce(sum(cost),0) cost from erp_bill where day_id=${id}`,
  );
  const modes = await rows(
    c.tx,
    sql`select t.mode,sum(t.amount) amount,count(*)::int n from erp_bill_tender t join erp_bill b on b.id=t.bill_id where b.day_id=${id} group by t.mode order by t.mode`,
  );
  const petty = await rows(
    c.tx,
    sql`select id,head,amount,narration,created_at at from erp_petty_cash where day_id=${id} order by created_at`,
  );
  return {
    day: d,
    totals,
    modes,
    petty,
    expected: await expectedCash(c, id),
    lastFloat: Number(lastFloat ?? 0),
  };
}

// ---- Gift vouchers and store access -----------------------------------------------

const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
function voucherCode() {
  const bytes = crypto.getRandomValues(new Uint8Array(10));
  return 'GV' + [...bytes].map((b) => ALPHABET[b % ALPHABET.length]).join('');
}

export async function voucherSell(c: Ctx, x: Cmd<'voucherSell'>) {
  const s = await store(c, x.site);
  const day = await openDay(c, x.site);
  if (!day && s.policy.dayEndRequired) fail('DAY_NOT_OPEN', 409);
  if (!s.policy.paymentModes.includes(x.mode)) fail('PAYMENT_MODE_NOT_ALLOWED');
  const date = day?.date ?? new Date().toISOString().slice(0, 10);
  await periodOpen(c, s.ou, date);
  const expires = new Date(Date.parse(date) + x.validDays * 86_400_000)
    .toISOString()
    .slice(0, 10);
  const id = v7(),
    code = voucherCode();
  await c.tx.execute(
    sql`insert into erp_gift_voucher(id,org_id,created_by,code,site_id,day_id,sold_on,expires_on,value,balance,mode,reference)values(${id},${c.org},${c.user},${code},${x.site},${day?.id ?? null},${date},${expires},${x.value},${x.value},${x.mode},${x.reference ?? null})`,
  );
  await outbox(c, 'voucher.sold', id, {
    unit: s.ou,
    site: x.site,
    date,
    value: x.value,
    mode: x.mode,
    code,
  });
  return { id, code, value: x.value, expiresOn: expires };
}

export async function voucher(c: Ctx, x: Cmd<'voucher'>) {
  const v = (
    await rows<Record<string, unknown>>(
      c.tx,
      sql`select code,value,balance,sold_on::text "soldOn",expires_on::text "expiresOn" from erp_gift_voucher where code=${x.code}`,
    )
  )[0];
  if (!v) fail('VOUCHER_NOT_FOUND', 404);
  return v;
}

export async function staff(c: Ctx) {
  const people = await rows<{
    id: string;
    name: string | null;
    email: string;
    role: string;
  }>(
    c.tx,
    sql`select p.id,p.full_name name,p.email::text email,m.role from app_org_member_profiles(${c.org}) p join org_member m on m.user_id=p.id and m.org_id=${c.org} order by m.role,p.email`,
  );
  const access = await rows<{ user: string; site: string }>(
    c.tx,
    sql`select user_id "user",site_id site from erp_site_user`,
  );
  return {
    staff: people.map((p) => ({
      ...p,
      sites: access.filter((a) => a.user === p.id).map((a) => a.site),
    })),
  };
}

export async function siteAccess(c: Ctx, x: Cmd<'siteAccess'>) {
  const member = (
    await rows<{ role: string }>(
      c.tx,
      sql`select role from org_member where org_id=${c.org} and user_id=${x.user}`,
    )
  )[0];
  if (!member) fail('NOT_A_MEMBER', 404);
  const sites = [...new Set(x.sites)];
  for (const site of sites) await store(c, site);
  await c.tx.execute(sql`delete from erp_site_user where user_id=${x.user}`);
  for (const site of sites)
    await c.tx.execute(
      sql`insert into erp_site_user(org_id,site_id,user_id,created_by)values(${c.org},${site},${x.user},${c.user})`,
    );
  return { user: x.user, sites };
}
