import { ErpError, mulDiv } from './units';

const DAY = 86_400_000;
const shift = (day: string, n: number) =>
  new Date(Date.parse(day) + n * DAY).toISOString().slice(0, 10);

// Inputs have already passed the ERP ISO date contract.
export function dashboardPeriod(from?: string, to?: string) {
  if (!from || !to || from < '0002-01-02' || to < from)
    throw new ErpError('INVALID_PERIOD');
  const days = (Date.parse(to) - Date.parse(from)) / DAY + 1;
  if (!Number.isInteger(days) || days > 366)
    throw new ErpError('INVALID_PERIOD');
  return {
    from,
    to,
    days,
    previousFrom: shift(from, -days),
    previousTo: shift(from, -1),
  };
}

type Amounts = { sales: string; cost: string };
export type DashboardSource = {
  daily: (Amounts & { date: string })[];
  locations: (Amounts & { code: string })[];
  stock: { code: string; band: number; value: string }[];
  accounts: Record<string, string>;
  pending: boolean;
  deficits: boolean;
  negative: boolean;
};

function safe(n: number) {
  if (!Number.isSafeInteger(n)) throw new ErpError('OVERFLOW');
  return n;
}
function performance(sales: number, cost: number) {
  const margin = safe(safe(sales) - safe(cost));
  return {
    sales,
    cost,
    margin,
    rateBp: sales > 0 ? mulDiv(margin, 10000, sales) : null,
  };
}
function sum(values: number[]) {
  return values.reduce((n, v) => safe(n + safe(v)), 0);
}

// Only these six protected accounts form trade working capital. Balances
// are debit-positive. A vendor advance can therefore reduce payables below zero.
function tradeCapital(
  { accounts: a, pending }: DashboardSource,
  stock: number,
) {
  const keys = [
    'INVENTORY',
    'GOODS_IN_TRANSIT',
    'WIP_AT_JOBBER',
    'CUSTOMER_RECEIVABLE',
    'ACCOUNTS_PAYABLE',
    'GRNI',
  ];
  if (pending || keys.some((k) => a[k] === undefined)) return null;
  const inventory = Number(a.INVENTORY);
  return {
    inventory,
    transit: Number(a.GOODS_IN_TRANSIT),
    work: Number(a.WIP_AT_JOBBER),
    customers: Number(a.CUSTOMER_RECEIVABLE),
    vendors: -Number(a.ACCOUNTS_PAYABLE) || 0,
    grni: -Number(a.GRNI) || 0,
    net: sum(keys.map((k) => Number(a[k]))),
    gap: safe(stock - inventory),
  };
}

export function buildDashboard(
  period: ReturnType<typeof dashboardPeriod>,
  source: DashboardSource,
) {
  const daily = new Map(source.daily.map((row) => [row.date, row]));
  const series = (from: string) =>
    Array.from({ length: period.days }, (_, i) => {
      const date = shift(from, i);
      const r = daily.get(date);
      return {
        date,
        ...performance(Number(r?.sales ?? 0), Number(r?.cost ?? 0)),
      };
    });
  const trend = series(period.from);
  const totals = (rows: typeof trend) =>
    performance(sum(rows.map((r) => r.sales)), sum(rows.map((r) => r.cost)));
  const current = totals(trend),
    previous = totals(series(period.previousFrom));
  const change = {
    sales: safe(current.sales - previous.sales),
    margin: safe(current.margin - previous.margin),
    rateBp:
      current.rateBp === null || previous.rateBp === null
        ? null
        : safe(current.rateBp - previous.rateBp),
  };
  const sites = new Map(
    source.locations.map((r) => [
      r.code,
      {
        code: r.code,
        ...performance(Number(r.sales), Number(r.cost)),
        stock: 0,
        slow: 0,
      },
    ]),
  );
  const bands = [0, 0, 0, 0, 0];
  for (const { code, band, value } of source.stock) {
    const row = sites.get(code) ?? {
      code,
      ...performance(0, 0),
      stock: 0,
      slow: 0,
    };
    const amount = safe(Number(value));
    bands[band] = safe((bands[band] ?? 0) + amount);
    row.stock = safe(row.stock + amount);
    if (band >= 3) row.slow = safe(row.slow + amount);
    sites.set(code, row);
  }
  const inventory = { bands, total: sum(bands), slow: sum(bands.slice(3)) };
  const locations = [...sites.values()].sort(
    (a, b) => b.sales - a.sales || a.code.localeCompare(b.code),
  );
  const capital = tradeCapital(source, inventory.total);
  return {
    period,
    current,
    previous,
    change,
    trend,
    locations,
    inventory,
    capital,
    hasActivity:
      daily.size > 0 ||
      locations.length > 0 ||
      !!(capital && Object.values(capital).some(Boolean)),
    deficits: source.deficits,
    negative: source.negative,
    pending: source.pending,
  };
}
export type ManagementDashboard = ReturnType<typeof buildDashboard>;
