import { ratio } from '@mba/billing';
import type { CatalogueCommand } from '@mba/contracts';
import { normalize } from '@mba/labels';
import { sql } from 'drizzle-orm';
import { v7 } from 'uuid';

import { fail } from './billing-book';
import { type CatalogueSession, conflict } from './catalogue';

export function step(variant: string, rack: string, delta: number) {
  return { variant, rack, delta, movement: v7(), stockId: v7() };
}
type Unit = { line: string | null; quantity: number; age: number };
type Movement = {
  line: string | null;
  receipt: string | null;
  delta: number;
  kind: string;
  variant: string;
  rack: string;
  bill: string;
  operation: string;
  seq: number;
};
type Bucket = { variant: string; rack: string; lots: Unit[] };
// A sale consumes available lots, never the pieces already reserved for a different bill.
// Unlinked positive corrections and customer returns are not proof of a supplier receipt.
export function trace(movements: Movement[]) {
  const stock = new Map<string, Bucket>(),
    escrow = new Map<string, Unit[]>();
  for (const m of movements) {
    const key = m.variant + '/' + m.rack;
    const bucket = stock.get(key) ?? {
      variant: m.variant,
      rack: m.rack,
      lots: [] as Unit[],
    };
    stock.set(key, bucket);
    const lots = bucket.lots;
    const link = m.kind === 'move' ? m.operation : key + '/' + m.bill;
    if (m.delta > 0) {
      if (m.kind === 'release' || m.kind === 'move') {
        const held = escrow.get(link) ?? [];
        lots.push(...take(held, m.delta, null));
        lots.sort((a, b) => a.age - b.age);
      } else lots.push({ line: m.line, quantity: m.delta, age: m.seq });
    } else {
      const used = take(lots, -m.delta, m.receipt);
      if (m.kind === 'reserve' || m.kind === 'move')
        escrow.set(link, [...(escrow.get(link) ?? []), ...used]);
    }
  }
  return [...stock.values()];
}
function take(lots: Unit[], n: number, line: string | null) {
  const used: Unit[] = [];
  for (const lot of lots) {
    if (!n) break;
    if (line && lot.line !== line) continue;
    const quantity = Math.min(n, lot.quantity);
    used.push({ ...lot, quantity });
    n -= quantity;
    lot.quantity -= quantity;
  }
  if (n) return conflict('UNTRACEABLE');
  while (lots[0]?.quantity === 0) lots.shift();
  return used;
}
function checked(n: number) {
  if (!Number.isSafeInteger(n) || n < 0 || n > 99999999999)
    return fail('INVALID_TOTAL');
  return n;
}
export async function supplier(
  s: CatalogueSession,
  x: Extract<
    CatalogueCommand,
    {
      action:
        'purchase' | 'purchases' | 'openReturn' | 'supplierReturn' | 'cancel';
    }
  >,
) {
  s.need('cost');
  if (x.action === 'purchases') {
    if (!s.actions.some((a) => a === 'purchase' || a === 'supplierReturn'))
      return fail('FORBIDDEN', 403);
    const documents =
      await s.rows(sql`select p.id,p.bill,p.bill_date::text date,su.name supplier,p.goods_paise::float8 goods,p.tax_paise::float8 tax,p.freight_paise::float8 freight,
 coalesce((o.payload->>'adjustment')::int,0) adjustment,o.payload->'payments' payments,
 coalesce((o.result->>'due')::float8,p.payable_paise::float8)-credits.total due,credits.total credit,credits.cancelled,
 (select jsonb_agg(jsonb_build_object('id',l.id,'sku',v.sku,'variant',v.id,'rack',m.rack_id,'pieces',l.pieces,'goods',l.line_paise,'returned',coalesce((select -sum(delta) from stock_movement where receipt_line=l.id),0)) order by l.position)
 from purchase_line l join stock_movement m on l.id=m.line_id join variant v on v.id=l.variant_id where l.purchase_id=p.id) lines
 from purchase p join supplier su on su.id=p.supplier_id left join catalogue_operation o on o.id=p.id and o.action='purchase'
 cross join lateral (select coalesce(sum((result->>'credit')::bigint),0)::float8 total,coalesce(bool_or(action='cancel'),false) cancelled from catalogue_operation where payload->>'purchase'=p.id::text)credits
 where (${x.before ?? null}::uuid is null or p.id<${x.before ?? null}::uuid) order by p.id desc limit 50`);
    const returns = await s.rows(
      sql`select created_at::text date,payload->>'supplier' supplier,payload->>'reason' reason,payload->>'purchase' purchase,(result->>'credit')::float8 credit from catalogue_operation where action in ('cancel','openReturn','supplierReturn') order by id desc limit 50`,
    );
    return { documents, returns };
  }
  s.need(x.action);
  if (x.action === 'purchase') {
    const steps = x.lines.map((l) => {
      const qty = l.quantity * l.pack;
      if (qty > 9999999) return fail('INVALID_QUANTITY');
      return { ...l, ...step(l.variant, l.rack, qty), line: v7() };
    });
    const goods = checked(
      steps.reduce((n, l) => n + checked(l.quantity * l.cost), 0),
    );
    const gross = checked(goods + x.packing + x.shipping + x.tax);
    let due = checked(gross + x.adjustment);
    if (!due) return fail('INVALID_TOTAL');
    if (x.payments.length) {
      s.need('payment');
      const methods = (
        await s.rows<{ methods: { name: string }[] }>(
          sql`select config->'methods' methods from billing_settings`,
        )
      )[0]?.methods ?? [{ name: 'Cash' }];
      for (const payment of x.payments) {
        if (!methods.some((m) => m.name === payment.account))
          return fail('INVALID_METHOD');
        due = checked(due - payment.amount);
      }
    }
    return s.record(
      {
        steps,
        goods,
        gross,
        billKey: normalize(x.bill),
        supplierKey: normalize(x.supplier),
      },
      { id: s.op, due },
    );
  }
  if (x.action === 'openReturn') {
    if (
      !(
        await s.rows(
          sql`select 1 from supplier where identity_key=${normalize(x.supplier)}`,
        )
      ).length
    )
      return fail('INVALID_SUPPLIER');
    return s.record(
      { steps: [step(x.variant, x.rack, -x.pieces)] },
      { id: s.op, credit: x.credit },
    );
  }
  const lines = await s.rows<{
    id: string;
    purchase: string;
    pieces: number;
    value: number;
    prior: number;
    tax: number;
    charges: number;
    usedTax: number;
    usedCharges: number;
    cancelled: boolean;
  }>(sql`select l.id,l.purchase_id purchase,l.pieces,l.line_paise::float8 value,
 coalesce((select -sum(delta) from stock_movement where receipt_line=l.id),0)::int prior,p.tax_paise::float8 tax,p.freight_paise::float8 charges,
 c.* from purchase_line l join purchase p on p.id=l.purchase_id cross join lateral
 (select coalesce(sum((payload->>'tax')::int),0)::float8 "usedTax",coalesce(sum((payload->>'charges')::int),0)::float8 "usedCharges",coalesce(bool_or(action='cancel'),false) cancelled from catalogue_operation where payload->>'purchase'=p.id::text)c
 where ${x.action === 'cancel' ? sql`l.purchase_id=${x.id}` : sql`l.id=${x.line}`} order by l.position`);
  const doc = lines[0] ?? conflict();
  if (doc.cancelled) return conflict();
  const stock = trace(
    await s.rows<Movement>(
      sql`with recursive related(variant_id) as (
        select distinct variant_id from purchase_line where id in (${sql.join(
          lines.map((l) => sql`${l.id}`),
          sql`,`,
        )})
        union
        select distinct m2.variant_id from related r
        join stock_movement m1 on m1.variant_id=r.variant_id and m1.operation_id is not null
        join stock_movement m2 on m2.operation_id=m1.operation_id
      )
      select m.ordinal::float8 seq,m.variant_id variant,m.rack_id rack,m.kind,m.line_id line,m.receipt_line receipt,m.bill_id bill,m.operation_id operation,m.delta
      from catalogue_stream m where m.variant_id in (select variant_id from related) order by m.ordinal`,
    ),
  );
  const steps = [];
  let credit = 0;
  for (const line of lines) {
    let count = 0;
    for (const b of stock) {
      if (x.action === 'supplierReturn' && b.rack !== x.rack) continue;
      const available = b.lots.reduce(
        (n, l) => n + (l.line === line.id ? l.quantity : 0),
        0,
      );
      const qty =
        x.action === 'cancel'
          ? available
          : Math.min(available, x.pieces - count);
      if (!qty) continue;
      count += qty;
      steps.push({ ...step(b.variant, b.rack, -qty), receipt: line.id });
    }
    if (x.action === 'supplierReturn' && count !== x.pieces)
      return conflict('STOCK_SHORT');
    credit +=
      ratio(line.value, line.prior + count, line.pieces) -
      ratio(line.value, line.prior, line.pieces);
  }
  if (!steps.length) return conflict('STOCK_SHORT');
  if (x.action === 'supplierReturn') {
    if (
      x.tax + doc.usedTax > doc.tax ||
      x.charges + doc.usedCharges > doc.charges
    )
      return fail('INVALID_CREDIT');
    credit += x.tax + x.charges;
  }
  return s.record(
    { steps, purchase: doc.purchase },
    { id: s.op, credit: checked(credit) },
  );
}
