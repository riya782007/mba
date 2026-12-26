import { quote, type Snapshot } from '@mba/billing';
import {
  billingSettings,
  type CheckoutRequest,
  type SiteSettings,
} from '@mba/contracts';
import { sql } from 'drizzle-orm';
import { v7 } from 'uuid';

import { initial } from './billing';
import { BillingBook, fail } from './billing-book';
import { postWebsiteOrder } from './erp-channels';
import { first, live, rows, type Tx } from './website-catalogue';
import { allocateStock, type Rack, unseal } from './website-core';

async function racks(tx: Tx, ids: string[]) {
  return rows<Rack>(
    tx,
    sql`select v.id variant,r.id rack,r.code location,s.pieces::float8 pieces from stock s join variant v on v.id=s.variant_id join rack r on r.id=s.rack_id where v.id=any(${sql.param(ids)}::uuid[]) and s.pieces>0 order by r.code,r.id`,
  );
}
export async function retailQuote(
  tx: Tx,
  s: SiteSettings,
  x: Pick<CheckoutRequest, 'lines' | 'buyer' | 'attribution'>,
) {
  const ids = x.lines.map((l) => l.variant);
  const products = await live(tx, ids);
  const positions = await racks(tx, ids);
  const config = billingSettings.parse(
    (
      await first<{ config: unknown }>(
        tx,
        sql`select config from billing_settings`,
      )
    )?.config ?? initial(s.name),
  );
  const seller = config.seller,
    place = x.buyer.state;
  const tax = seller.gstin ? 'inclusive' : 'none';
  if (
    seller.gstin &&
    (!seller.state || !seller.address || !seller.gstin.startsWith(seller.state))
  )
    return fail('GST_DETAILS');
  const lines = x.lines.flatMap((l) => {
    const p = products.find((i) => i.variant === l.variant);
    const split = allocateStock(positions, l.variant, l.pieces);
    if (!p?.retail || p.rate < 1 || !split) return fail('STOCK_SHORT', 409);
    const code = config.taxes[l.variant] ?? config.tax;
    if (seller.gstin && !code) return fail('GST_DETAILS');
    return split.map((r) => ({
      ...r,
      rate: p.rate,
      colour: p.colour,
      name: p.name,
      sku: p.sku,
      article: '',
      bps: code?.bps ?? 0,
      hsn: code?.hsn ?? '',
    }));
  });
  const totals = quote(lines, {
    tax,
    interstate: place !== seller.state,
    courier: s.shipping,
  });
  const snapshot: Snapshot = {
    lines,
    seller,
    tax,
    place,
    counter: 'Website',
    salesperson: 'Website',
    tier: 'retail',
    totals,
    discount: 0,
    fixed: 0,
    packing: 0,
    adjustment: 0,
    tcs: 0,
    courier: s.shipping,
  };
  return {
    ...snapshot,
    account: s.account,
    ...(x.attribution ? { attribution: x.attribution } : {}),
  };
}
type Order = {
  id: string;
  state: string;
  destination: Buffer;
  snapshot: Snapshot & { account: string };
};
export async function decide(
  tx: Tx,
  org: string,
  user: string,
  id: string,
  accept: boolean,
) {
  const o = await first<Order>(
    tx,
    sql`select id,state,destination,snapshot from website_order where id=${id} for update`,
  );
  if (!o) return fail('NOT_FOUND', 404);
  if (!['paid', 'shortage'].includes(o.state)) {
    if (
      (accept && o.state === 'accepted') ||
      (!accept && o.state === 'refund_due')
    )
      return { state: o.state };
    return fail('INVALID_STATE', 409);
  }
  let state = 'refund_due',
    bill: string | null = null;
  if (accept) {
    const snapshot = o.snapshot,
      positions = await racks(
        tx,
        snapshot.lines.map((l) => l.variant),
      );
    // Retain the original tax split. Reallocate only if the quoted racks no longer suffice.
    const lines: Snapshot['lines'] = [];
    let short = false;
    for (const l of snapshot.lines) {
      const ordered = positions
        .filter((p) => p.pieces > 0)
        .sort((a, b) => Number(b.rack === l.rack) - Number(a.rack === l.rack));
      const allocation = allocateStock(ordered, l.variant, l.pieces);
      if (!allocation) {
        short = true;
        break;
      }
      for (const r of allocation) {
        const row = positions.find(
          (p) => p.variant === r.variant && p.rack === r.rack,
        );
        if (!row) return fail('INVALID_STOCK');
        row.pieces -= r.pieces;
        lines.push({ ...l, ...r });
      }
    }
    if (short) state = 'shortage';
    else {
      const totals = quote(lines, {
        tax: snapshot.tax,
        interstate: snapshot.place !== snapshot.seller.state,
        courier: snapshot.courier,
      });
      const saved = snapshot.totals;
      if (
        totals.grand !== saved.grand ||
        totals.base !== saved.base ||
        totals.round !== saved.round ||
        totals.cgst !== saved.cgst ||
        totals.igst !== saved.igst ||
        totals.sgst !== saved.sgst
      )
        return fail('TAX_SPLIT_CHANGED', 409);
      const buyer = JSON.parse(
        unseal(o.destination, org + id),
      ) as CheckoutRequest['buyer'];
      const billingRow = await first<{ config: unknown; version: number }>(
        tx,
        sql`select config,version from billing_settings`,
      );
      const config = billingRow
        ? billingSettings.parse(billingRow.config)
        : initial(snapshot.seller.name);
      const book = new BillingBook({
        tx,
        org,
        user,
        shop: snapshot.seller.name,
        owner: true,
        actions: [],
        config,
        key: id,
        version: billingRow?.version ?? 0,
      });
      bill = await book.acceptWebsite(
        id,
        {
          ...snapshot,
          lines,
          totals,
          buyer: { ...buyer, id: v7(), gstin: '' },
        },
        snapshot.account,
      );
      state = 'accepted';
    }
  }
  await tx.execute(
    sql`update website_order set state=${state},bill_id=${bill},updated_by=${user},updated_at=now(),version=version+1 where id=${id}`,
  );
  // Shops on the ERP: the sale also lands in ERP stock, GST and the books.
  const erp =
    state === 'accepted'
      ? await postWebsiteOrder({ tx, org, user, role: 'website' }, id)
      : null;
  return { state, bill, ...(erp ? { erp: erp.status } : {}) };
}
export async function inbox(tx: Tx, org: string) {
  const orders = await rows<
    Order & {
      amount: number;
      provider: string;
      created: string;
      captured: number;
      refunded: number;
      captures: number;
    }
  >(
    tx,
    sql`select o.id,o.state,o.amount_paise::float8 amount,o.provider_order provider,o.created_at::text created,o.destination,o.snapshot,
      coalesce((select sum(e.amount_paise)::float8 from website_event e where e.order_id=o.id and e.kind='captured'),0) captured,
      coalesce((select sum(e.amount_paise)::float8 from website_event e where e.order_id=o.id and e.kind='refunded'),0) refunded,
      coalesce((select count(*)::int from website_event e where e.order_id=o.id and e.kind='captured'),0) captures
      from website_order o where o.state not in ('unpaid','creating')
      order by o.state in ('paid','shortage','refund_due','review') desc,o.created_at desc limit 250`,
  );
  return orders.map(({ destination, captures, ...o }) => ({
    ...o,
    reconciliation:
      o.state === 'review' ||
      captures > 1 ||
      (captures > 0 && o.captured !== o.amount) ||
      (o.refunded > 0 && o.state !== 'refunded') ||
      o.refunded > o.amount,
    buyer: JSON.parse(
      unseal(destination, org + o.id),
    ) as CheckoutRequest['buyer'],
  }));
}
