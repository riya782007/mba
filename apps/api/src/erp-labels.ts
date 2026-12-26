import type { ErpCommand } from '@mba/contracts';
import type { ScopedTransaction } from '@mba/db';
import { type ErpLabelItem, erpLabelJobs } from '@mba/labels';
import { sql } from 'drizzle-orm';
import { v7 } from 'uuid';

import { fail } from './billing-book';

// ERP items on the shop's label printers. A batch goes into the Labels print
// queue of one label counter, which prints it with its own saved printer
// setup (TSC, Zebra or the browser), just like a supplier bill's labels.

type Ctx = { tx: ScopedTransaction; org: string; user: string; role: string };
type Cmd<A extends ErpCommand['action']> = Extract<ErpCommand, { action: A }>;

/** Label counters with a printer set up in Labels. */
export async function labelCounters(c: Ctx) {
  return {
    counters: (
      await c.tx.execute<{ counter: string }>(
        sql`select counter from counter_printer order by counter`,
      )
    ).rows.map((r) => r.counter),
  };
}

export async function labelPrint(c: Ctx, x: Cmd<'labelPrint'>) {
  if (Boolean(x.grc) === Boolean(x.lines?.length)) fail('LABELS_GRC_OR_ITEMS');
  const counter = (
    await c.tx.execute<{ counter: string }>(
      sql`select counter from counter_printer where counter=${x.counter}`,
    )
  ).rows[0]?.counter;
  if (!counter) fail('LABEL_COUNTER_NOT_FOUND', 404);
  const fields = sql`i.id,i.sku,i.barcode,s.name style,s.code "styleCode",i.size,i.colour,s.uom,i.rsp::bigint::int rsp,i.mrp::bigint::int mrp`;
  let items: ErpLabelItem[];
  if (x.grc) {
    // One label a piece received; part pieces (metres, kilos) round up.
    items = (
      await c.tx.execute<ErpLabelItem>(
        sql`select ${fields},ceil(sum(l.qty)/1000.0)::int copies
            from erp_grc_line l join erp_item i on i.id=l.item_id join erp_style s on s.id=i.style_id
            where l.grc_id=${x.grc} group by i.id,s.id order by min(l.line_no)`,
      )
    ).rows;
    if (!items.length) fail('GRC_NOT_FOUND', 404);
  } else {
    const copies = new Map<string, number>();
    for (const l of x.lines ?? [])
      copies.set(l.item, (copies.get(l.item) ?? 0) + l.copies);
    const found = (
      await c.tx.execute<Omit<ErpLabelItem, 'copies'>>(
        sql`select ${fields} from erp_item i join erp_style s on s.id=i.style_id
            where i.id = any(array(select jsonb_array_elements_text(${JSON.stringify([...copies.keys()])}::jsonb))::uuid[])`,
      )
    ).rows;
    if (found.length !== copies.size) fail('ITEM_NOT_FOUND', 404);
    const order = [...copies.keys()];
    items = found
      .map((i) => ({ ...i, copies: copies.get(i.id) ?? 0 }))
      .sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id));
  }
  let jobs;
  try {
    jobs = erpLabelJobs(items);
  } catch {
    fail('TOO_MANY_LABELS');
  }
  const total = jobs.reduce((n, j) => n + j.copies, 0);
  const id = v7();
  await c.tx.execute(
    sql`insert into print_job(id,org_id,created_by,counter,snapshot,total,state,confirmed,sent)values(${id},${c.org},${c.user},${counter},${JSON.stringify(jobs)}::jsonb,${total},'ready',0,0)`,
  );
  return { id, counter, total, items: jobs.length };
}
