import { type ErpCommand } from '@mba/contracts';
import { sql } from 'drizzle-orm';
import { v7 } from 'uuid';

import { fail } from './billing-book';
import { type Ctx, rows } from './erp-stock';

// Salespeople: floor staff named on bill lines, for incentives. A return
// line carries the salesperson of the line it returns (erp-retail.ts), so
// the report nets returns off the same person.

type Cmd<A extends ErpCommand['action']> = Extract<ErpCommand, { action: A }>;

export type Salesperson = {
  id: string;
  code: string;
  name: string;
  active: boolean;
};

export async function salespeople(c: Ctx, x: { all?: boolean }) {
  return {
    salespeople: await rows<Salesperson>(
      c.tx,
      sql`select id,code,name,active from erp_salesperson ${x.all ? sql`` : sql`where active`} order by active desc,code`,
    ),
  };
}

export async function salesperson(c: Ctx, x: Cmd<'salesperson'>) {
  if (!x.id) {
    const id = v7();
    await c.tx.execute(
      sql`insert into erp_salesperson(id,org_id,created_by,code,name,active)values(${id},${c.org},${c.user},${x.code},${x.name},${x.active})`,
    );
    return { id, code: x.code, name: x.name, active: x.active };
  }
  const found = (
    await rows<Salesperson>(
      c.tx,
      sql`select id,code,name,active from erp_salesperson where id=${x.id} for update`,
    )
  )[0];
  if (!found) return fail('SALESPERSON_NOT_FOUND', 404);
  // The code is printed on reports; it stays as it was first given.
  if (found.code !== x.code) fail('SALESPERSON_CODE_FIXED');
  await c.tx.execute(
    sql`update erp_salesperson set name=${x.name},active=${x.active} where id=${x.id}`,
  );
  return { id: x.id, code: x.code, name: x.name, active: x.active };
}

/**
 * Checks the salespeople named on a bill. Counter bills need active ones;
 * an offline bill may name one switched off since the counter's copy.
 */
export async function checkSalespeople(
  c: Ctx,
  ids: (string | undefined)[],
  offline: boolean,
) {
  const wanted = [...new Set(ids.filter((i): i is string => Boolean(i)))];
  if (!wanted.length) return;
  const found = await rows<{ id: string; active: boolean }>(
    c.tx,
    sql`select id,active from erp_salesperson where id in (${sql.join(
      wanted.map((i) => sql`${i}::uuid`),
      sql`,`,
    )})`,
  );
  if (found.length !== wanted.length) fail('SALESPERSON_NOT_FOUND', 404);
  if (!offline && found.some((s) => !s.active)) fail('SALESPERSON_INACTIVE');
}

/**
 * Sales by salesperson between two dates (bill dates), optionally for one
 * store: bills, pieces and value before GST, returns netted off. Lines with
 * no salesperson show as one row with no code.
 */
export async function salespersonSales(c: Ctx, x: Cmd<'salespersonSales'>) {
  if (x.to < x.from) fail('DATE_RANGE');
  const list = await rows<{
    id: string | null;
    code: string | null;
    name: string | null;
    bills: number;
    pieces: number;
    returned: number;
    taxable: string;
    net: string;
  }>(
    c.tx,
    sql`select sp.id,sp.code,sp.name,count(distinct l.bill_id) filter (where l.qty>0)::int bills,
        coalesce(sum(l.qty) filter (where l.qty>0),0)::int pieces,
        coalesce(-sum(l.qty) filter (where l.qty<0),0)::int returned,
        coalesce(sum(l.taxable),0) taxable,coalesce(sum(l.net),0) net
      from erp_bill_line l join erp_bill b on b.id=l.bill_id
      left join erp_salesperson sp on sp.id=l.salesperson_id
      where b.bill_date between ${x.from}::date and ${x.to}::date
        ${x.site ? sql`and b.site_id=${x.site}` : sql``}
      group by sp.id,sp.code,sp.name
      order by sp.code is null,sum(l.taxable) desc,sp.code`,
  );
  return {
    from: x.from,
    to: x.to,
    rows: list.map((r) => ({
      ...r,
      taxable: Number(r.taxable),
      net: Number(r.net),
    })),
  };
}
