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
