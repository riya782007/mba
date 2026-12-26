import type { ErpCommand } from '@mba/contracts';
import type { ScopedTransaction } from '@mba/db';
import {
  type GstScheme,
  NO_TAX_RULES,
  type OwnRate,
  type RateRule,
  shopRates,
} from '@mba/erp-core';
import { sql } from 'drizzle-orm';
import { v7 } from 'uuid';

import { fail } from './billing-book';

// The shop's own GST rates (any HSN, not only clothing and footwear) and how
// each company unit is registered. The rate rules are in @mba/erp-core.

type Cmd<A extends ErpCommand['action']> = Extract<ErpCommand, { action: A }>;
type Ctx = { tx: ScopedTransaction; org: string; user: string; role: string };
const rows = async <T extends Record<string, unknown>>(
  tx: ScopedTransaction,
  q: ReturnType<typeof sql>,
) => (await tx.execute<T>(q)).rows as T[];

export async function ownRates(c: Pick<Ctx, 'tx'>): Promise<OwnRate[]> {
  const r = await rows<{
    hsn: string;
    from: string;
    rate: number;
    upTo: string | null;
    rateAbove: number | null;
  }>(
    c.tx,
    sql`select hsn,valid_from::text "from",rate_bp rate,up_to "upTo",rate_above_bp "rateAbove" from erp_gst_rate order by hsn,valid_from`,
  );
  return r.map((x) => ({
    hsn: x.hsn,
    from: x.from,
    rate: Number(x.rate),
    upTo: x.upTo === null ? null : Number(x.upTo),
    rateAbove: x.rateAbove === null ? null : Number(x.rateAbove),
  }));
}

export async function unitScheme(
  c: Pick<Ctx, 'tx'>,
  unit: string,
): Promise<GstScheme> {
  const u = (
    await rows<{ scheme: GstScheme }>(
      c.tx,
      sql`select gst_scheme scheme from erp_org_unit where id=${unit}`,
    )
  )[0];
  if (!u) fail('UNIT_NOT_FOUND', 404);
  return u.scheme;
}

/** Rates a vendor charges us: the shop's master over the built-in one. */
export async function purchaseRules(c: Pick<Ctx, 'tx'>) {
  return shopRates(await ownRates(c));
}

/** Rates a unit charges on its own sales: none when it may not collect GST. */
export async function salesRules(
  c: Pick<Ctx, 'tx'>,
  unit: string,
): Promise<readonly RateRule[]> {
  if ((await unitScheme(c, unit)) !== 'regular') return NO_TAX_RULES;
  return shopRates(await ownRates(c));
}

export async function gstRates(c: Ctx) {
  return { rates: await ownRates(c) };
}

export async function gstRate(c: Ctx, x: Cmd<'gstRate'>) {
  if ((x.upTo === undefined) !== (x.rateAboveBp === undefined))
    fail('GST_BAND_INCOMPLETE');
  if (x.rateAboveBp !== undefined && x.rateAboveBp <= x.rateBp)
    fail('GST_BAND_NOT_HIGHER');
  const id = v7();
  const done = await c.tx.execute(
    sql`insert into erp_gst_rate(id,org_id,created_by,hsn,valid_from,rate_bp,up_to,rate_above_bp)values(${id},${c.org},${c.user},${x.hsn},${x.from},${x.rateBp},${x.upTo ?? null},${x.rateAboveBp ?? null}) on conflict(org_id,hsn,valid_from) do nothing`,
  );
  if (!done.rowCount) fail('GST_RATE_EXISTS', 409);
  return { id };
}
