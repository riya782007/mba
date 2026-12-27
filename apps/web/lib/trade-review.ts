// Local, advisory checks. Monetary inputs are integer paise, quantities in
// thousandths. No recommendations here perform a write or issue a command.
const digits = (value: string) =>
  value.replace(/[०-९]/g, (d) => String(d.charCodeAt(0) - 0x966));
const key = (s: string) => s.trim().toLowerCase();
function scaled(s: string, places: number) {
  const [a, b = ''] = digits(s).split('.');
  if (!/^\d+(?:\.\d+)?$/.test(digits(s)) || b.length > places) return NaN;
  const value = Number(a + b.padEnd(places, '0'));
  return Number.isSafeInteger(value) ? value : NaN;
}
export function invoiceRows(text: string) {
  if (!text.trim() || text.length > 32000) return [];
  const rows = text.trim().split(/\r?\n/);
  if (rows.length > 250) return [];
  const seen = new Set<string>();
  const result = [];
  for (const row of rows) {
    const cells = row
      .split(row.includes('\t') ? '\t' : ',')
      .map((v) => v.trim());
    const [sku = '', q = '', r = ''] = cells;
    const qty = scaled(q, 3),
      rate = scaled(r, 2);
    if (
      cells.length !== 3 ||
      !sku ||
      seen.has(key(sku)) ||
      !(qty > 0) ||
      !(rate >= 0)
    )
      return [];
    seen.add(key(sku));
    result.push({ sku, qty, rate });
  }
  return result;
}
type OrderLine = { sku: string; qty: number; received: number; rate: number };
export function compareOrder<T extends OrderLine>(
  order: T[],
  rows: ReturnType<typeof invoiceRows>,
) {
  return rows.map((row) => {
    const candidates = order.filter(
      (l) => key(l.sku) === key(row.sku) && l.received < l.qty,
    );
    const line = candidates.length === 1 ? candidates[0] : undefined;
    const remaining = line ? line.qty - line.received : 0;
    const issue = !line
      ? candidates.length
        ? 'ambiguous'
        : 'missing'
      : row.qty > remaining
        ? 'excess'
        : row.rate !== line.rate
          ? 'price'
          : 'ok';
    return { row, line, remaining, issue };
  });
}

export function productionCheck(
  job: { date: string; qty: number; received: number; cancelled: number },
  asOf: string,
  due: string,
) {
  const day = (s: string) => Date.parse(s + 'T00:00:00Z') / 86400000;
  const age = day(asOf) - day(job.date),
    remaining = job.qty - job.cancelled - job.received;
  if (
    !due ||
    !Number.isFinite(age) ||
    age < 0 ||
    day(due) < day(job.date) ||
    !Number.isFinite(day(due)) ||
    remaining <= 0
  )
    return;
  const left = day(due) - day(asOf);
  const eta =
    job.received > 0 && age > 0
      ? Math.ceil((remaining * age) / job.received)
      : null;
  return {
    eta,
    remaining,
    left,
    late: left < 0 || (eta !== null && eta > left),
  };
}
export function payoutChecks(
  lines: { mode: string; status: string; date: string; difference: number }[],
  payments: {
    cancelledAt: string | null;
    bankMatched: boolean;
    reference: string;
    provider: string;
    fee: number;
    gross: number;
    net: number;
    feeGst: number;
  }[],
) {
  const seen = new Set<string>();
  return {
    exceptions: lines
      .filter((r) => ['short', 'over', 'not_settled'].includes(r.status))
      .sort((a, b) => Math.abs(b.difference) - Math.abs(a.difference)),
    checks: payments
      .filter((p) => !p.cancelledAt)
      .flatMap((p) => {
        const ref = JSON.stringify([key(p.provider), key(p.reference)]);
        const duplicate = seen.has(ref) && !!p.reference.trim();
        seen.add(ref);
        const issue =
          p.gross - p.fee - p.feeGst !== p.net
            ? 'net'
            : duplicate
              ? 'reference'
              : !p.bankMatched
                ? 'bank'
                : null;
        return issue ? [{ ...p, issue }] : [];
      }),
  };
}
export function matchListing(query: string, items: { sku: string }[]) {
  const exact = items.filter((i) => key(i.sku) === key(query));
  if (exact.length === 1) return { exact: true, items: exact };
  const flat = (s: string) => key(s).replace(/[\s_./-]/g, '');
  const needle = flat(query);
  return {
    exact: false,
    items: needle ? items.filter((i) => flat(i.sku) === needle) : [],
  };
}
