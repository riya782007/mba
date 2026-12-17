import { ErpError, int, mulDiv, UNIT } from './units';

// Periodic FIFO with provisional and final COGS.
// A layer is one receipt (GRC, production receipt, transfer-in, opening stock)
// for one item at one site. Value is tracked with quantity so rounding never
// creates or loses a paisa: the last slice of a layer takes its remaining value.

export interface Layer {
  id: string;
  at: string; // ISO date the stock arrived
  seq: number; // tie-break within a day (document order)
  qty: number; // milli-units remaining
  value: number; // paise remaining
}

export interface Slice {
  layer: string;
  qty: number;
  cost: number;
}

export interface Issue {
  slices: Slice[];
  cost: number;
  short: number; // milli-units not covered by stock (only when negatives allowed)
}

export function layer(
  id: string,
  at: string,
  seq: number,
  qty: number,
  unitCost: number,
): Layer {
  int(qty, 'qty', 1);
  int(unitCost, 'unit_cost');
  return { id, at, seq, qty, value: mulDiv(qty, unitCost, UNIT) };
}

const order = (a: Layer, b: Layer) =>
  a.at === b.at
    ? a.seq - b.seq || a.id.localeCompare(b.id)
    : a.at < b.at
      ? -1
      : 1;

export class FifoStock {
  private layers: Layer[] = [];

  constructor(layers: readonly Layer[] = []) {
    for (const l of layers) this.receive(l);
  }

  receive(l: Layer) {
    int(l.qty, 'qty', 1);
    int(l.value, 'value');
    if (this.layers.some((x) => x.id === l.id))
      throw new ErpError('DUPLICATE_LAYER', { id: l.id });
    this.layers.push({ ...l });
    this.layers.sort(order);
  }

  get onHand() {
    return this.layers.reduce((a, l) => a + l.qty, 0);
  }

  get value() {
    return this.layers.reduce((a, l) => a + l.value, 0);
  }

  snapshot(): Layer[] {
    return this.layers.map((l) => ({ ...l }));
  }

  // Consume oldest layers first. Negative stock is blocked unless the shop's
  // master policy allows it; the uncovered quantity is then reported as `short`
  // and costed later by the final COGS run.
  issue(qty: number, allowNegative = false): Issue {
    int(qty, 'qty', 1);
    if (qty > this.onHand && !allowNegative)
      throw new ErpError('INSUFFICIENT_STOCK', {
        wanted: qty,
        available: this.onHand,
      });
    const slices: Slice[] = [];
    let left = qty;
    while (left > 0 && this.layers.length) {
      const l = this.layers[0] as Layer;
      const take = Math.min(left, l.qty);
      const cost = take === l.qty ? l.value : mulDiv(l.value, take, l.qty);
      slices.push({ layer: l.id, qty: take, cost });
      l.qty -= take;
      l.value -= cost;
      left -= take;
      if (l.qty === 0) this.layers.shift();
    }
    return {
      slices,
      cost: slices.reduce((a, s) => a + s.cost, 0),
      short: left,
    };
  }
}

// ---- Final COGS restatement -------------------------------------------------

export type StockEvent =
  | {
      kind: 'receipt';
      id: string;
      at: string;
      seq: number;
      qty: number;
      value: number;
    }
  | { kind: 'issue'; id: string; at: string; seq: number; qty: number }
  // Late cost on an earlier receipt: rate-difference debit/credit note,
  // freight or service charge landed after the goods were sold.
  | { kind: 'adjust'; receipt: string; value: number };

export interface Restatement {
  cogs: Record<string, number>; // issue id -> final cost
  closing: Layer[];
  short: Record<string, number>;
}

// Replays one item-site ledger for a period with every cost adjustment folded
// into its receipt, exactly as if the adjustment had been known on day one.
export function restate(
  events: readonly StockEvent[],
  opening: readonly Layer[] = [],
  allowNegative = false,
): Restatement {
  const adjust = new Map<string, number>();
  for (const e of events)
    if (e.kind === 'adjust') {
      int(e.value, 'adjustment', Number.MIN_SAFE_INTEGER);
      adjust.set(e.receipt, (adjust.get(e.receipt) ?? 0) + e.value);
    }
  const receipts = new Set(
    events.filter((e) => e.kind === 'receipt').map((e) => e.id),
  );
  const openingIds = new Set(opening.map((l) => l.id));
  for (const id of adjust.keys())
    if (!receipts.has(id) && !openingIds.has(id))
      throw new ErpError('ADJUSTMENT_WITHOUT_RECEIPT', { receipt: id });

  const stock = new FifoStock(
    opening.map((l) => ({ ...l, value: l.value + (adjust.get(l.id) ?? 0) })),
  );
  const timeline = events
    .filter((e) => e.kind !== 'adjust')
    .sort((a, b) =>
      a.at === b.at
        ? a.seq - b.seq ||
          // receipts before issues on the same document order
          (a.kind === b.kind ? 0 : a.kind === 'receipt' ? -1 : 1)
        : a.at < b.at
          ? -1
          : 1,
    );
  const cogs: Record<string, number> = {},
    short: Record<string, number> = {};
  for (const e of timeline) {
    if (e.kind === 'receipt') {
      const value = e.value + (adjust.get(e.id) ?? 0);
      if (value < 0) throw new ErpError('NEGATIVE_LAYER_VALUE', { id: e.id });
      stock.receive({ id: e.id, at: e.at, seq: e.seq, qty: e.qty, value });
    } else if (e.kind === 'issue') {
      const out = stock.issue(e.qty, allowNegative);
      cogs[e.id] = out.cost;
      if (out.short) short[e.id] = out.short;
    }
  }
  return { cogs, closing: stock.snapshot(), short };
}

// ΔCOGS = Final − Provisional, per issue and in total, for the variance journal.
export function cogsVariance(
  provisional: Record<string, number>,
  final: Record<string, number>,
) {
  const lines: { issue: string; delta: number }[] = [];
  for (const id of new Set([
    ...Object.keys(provisional),
    ...Object.keys(final),
  ])) {
    const delta = (final[id] ?? 0) - (provisional[id] ?? 0);
    if (delta) lines.push({ issue: id, delta });
  }
  return { lines, total: lines.reduce((a, l) => a + l.delta, 0) };
}
