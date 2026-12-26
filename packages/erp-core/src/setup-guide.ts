// The first-day path for a new trader: the few things a shop sets up, in the
// order that lets the next one work, ending with a first bill and a closed day.

export type SetupCounts = {
  /** Legal entities with a GSTIN. */
  gstUnits: number;
  /** Stores (own, franchise or shop-in-shop). */
  stores: number;
  /** Counter bill number series for the current financial year. */
  billSeries: number;
  items: number;
  /** Stock layers: opening stock, receipts, transfers in or production. */
  stockLots: number;
  /** Label counters with a printer saved on the Labels page. */
  labelPrinters: number;
  bills: number;
  closedDays: number;
};

export const SETUP_STEPS = [
  { key: 'company', count: 'gstUnits', tab: 'units' },
  { key: 'store', count: 'stores', tab: 'sites' },
  { key: 'numbers', count: 'billSeries', tab: 'series' },
  { key: 'items', count: 'items', tab: 'items' },
  { key: 'stock', count: 'stockLots', tab: 'stock' },
  { key: 'labels', count: 'labelPrinters', tab: 'labels' },
  { key: 'bill', count: 'bills', tab: 'counter' },
  { key: 'day', count: 'closedDays', tab: 'day' },
] as const satisfies readonly {
  key: string;
  count: keyof SetupCounts;
  tab: string;
}[];

export type SetupStep = (typeof SETUP_STEPS)[number] & { done: boolean };

export function setupGuide(c: SetupCounts) {
  const steps: SetupStep[] = SETUP_STEPS.map((s) => ({
    ...s,
    done: c[s.count] > 0,
  }));
  const done = steps.filter((s) => s.done).length;
  return {
    steps,
    done,
    total: steps.length,
    /** The first step not done yet, or null when the shop is set up. */
    next: steps.find((s) => !s.done)?.key ?? null,
  };
}
