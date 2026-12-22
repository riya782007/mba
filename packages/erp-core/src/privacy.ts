import { ErpError, int, isoDate } from './units';

// Shopper privacy (India's DPDP Act 2023 and Rules 2025). Pure rules for the
// notice a store shows before it takes a mobile number, the register of
// shoppers' requests (see their data, correct it, erase it, withdraw consent,
// complain, name a nominee) with the 90-day answer limit, and erasing shoppers
// who have not been back for the store's retention period. Invoices stay: GST
// law keeps them, so erasure takes the number and name off, not the bill.

export const REQUEST_DAYS = 90;
export const REQUEST_KINDS = [
  'access',
  'correction',
  'erasure',
  'withdraw',
  'grievance',
  'nominate',
] as const;
export type RequestKind = (typeof REQUEST_KINDS)[number];

const addDays = (date: string, n: number) =>
  new Date(Date.parse(isoDate(date)) + n * 86_400_000)
    .toISOString()
    .slice(0, 10);
const daysBetween = (from: string, to: string) =>
  Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000);

/** The last day to answer a request received on `receivedOn`. */
export function requestDueOn(receivedOn: string) {
  return addDays(receivedOn, REQUEST_DAYS);
}

export type RequestState = 'open' | 'due_soon' | 'overdue' | 'done' | 'refused';

/** Where a request stands today; open ones turn due_soon in the last 14 days. */
export function requestState(
  r: { receivedOn: string; status: 'open' | 'done' | 'refused' },
  today: string,
) {
  const due = requestDueOn(r.receivedOn);
  const left = daysBetween(isoDate(today), due);
  const state: RequestState =
    r.status !== 'open'
      ? r.status
      : left < 0
        ? 'overdue'
        : left <= 14
          ? 'due_soon'
          : 'open';
  return { due, daysLeft: left, state };
}

/** The same day `months` months before `asOf`, kept inside short months. */
export function retentionCutoff(asOf: string, months: number) {
  isoDate(asOf);
  int(months, 'months', 1);
  const [y, m, d] = asOf.split('-').map(Number) as [number, number, number];
  const total = y * 12 + (m - 1) - months;
  const year = Math.floor(total / 12),
    month = (total % 12) + 1;
  const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(Math.min(d, last)).padStart(2, '0')}`;
}

/**
 * Shoppers to erase under the retention rule: last seen (bill, consent or
 * points) before the cutoff, with no request still open, since erasing then
 * would destroy what the shopper asked about.
 */
export function dueForRetention<
  T extends { phone: string; lastSeen: string; openRequest: boolean },
>(shoppers: T[], cutoff: string) {
  isoDate(cutoff);
  return shoppers
    .filter((s) => isoDate(s.lastSeen) < cutoff && !s.openRequest)
    .sort(
      (a, b) =>
        a.lastSeen.localeCompare(b.lastSeen) || a.phone.localeCompare(b.phone),
    );
}

export interface PrivacySettings {
  notice: string;
  contact: string;
  retentionMonths: number | null;
}

/**
 * The notice says what the number is for; the contact is who answers
 * requests and complaints. Retention is at least a year, as the Rules keep
 * processing data that long, and at most ten.
 */
export function checkPrivacy(p: PrivacySettings): PrivacySettings {
  const notice = p.notice.trim(),
    contact = p.contact.trim();
  if (notice.length < 20 || notice.length > 600)
    throw new ErpError('INVALID_NOTICE');
  if (contact.length < 5 || contact.length > 200)
    throw new ErpError('INVALID_CONTACT');
  if (p.retentionMonths !== null) {
    int(p.retentionMonths, 'retention_months', 12);
    if (p.retentionMonths > 120) throw new ErpError('INVALID_RETENTION_MONTHS');
  }
  return { notice, contact, retentionMonths: p.retentionMonths };
}

export const DEFAULT_NOTICE =
  'We use your mobile number to send your bill, keep your points and, only if you agree, send offers. Ask the store to see, correct or erase it.';

// ---- Personal data breaches (DPDP Rules, rule 7) ----
// When shoppers' data is lost, stolen or seen by someone who should not see
// it, the company tells the Data Protection Board and each affected shopper
// without delay, and sends the Board a full report within 72 hours of finding
// out (the Board can allow longer on a written request). The register keeps
// when each step was done, so the owner can show it later.

export const BREACH_REPORT_HOURS = 72;
const HOUR = 3_600_000;

export interface BreachInput {
  /** When the company found out: the 72 hours run from here. */
  awareAt: string;
  /** What happened: how, how much, when and where. */
  summary: string;
  /** Which personal data: numbers, names, bills… */
  data: string;
  /** How many shoppers, if known. */
  affected: number | null;
  /** What it may mean for the shoppers. */
  impact: string;
  /** What the company has done or is doing to limit it. */
  mitigation: string;
  /** What shoppers can do to protect themselves. */
  shopperSteps: string;
}

const instant = (value: string, code: string) => {
  const t = Date.parse(value);
  if (!/^\d{4}-\d{2}-\d{2}T/.test(value) || Number.isNaN(t))
    throw new ErpError(code, { value });
  return t;
};
const text = (value: string, min: number, max: number, code: string) => {
  const v = value.trim();
  if (v.length < min || v.length > max) throw new ErpError(code);
  return v;
};

/** Checks a breach as first recorded; `now` is the server's clock. */
export function checkBreach(b: BreachInput, now: string): BreachInput {
  const aware = instant(b.awareAt, 'INVALID_AWARE_AT');
  if (aware > instant(now, 'INVALID_NOW'))
    throw new ErpError('AWARE_IN_FUTURE');
  if (b.affected !== null) int(b.affected, 'affected');
  return {
    awareAt: new Date(aware).toISOString(),
    summary: text(b.summary, 10, 1000, 'INVALID_SUMMARY'),
    data: text(b.data, 3, 300, 'INVALID_DATA'),
    affected: b.affected,
    impact: text(b.impact, 5, 600, 'INVALID_IMPACT'),
    mitigation: text(b.mitigation, 5, 600, 'INVALID_MITIGATION'),
    shopperSteps: text(b.shopperSteps, 5, 600, 'INVALID_SHOPPER_STEPS'),
  };
}

/**
 * A step done at `at`: not before the company found out and not in the
 * future. Returns the time in ISO form.
 */
export function checkStepTime(at: string, awareAt: string, now: string) {
  const t = instant(at, 'INVALID_STEP_AT');
  if (t > instant(now, 'INVALID_NOW')) throw new ErpError('STEP_IN_FUTURE');
  if (t < instant(awareAt, 'INVALID_AWARE_AT'))
    throw new ErpError('STEP_BEFORE_AWARE');
  return new Date(t).toISOString();
}

export type BreachStep = 'done' | 'due' | 'late';
export type BreachState =
  'open' | 'report_due' | 'overdue' | 'reported' | 'closed';

/**
 * Where a breach stands: the report deadline, hours left (negative once
 * past), each step (the Board told, shoppers told, the full report) and an
 * overall state. A step not done by the deadline is late; the report turns
 * report_due in its last 24 hours.
 */
export function breachState(
  b: {
    awareAt: string;
    boardToldAt: string | null;
    shoppersToldAt: string | null;
    boardReportAt: string | null;
    closedAt: string | null;
  },
  now: string,
) {
  const due =
    instant(b.awareAt, 'INVALID_AWARE_AT') + BREACH_REPORT_HOURS * HOUR;
  const at = instant(now, 'INVALID_NOW');
  const hoursLeft = Math.floor((due - at) / HOUR);
  const step = (doneAt: string | null): BreachStep =>
    doneAt ? 'done' : at > due ? 'late' : 'due';
  const state: BreachState = b.closedAt
    ? 'closed'
    : b.boardReportAt
      ? 'reported'
      : at > due
        ? 'overdue'
        : hoursLeft < 24
          ? 'report_due'
          : 'open';
  return {
    reportDue: new Date(due).toISOString(),
    hoursLeft,
    board: step(b.boardToldAt),
    shoppers: step(b.shoppersToldAt),
    report: step(b.boardReportAt),
    state,
  };
}
