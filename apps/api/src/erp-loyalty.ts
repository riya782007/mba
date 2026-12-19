import { type ErpCommand } from '@mba/contracts';
import {
  checkLoyaltyRule,
  expiredLots,
  expiryOf,
  type LoyaltyRule,
  maxRedeem,
  pointBalance,
  type PointLot,
  pointsEarned,
  pointsToReverse,
  type PointUse,
  redeemPoints,
  refundPoints,
  takeBack,
} from '@mba/erp-core';
import { sql } from 'drizzle-orm';
import { v7 } from 'uuid';

import { fail } from './billing-book';
import { type Ctx, guard, outbox, periodOpen, rows } from './erp-stock';

// Loyalty points: the program rule (from a date), each customer's point lots
// per legal entity, and what a bill earns, uses, gives back and takes back.
// Rules in @mba/erp-core (loyalty.ts). Bills call planBill before they save
// and applyBill after, inside the same transaction.

type Cmd<A extends ErpCommand['action']> = Extract<ErpCommand, { action: A }>;

const today = () =>
  new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());

export async function ruleOn(c: Ctx, date: string) {
  const r = (
    await rows<Record<string, number | string>>(
      c.tx,
      sql`select effective_from::text "from",points_per_100 "pointsPer100",point_value "pointValue",expiry_days "expiryDays",min_redeem "minRedeem",max_redeem_bp "maxRedeemBp" from erp_loyalty_rule where effective_from<=${date}::date order by effective_from desc,created_at desc,id desc limit 1`,
    )
  )[0];
  if (!r) return null;
  return {
    from: String(r.from),
    pointsPer100: Number(r.pointsPer100),
    pointValue: Number(r.pointValue),
    expiryDays: Number(r.expiryDays),
    minRedeem: Number(r.minRedeem),
    maxRedeemBp: Number(r.maxRedeemBp),
  };
}

// One customer's points at one legal entity change one bill at a time.
async function lockCustomer(c: Ctx, ou: string, phone: string) {
  await c.tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(${'erp-loyalty:' + ou + ':' + phone},0))`,
  );
}

async function lotsOf(c: Ctx, ou: string, phone: string): Promise<PointLot[]> {
  return (
    await rows<Record<string, string | null>>(
      c.tx,
      sql`select id,earned_on::text earned,expires_on::text expires,points_left points,point_value "pointValue" from erp_loyalty_lot where ou_id=${ou} and phone=${phone} and points_left>0`,
    )
  ).map((l) => ({
    id: String(l.id),
    earned: String(l.earned),
    expires: l.expires ?? null,
    points: Number(l.points),
    pointValue: Number(l.pointValue),
  }));
}

const minus = (lots: PointLot[], uses: PointUse[]) =>
  lots.map((l) => ({
    ...l,
    points:
      l.points -
      uses.filter((u) => u.lot === l.id).reduce((a, u) => a + u.points, 0),
  }));

export type BillPoints = Awaited<ReturnType<typeof planBill>>;

/**
 * Checks a bill's points before it is saved: the points tender, what a
 * refund gives back, what the bill earns and what a return takes back.
 */
export async function planBill(
  c: Ctx,
  b: {
    ou: string;
    date: string;
    phone?: string;
    payable: number;
    tenders: { mode: string; amount: number }[];
    refBill?: string;
    returned: number;
  },
) {
  const amount = b.tenders
    .filter((t) => t.mode === 'loyalty')
    .reduce((a, t) => a + t.amount, 0);
  const used = b.tenders.some((t) => t.mode === 'loyalty');
  // A return can give points back only on a bill of the same customer, and
  // no more than that bill paid with points. A return keyed without the
  // phone still takes back what the original bill earned.
  const ref = b.refBill
    ? (
        await rows<{ phone: string | null; paid: string }>(
          c.tx,
          sql`select b.customer_phone phone,coalesce((select sum(t.amount) from erp_bill_tender t join erp_bill x on x.id=t.bill_id where t.mode='loyalty' and (x.id=b.id or x.ref_bill_id=b.id)),0) paid from erp_bill b where b.id=${b.refBill}`,
        )
      ).map((r) => ({ phone: r.phone, paid: Number(r.paid) }))[0]
    : undefined;
  const phone = b.phone ?? ref?.phone ?? undefined;
  if (used && !phone) fail('LOYALTY_NEEDS_CUSTOMER');
  if (!phone) return null;
  const rule = await ruleOn(c, b.date);
  if (used && !rule) fail('LOYALTY_NOT_SET_UP');
  if (!rule && !b.refBill) return null;

  await lockCustomer(c, b.ou, phone);
  let lots = await lotsOf(c, b.ou, phone);
  let redeem: PointUse[] = [],
    redeemed = 0,
    refunded = 0;
  if (amount > 0) {
    const r = guard(() =>
      redeemPoints(rule as LoyaltyRule, lots, amount, b.payable, b.date),
    );
    redeem = r.uses;
    redeemed = r.points;
    lots = minus(lots, redeem);
  }

  if (amount < 0) {
    if (!ref) fail('LOYALTY_REFUND_NEEDS_BILL');
    if (ref.phone !== phone) fail('LOYALTY_OTHER_CUSTOMER');
    if (-amount > ref.paid) fail('LOYALTY_REFUND_OVER_PAID', 409);
    refunded = guard(() => refundPoints(rule as LoyaltyRule, -amount));
  }

  // Goods back from a bill take back their share of what that bill earned.
  let reverse: PointUse[] = [],
    short = 0;
  if (b.refBill && b.returned > 0 && ref?.phone === phone) {
    const e = (
      await rows<{ earned: string; base: string; already: string }>(
        c.tx,
        sql`select coalesce(sum(l.points),0) earned,coalesce(sum(l.base),0) base,coalesce((select -sum(e.points) from erp_loyalty_entry e join erp_bill x on x.id=e.bill_id where e.kind='reverse' and x.ref_bill_id=${b.refBill}),0) already from erp_loyalty_lot l where l.bill_id=${b.refBill} and l.kind='earn'`,
      )
    )[0] as { earned: string; base: string; already: string };
    const k = pointsToReverse(
      Number(e.earned),
      Number(e.base),
      b.returned,
      Number(e.already),
    );
    const t = takeBack(lots, k, b.date);
    reverse = t.uses;
    short = t.short;
  }

  const base = b.payable > 0 ? b.payable - Math.max(amount, 0) : 0;
  const earned = rule ? pointsEarned(rule, base) : 0;
  return {
    rule,
    phone,
    ou: b.ou,
    date: b.date,
    redeem,
    redeemed,
    refunded,
    refundValue: Math.max(-amount, 0),
    reverse,
    short,
    earned,
    base,
  };
}

/** Saves a planned bill's points; returns what changed and the new balance. */
export async function applyBill(
  c: Ctx,
  p: NonNullable<BillPoints>,
  bill: string,
  site: string,
) {
  const entry = async (
    lot: string,
    kind: string,
    points: number,
    value: number,
  ) =>
    c.tx.execute(
      sql`insert into erp_loyalty_entry(id,org_id,created_by,ou_id,phone,lot_id,bill_id,kind,on_date,points,value)values(${v7()},${c.org},${c.user},${p.ou},${p.phone},${lot},${bill},${kind},${p.date},${points},${value})`,
    );
  const take = async (uses: PointUse[], kind: string) => {
    for (const u of uses) {
      await c.tx.execute(
        sql`update erp_loyalty_lot set points_left=points_left-${u.points} where id=${u.lot}`,
      );
      await entry(u.lot, kind, -u.points, -u.value);
    }
  };
  const add = async (kind: 'earn' | 'refund', points: number, base: number) => {
    const rule = p.rule as LoyaltyRule;
    const id = v7();
    await c.tx.execute(
      sql`insert into erp_loyalty_lot(id,org_id,ou_id,phone,bill_id,kind,earned_on,expires_on,points,point_value,base,points_left)values(${id},${c.org},${p.ou},${p.phone},${bill},${kind},${p.date},${expiryOf(rule, p.date)},${points},${rule.pointValue},${base},${points})`,
    );
    await entry(id, kind, points, points * rule.pointValue);
  };
  await take(p.redeem, 'redeem');
  await take(p.reverse, 'reverse');
  if (p.refunded) await add('refund', p.refunded, 0);
  if (p.earned) await add('earn', p.earned, p.base);
  const earnedValue = p.earned * (p.rule?.pointValue ?? 0);
  const reversedValue = p.reverse.reduce((a, u) => a + u.value, 0);
  if (earnedValue || reversedValue)
    await outbox(c, 'loyalty.posted', bill, {
      unit: p.ou,
      site,
      date: p.date,
      earned: earnedValue,
      reversed: reversedValue,
    });
  const balance = pointBalance(await lotsOf(c, p.ou, p.phone), p.date);
  return {
    earned: p.earned,
    redeemed: p.redeemed,
    refunded: p.refunded,
    reversed: p.reverse.reduce((a, u) => a + u.points, 0),
    notRecovered: p.short,
    balance: balance.points,
    balanceValue: balance.value,
  };
}

// ---- Commands ----------------------------------------------------------------------

export async function loyaltyRule(c: Ctx, x: Cmd<'loyaltyRule'>) {
  const rule = guard(() =>
    checkLoyaltyRule({
      pointsPer100: x.pointsPer100,
      pointValue: x.pointValue,
      expiryDays: x.expiryDays,
      minRedeem: x.minRedeem,
      maxRedeemBp: x.maxRedeemBp,
    }),
  );
  const id = v7();
  await c.tx.execute(
    sql`insert into erp_loyalty_rule(id,org_id,created_by,effective_from,points_per_100,point_value,expiry_days,min_redeem,max_redeem_bp)values(${id},${c.org},${c.user},${x.from},${rule.pointsPer100},${rule.pointValue},${rule.expiryDays},${rule.minRedeem},${rule.maxRedeemBp})`,
  );
  return { id, from: x.from, ...rule };
}

export async function loyaltyProgram(c: Ctx) {
  const on = today();
  return {
    today: on,
    current: await ruleOn(c, on),
    rules: await rows(
      c.tx,
      sql`select id,effective_from::text "from",points_per_100 "pointsPer100",point_value "pointValue",expiry_days "expiryDays",min_redeem "minRedeem",max_redeem_bp "maxRedeemBp",created_at "createdAt" from erp_loyalty_rule order by effective_from desc,created_at desc limit 50`,
    ),
    // What the books owe, per legal entity: live points, and points past
    // their date that the next expiry run will close.
    outstanding: await rows(
      c.tx,
      sql`select u.id unit,u.code,u.legal_name name,count(distinct l.phone) filter (where l.expires_on is null or l.expires_on>=${on}::date)::int members,
        coalesce(sum(l.points_left) filter (where l.expires_on is null or l.expires_on>=${on}::date),0)::bigint points,
        coalesce(sum(l.points_left::bigint*l.point_value) filter (where l.expires_on is null or l.expires_on>=${on}::date),0)::bigint value,
        coalesce(sum(l.points_left) filter (where l.expires_on<${on}::date),0)::bigint "expiredPoints",
        coalesce(sum(l.points_left::bigint*l.point_value) filter (where l.expires_on<${on}::date),0)::bigint "expiredValue"
        from erp_loyalty_lot l join erp_org_unit u on u.id=l.ou_id where l.points_left>0 group by u.id,u.code,u.legal_name order by u.code`,
    ),
  };
}

/** A customer's points at a store's legal entity, for the counter. */
export async function loyalty(c: Ctx, x: Cmd<'loyalty'>) {
  const site = (
    await rows<{ ou: string }>(
      c.tx,
      sql`select ou_id ou from erp_site where id=${x.site}`,
    )
  )[0];
  if (!site) fail('SITE_NOT_FOUND', 404);
  const on = x.date ?? today();
  const rule = await ruleOn(c, on);
  const lots = await lotsOf(c, site.ou, x.phone);
  const balance = pointBalance(lots, on);
  const soon = new Date(Date.parse(on) + 30 * 86_400_000)
    .toISOString()
    .slice(0, 10);
  return {
    phone: x.phone,
    program: rule,
    points: balance.points,
    value: balance.value,
    expiringSoon: lots
      .filter((l) => l.expires && l.expires >= on && l.expires <= soon)
      .reduce((a, l) => a + l.points, 0),
    max:
      rule && x.payable !== undefined
        ? maxRedeem(rule, lots, x.payable, on)
        : { points: 0, amount: 0 },
    history: await rows(
      c.tx,
      sql`select e.on_date::text date,e.kind,e.points,e.value,b.doc_no "billNo" from erp_loyalty_entry e left join erp_bill b on b.id=e.bill_id where e.ou_id=${site.ou} and e.phone=${x.phone} order by e.created_at desc,e.id desc limit 20`,
    ),
  };
}

/** Closes points past their date: the books stop owing them. */
export async function loyaltyExpire(c: Ctx, x: Cmd<'loyaltyExpire'>) {
  const on = x.asOf ?? today();
  await c.tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(${'erp-loyalty-expire'},0))`,
  );
  const lots = await rows<Record<string, string | null>>(
    c.tx,
    sql`select id,ou_id ou,phone,earned_on::text earned,expires_on::text expires,points_left points,point_value "pointValue" from erp_loyalty_lot where points_left>0 and expires_on<${on}::date for update`,
  );
  const units = new Map<string, { points: number; value: number }>();
  for (const ou of new Set(lots.map((l) => String(l.ou))))
    await periodOpen(c, ou, on);
  for (const l of lots) {
    const [u] = expiredLots(
      [
        {
          id: String(l.id),
          earned: String(l.earned),
          expires: l.expires ?? null,
          points: Number(l.points),
          pointValue: Number(l.pointValue),
        },
      ],
      on,
    ) as [PointUse];
    await c.tx.execute(
      sql`update erp_loyalty_lot set points_left=0 where id=${u.lot}`,
    );
    await c.tx.execute(
      sql`insert into erp_loyalty_entry(id,org_id,created_by,ou_id,phone,lot_id,kind,on_date,points,value)values(${v7()},${c.org},${c.user},${l.ou},${l.phone},${u.lot},'expire',${on},${-u.points},${-u.value})`,
    );
    const t = units.get(String(l.ou)) ?? { points: 0, value: 0 };
    units.set(String(l.ou), {
      points: t.points + u.points,
      value: t.value + u.value,
    });
  }
  for (const [unit, t] of units)
    await outbox(c, 'loyalty.expired', v7(), {
      unit,
      date: on,
      points: t.points,
      value: t.value,
    });
  return {
    asOf: on,
    lots: lots.length,
    points: [...units.values()].reduce((a, t) => a + t.points, 0),
    value: [...units.values()].reduce((a, t) => a + t.value, 0),
  };
}
