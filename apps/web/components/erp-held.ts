// Bills put aside at the counter (hold and resume), kept on this device for
// one store. A held bill is only a cart: prices, offers and stock are worked
// out again when it is resumed, so a held bill never saves a stale price.

export type HeldLine = {
  item: string;
  sku: string;
  name: string;
  qty: number;
  parityOf?: string;
  salesperson?: string;
};
export type HeldBill = {
  id: string;
  /** When it was put aside (ms since 1970). */
  at: number;
  lines: HeldLine[];
  phone: string;
  manual: string;
  offers: boolean;
};

export const MAX_HELD = 10;
/** A bill held longer than this is dropped: the shopper has left. */
export const HELD_HOURS = 12;

const key = (site: string) => 'mba.erp.held.' + site;

const isLine = (l: unknown): l is HeldLine => {
  if (!l || typeof l !== 'object') return false;
  const x = l as Record<string, unknown>;
  return (
    typeof x.item === 'string' &&
    typeof x.sku === 'string' &&
    typeof x.name === 'string' &&
    Number.isInteger(x.qty) &&
    (x.qty as number) > 0 &&
    (x.parityOf === undefined || typeof x.parityOf === 'string') &&
    (x.salesperson === undefined || typeof x.salesperson === 'string')
  );
};
const isHeld = (b: unknown): b is HeldBill => {
  if (!b || typeof b !== 'object') return false;
  const x = b as Record<string, unknown>;
  return (
    typeof x.id === 'string' &&
    typeof x.at === 'number' &&
    Array.isArray(x.lines) &&
    x.lines.length > 0 &&
    x.lines.every(isLine) &&
    typeof x.phone === 'string' &&
    typeof x.manual === 'string' &&
    typeof x.offers === 'boolean'
  );
};

/** Held bills that are still fresh, oldest first; anything unreadable is skipped. */
export function freshHeld(raw: unknown, now: number): HeldBill[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter(isHeld)
    .filter((b) => now - b.at < HELD_HOURS * 3_600_000 && b.at <= now)
    .sort((a, b) => a.at - b.at)
    .slice(0, MAX_HELD);
}

/** Puts a bill aside; refused when the cart is empty or the list is full. */
export function hold(
  list: HeldBill[],
  bill: Omit<HeldBill, 'id' | 'at'>,
  now: number,
  id: string,
): HeldBill[] {
  if (!bill.lines.length) throw new Error('HOLD_EMPTY');
  if (list.length >= MAX_HELD) throw new Error('HOLD_FULL');
  return [...list, { ...bill, id, at: now }];
}

/** Takes one bill back out of the list. */
export function resume(list: HeldBill[], id: string) {
  const bill = list.find((b) => b.id === id);
  return { bill, rest: list.filter((b) => b.id !== id) };
}

/** Pieces in a held bill. */
/** Quantities are kept in thousandths, as on the bill. */
export const heldPieces = (b: HeldBill) =>
  b.lines.reduce((n, l) => n + l.qty, 0) / 1000;

export function loadHeld(site: string, now = Date.now()): HeldBill[] {
  try {
    return freshHeld(
      JSON.parse(window.localStorage.getItem(key(site)) ?? '[]'),
      now,
    );
  } catch {
    return [];
  }
}

export function saveHeld(site: string, list: HeldBill[]) {
  try {
    if (list.length)
      window.localStorage.setItem(key(site), JSON.stringify(list));
    else window.localStorage.removeItem(key(site));
  } catch {
    // Storage full or blocked: the held list lives until the page closes.
  }
}
