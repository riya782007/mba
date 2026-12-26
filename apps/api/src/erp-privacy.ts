import { type ErpCommand } from '@mba/contracts';
import {
  breachState,
  checkBreach,
  checkPrivacy,
  checkStepTime,
  DEFAULT_NOTICE,
  dueForRetention,
  ErpError,
  requestState,
  retentionCutoff,
} from '@mba/erp-core';
import { sql } from 'drizzle-orm';
import { v7 } from 'uuid';

import { fail } from './billing-book';
import { billLines } from './erp-retail';
import { eraseShopper } from './erp-shoppers';
import { type Ctx, rows } from './erp-stock';

// Shopper privacy (India's DPDP Act 2023 and Rules 2025): the notice shown at
// the counter, who answers requests, the register of shoppers' requests with
// their 90-day limit, a full copy of what is held on one shopper, and erasing
// shoppers who have stayed away longer than the company keeps numbers. Rules
// in @mba/erp-core (privacy.ts). Reading a shopper's data is logged (erp.ts).

type Cmd<A extends ErpCommand['action']> = Extract<ErpCommand, { action: A }>;

const istToday = () =>
  new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());

const engine = <T>(f: () => T): T => {
  try {
    return f();
  } catch (e) {
    if (e instanceof ErpError) fail(e.code);
    throw e;
  }
};

// A run erases at most this many shoppers; run again for the rest.
const RETENTION_BATCH = 500;

export async function privacySettings(c: Ctx) {
  const p = (
    await rows<{
      notice: string;
      contact: string;
      retentionMonths: number | null;
      updatedAt: string;
    }>(
      c.tx,
      sql`select notice,contact,retention_months "retentionMonths",updated_at::text "updatedAt" from erp_privacy`,
    )
  )[0];
  return p
    ? { ...p, set: true }
    : {
        notice: DEFAULT_NOTICE,
        contact: '',
        retentionMonths: null,
        updatedAt: null,
        set: false,
      };
}

export async function privacy(c: Ctx) {
  const settings = await privacySettings(c);
  const today = istToday();
  const open = await rows<{ receivedOn: string }>(
    c.tx,
    sql`select received_on::text "receivedOn" from erp_shopper_request where status='open'`,
  );
  const states = open.map(
    (r) => requestState({ ...r, status: 'open' }, today).state,
  );
  return {
    ...settings,
    open: states.length,
    overdue: states.filter((s) => s === 'overdue').length,
    dueSoon: states.filter((s) => s === 'due_soon').length,
  };
}

export async function privacySave(c: Ctx, x: Cmd<'privacySave'>) {
  const p = engine(() => checkPrivacy(x));
  await c.tx.execute(
    sql`insert into erp_privacy(org_id,updated_by,notice,contact,retention_months)values(${c.org},${c.user},${p.notice},${p.contact},${p.retentionMonths})
      on conflict (org_id) do update set updated_at=now(),updated_by=${c.user},notice=excluded.notice,contact=excluded.contact,retention_months=excluded.retention_months`,
  );
  return { ok: true, ...p };
}

export async function shopperRequest(c: Ctx, x: Cmd<'shopperRequest'>) {
  const today = istToday();
  const receivedOn = x.receivedOn ?? today;
  if (receivedOn > today) fail('RECEIVED_IN_FUTURE');
  const id = v7();
  await c.tx.execute(
    sql`insert into erp_shopper_request(id,org_id,created_by,phone,kind,received_on,note)values(${id},${c.org},${c.user},${x.phone},${x.kind},${receivedOn},${x.note || null})`,
  );
  return { id, ...requestState({ receivedOn, status: 'open' }, today) };
}

export async function shopperRequestClose(
  c: Ctx,
  x: Cmd<'shopperRequestClose'>,
) {
  const done = await c.tx.execute(
    sql`update erp_shopper_request set status=${x.status},closed_at=now(),closed_by=${c.user},outcome=${x.outcome} where id=${x.request} and status='open'`,
  );
  if (!done.rowCount) {
    const found = await rows(
      c.tx,
      sql`select 1 from erp_shopper_request where id=${x.request}`,
    );
    fail(
      found.length ? 'REQUEST_CLOSED' : 'REQUEST_NOT_FOUND',
      found.length ? 409 : 404,
    );
  }
  return { id: x.request, status: x.status };
}

export async function shopperRequests(c: Ctx, x: Cmd<'shopperRequests'>) {
  const today = istToday();
  const list = await rows<{
    id: string;
    phone: string;
    kind: string;
    receivedOn: string;
    note: string | null;
    status: 'open' | 'done' | 'refused';
    closedAt: string | null;
    outcome: string | null;
  }>(
    c.tx,
    sql`select id,phone,kind,received_on::text "receivedOn",note,status,closed_at::text "closedAt",outcome from erp_shopper_request
      ${x.all ? sql`` : sql`where status='open'`} order by status='open' desc,received_on,created_at limit 1000`,
  );
  return {
    today,
    requests: list.map((r) => ({
      ...r,
      // An erased shopper's number is gone; show that, not the reference.
      phone: r.phone.startsWith('x') ? null : r.phone,
      ...requestState(r, today),
    })),
  };
}

/** Everything held on one shopper, for an access request. */
export async function shopperExport(c: Ctx, x: Cmd<'shopperExport'>) {
  const bills = await rows(
    c.tx,
    sql`${billLines(sql`b.customer_phone=${x.phone}`)} order by b.created_at desc limit 5000`,
  );
  const consent = await rows(
    c.tx,
    sql`select k.purpose,k.granted,k.source,k.created_at at,st.code site from erp_shopper_consent k left join erp_site st on st.id=k.site_id where k.phone=${x.phone} order by k.created_at`,
  );
  const points = await rows(
    c.tx,
    sql`select u.code unit,e.kind,e.on_date::text date,e.points,e.value from erp_loyalty_entry e join erp_org_unit u on u.id=e.ou_id where e.phone=${x.phone} order by e.on_date,e.created_at`,
  );
  const requests = await rows(
    c.tx,
    sql`select kind,received_on::text "receivedOn",status,closed_at::text "closedAt",outcome from erp_shopper_request where phone=${x.phone} order by received_on`,
  );
  const names = await rows<{ name: string }>(
    c.tx,
    sql`select distinct customer_name name from erp_bill where customer_phone=${x.phone} and customer_name is not null`,
  );
  const settings = await privacySettings(c);
  return {
    phone: x.phone,
    names: names.map((n) => n.name),
    exportedOn: istToday(),
    purposes: settings.notice,
    contact: settings.contact || null,
    bills,
    consent,
    points: points.map((p) => ({ ...p, value: Number(p.value) })),
    requests,
  };
}

/**
 * Erases shoppers not seen (bill, consent or points) for the company's
 * retention period. Preview first: a dry run changes nothing.
 */
export async function shopperRetention(c: Ctx, x: Cmd<'shopperRetention'>) {
  const settings = await privacySettings(c);
  if (!settings.retentionMonths) fail('RETENTION_OFF', 409);
  const months = settings.retentionMonths as number;
  const asOf = istToday();
  const cutoff = engine(() => retentionCutoff(asOf, months));
  const seen = await rows<{
    phone: string;
    lastSeen: string;
    openRequest: boolean;
  }>(
    c.tx,
    sql`select z.phone,max(z.d)::text "lastSeen",exists(select 1 from erp_shopper_request r where r.phone=z.phone and r.status='open') "openRequest" from (
        select customer_phone phone,bill_date d from erp_bill where customer_phone is not null
        union all select phone,created_at::date from erp_shopper_consent where phone !~ '^x'
        union all select phone,on_date from erp_loyalty_entry where phone !~ '^x'
      ) z group by z.phone`,
  );
  const due = engine(() => dueForRetention(seen, cutoff));
  const held = seen.filter((s) => s.openRequest && s.lastSeen < cutoff).length;
  if (x.dryRun)
    return {
      dryRun: true,
      months,
      cutoff,
      due: due.length,
      held,
      sample: due
        .slice(0, 20)
        .map((s) => ({ phone: s.phone, lastSeen: s.lastSeen })),
    };
  let bills = 0,
    erased = 0;
  for (const s of due.slice(0, RETENTION_BATCH)) {
    const r = await eraseShopper(
      c,
      s.phone,
      `Retention: not seen since ${s.lastSeen} (${months} months)`,
      'retention',
    );
    bills += r.bills;
    erased++;
  }
  return {
    dryRun: false,
    months,
    cutoff,
    erased,
    bills,
    left: due.length - erased,
    held,
  };
}

// ---- Personal data breaches (DPDP Rules, rule 7) ----

type BreachRow = {
  id: string;
  version: number;
  awareAt: string;
  summary: string;
  data: string;
  affected: number | null;
  impact: string;
  mitigation: string;
  shopperSteps: string;
  boardToldAt: string | null;
  shoppersToldAt: string | null;
  shoppersTold: number | null;
  cause: string | null;
  remedial: string | null;
  boardReportAt: string | null;
  closedAt: string | null;
  outcome: string | null;
};

const iso = (col: string) =>
  sql.raw(`to_char(${col} at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`);

const breachRows = (where: ReturnType<typeof sql>) => sql`select id,version,
  ${iso('aware_at')} "awareAt",summary,data_kinds data,affected,impact,mitigation,shopper_steps "shopperSteps",
  ${iso('board_told_at')} "boardToldAt",${iso('shoppers_told_at')} "shoppersToldAt",shoppers_told "shoppersTold",
  cause,remedial,${iso('board_report_at')} "boardReportAt",${iso('closed_at')} "closedAt",outcome
  from erp_privacy_breach ${where}`;

const withState = (b: BreachRow, now: string) => ({
  ...b,
  ...breachState(b, now),
});

export async function breaches(c: Ctx, x: Cmd<'breaches'>) {
  const now = new Date().toISOString();
  const list = await rows<BreachRow>(
    c.tx,
    sql`${breachRows(x.all ? sql`` : sql`where closed_at is null`)} order by closed_at is null desc,aware_at desc limit 200`,
  );
  return { now, breaches: list.map((b) => withState(b, now)) };
}

export async function breach(c: Ctx, x: Cmd<'breach'>) {
  const now = new Date().toISOString();
  const b = engine(() => checkBreach(x, now));
  const id = v7();
  await c.tx.execute(
    sql`insert into erp_privacy_breach(id,org_id,created_by,aware_at,summary,data_kinds,affected,impact,mitigation,shopper_steps)
      values(${id},${c.org},${c.user},${b.awareAt},${b.summary},${b.data},${b.affected},${b.impact},${b.mitigation},${b.shopperSteps})`,
  );
  return {
    id,
    ...breachState(
      {
        awareAt: b.awareAt,
        boardToldAt: null,
        shoppersToldAt: null,
        boardReportAt: null,
        closedAt: null,
      },
      now,
    ),
  };
}

/**
 * Records a step or better figures. A step is recorded once; a closed breach
 * no longer changes. The full report needs its cause and fix, and closing
 * needs an outcome.
 */
export async function breachUpdate(c: Ctx, x: Cmd<'breachUpdate'>) {
  const now = new Date().toISOString();
  const b = (
    await rows<BreachRow>(
      c.tx,
      sql`${breachRows(sql`where id=${x.breach}`)} for update`,
    )
  )[0];
  if (!b) return fail('BREACH_NOT_FOUND', 404);
  if (b.closedAt) return fail('BREACH_CLOSED', 409);
  if (b.version !== x.version) return fail('VERSION_CONFLICT', 409);
  const at = (value: string | undefined, done: string | null) => {
    if (value === undefined) return undefined;
    if (done) fail('BREACH_STEP_DONE', 409);
    return engine(() => checkStepTime(value, b.awareAt, now));
  };
  const boardToldAt = at(x.boardToldAt, b.boardToldAt);
  const shoppersToldAt = at(x.shoppersToldAt, b.shoppersToldAt);
  if ((shoppersToldAt === undefined) !== (x.shoppersTold === undefined))
    fail('SHOPPERS_TOLD_NEEDS_COUNT');
  const boardReportAt = at(x.boardReportAt, b.boardReportAt);
  if (b.boardReportAt && (x.cause !== undefined || x.remedial !== undefined))
    fail('BREACH_STEP_DONE', 409);
  const cause = x.cause ?? b.cause,
    remedial = x.remedial ?? b.remedial;
  if (boardReportAt && (!cause || !remedial)) fail('REPORT_NEEDS_CAUSE');
  const set = [
    x.affected !== undefined && sql`affected=${x.affected}`,
    x.impact !== undefined && sql`impact=${x.impact}`,
    x.mitigation !== undefined && sql`mitigation=${x.mitigation}`,
    x.shopperSteps !== undefined && sql`shopper_steps=${x.shopperSteps}`,
    boardToldAt && sql`board_told_at=${boardToldAt},board_told_by=${c.user}`,
    shoppersToldAt &&
      sql`shoppers_told_at=${shoppersToldAt},shoppers_told_by=${c.user},shoppers_told=${x.shoppersTold}`,
    x.cause !== undefined && sql`cause=${x.cause}`,
    x.remedial !== undefined && sql`remedial=${x.remedial}`,
    boardReportAt &&
      sql`board_report_at=${boardReportAt},board_report_by=${c.user}`,
    x.outcome !== undefined &&
      sql`closed_at=now(),closed_by=${c.user},outcome=${x.outcome}`,
  ].filter((p): p is ReturnType<typeof sql> => Boolean(p));
  if (!set.length) fail('NOTHING_TO_CHANGE');
  await c.tx.execute(
    sql`update erp_privacy_breach set version=version+1,${sql.join(set, sql`,`)} where id=${x.breach}`,
  );
  const after = (
    await rows<BreachRow>(c.tx, breachRows(sql`where id=${x.breach}`))
  )[0] as BreachRow;
  return withState(after, now);
}
