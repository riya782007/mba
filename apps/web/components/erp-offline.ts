import { scan } from '@mba/billing';
import {
  counterDocNo,
  financialYearShort,
  type GstScheme,
  nextCounterSeq,
  NO_TAX_RULES,
  type OwnRate,
  priceCounterBill,
  promotionsOn,
  shopRates,
  type StoredPromotion,
} from '@mba/erp-core';

// Offline counter storage in the browser (IndexedDB): this device's id, the
// counter it bills on, a copy of the store's items and offers, and the bills
// made with no internet that still have to reach the server. Prices are worked
// out with the same engine the server uses (@mba/erp-core), so the printed
// total is the one the server checks.

export type SnapItem = {
  id: string;
  sku: string;
  barcode: string | null;
  style: string;
  article: string;
  name: string;
  hsn: string;
  mrp: number;
  rsp: number;
};
export type Snapshot = {
  site: string;
  at: string;
  today: string;
  store: {
    name: string;
    code: string;
    unit: string;
    gstin: string | null;
    /** Printed on the tax invoice; missing on copies saved before they were sent. */
    address?: string | null;
    stateCode?: string | null;
    city?: string | null;
    /** How the unit is registered for GST; missing on older copies (regular). */
    scheme?: GstScheme;
  };
  /** The shop's own GST rates; missing on older copies. */
  gstRates?: OwnRate[];
  /** The company's privacy notice and who answers requests. */
  privacy?: { notice: string; contact: string };
  policy: {
    maxManualDiscountBp: number;
    roundTo: 'paise' | 'rupee';
    paymentModes: string[];
  };
  truncated: boolean;
  items: SnapItem[];
  promotions: (StoredPromotion & { code: string })[];
  /** Missing on copies saved before salespeople were added. */
  salespeople?: { id: string; code: string; name: string; active: boolean }[];
};
export type DeviceCounter = {
  id: string;
  site: string;
  code: string;
  prefix: string;
  used: { date: string; seq: number }[];
};
export type Waiting = {
  clientRef: string;
  site: string;
  created: number;
  no: string;
  payable: number;
  body: Record<string, unknown>;
  problem?: string;
};

const DB = 'mba-erp-counter';
const OFFLINE_MODES = ['cash', 'card', 'upi'];

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => {
      r.result.createObjectStore('kv');
      r.result
        .createObjectStore('waiting', { keyPath: 'clientRef' })
        .createIndex('site', 'site');
    };
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}

async function run<T>(
  store: 'kv' | 'waiting',
  mode: IDBTransactionMode,
  work: (s: IDBObjectStore) => IDBRequest | undefined,
): Promise<T> {
  const db = await open();
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction(store, mode);
      const req = work(tx.objectStore(store));
      tx.oncomplete = () => resolve((req ? req.result : undefined) as T);
      tx.onabort = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

const get = <T>(key: string) =>
  run<T | undefined>('kv', 'readonly', (s) => s.get(key));
const put = (key: string, value: unknown) =>
  run<undefined>('kv', 'readwrite', (s) => {
    s.put(value, key);
    return undefined;
  });

// Generate the device identity only after obtaining the read/write lock.
export async function deviceId(): Promise<string> {
  const db = await open();
  try {
    return await new Promise<string>((resolve, reject) => {
      const tx = db.transaction('kv', 'readwrite');
      const store = tx.objectStore('kv'),
        req = store.get('device');
      let id: string;
      req.onsuccess = () => {
        id = req.result ?? crypto.randomUUID();
        if (!req.result) store.add(id, 'device');
      };
      tx.oncomplete = () => resolve(id);
      tx.onabort = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

export const loadSnapshot = (site: string) => get<Snapshot>('snap:' + site);
/** The ERP page's last view for a shop, so a counter can open with no internet. */
export const loadView = <T>(org: string) => get<T>('view:' + org);
export const saveView = (org: string, view: unknown) =>
  put('view:' + org, view);

/** Keeps the ERP page on this device (service worker), best effort. */
export async function keepPageOffline() {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator))
    return;
  try {
    const reg = await navigator.serviceWorker.register('/erp-sw.js', {
      scope: '/',
    });
    const worker = reg.active ?? (await navigator.serviceWorker.ready).active;
    const urls = [
      // With the shop in the address: the page is built for that shop.
      location.pathname + location.search,
      ...performance
        .getEntriesByType('resource')
        .map((e) => e.name)
        .filter((u) => new URL(u).pathname.startsWith('/_next/static/')),
    ];
    worker?.postMessage({ type: 'keep', urls });
  } catch {
    // Without a service worker the counter still bills offline while open.
  }
}
export const saveSnapshot = (s: Snapshot) => put('snap:' + s.site, s);
export const loadCounter = (site: string) =>
  get<DeviceCounter>('counter:' + site);

// Serialise counter claims and receipts across tabs. Existing queues can
// contain receipts written by a previous version before its counter update.
function highWater(used: DeviceCounter['used']) {
  const top = new Map<string, DeviceCounter['used'][number]>();
  for (const n of used) {
    const fy = financialYearShort(n.date);
    if (n.seq > (top.get(fy)?.seq ?? 0)) top.set(fy, n);
  }
  return [...top.values()];
}

async function counterTransaction<T>(
  site: string,
  work: (
    current: DeviceCounter | undefined,
    pending: Waiting[],
    store: IDBObjectStore,
  ) => { next: DeviceCounter; result: T },
) {
  const db = await open();
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction(['kv', 'waiting'], 'readwrite', {
        durability: 'strict',
      });
      const kv = tx.objectStore('kv'),
        queue = tx.objectStore('waiting');
      const key = 'counter:' + site;
      const saved = kv.get(key),
        rows = queue.index('site').getAll(site);
      let result: T;
      rows.onsuccess = () => {
        try {
          const update = work(
            saved.result as DeviceCounter | undefined,
            rows.result as Waiting[],
            queue,
          );
          kv.put(update.next, key);
          result = update.result;
        } catch (e) {
          tx.abort();
          reject(e);
        }
      };
      tx.oncomplete = () => resolve(result);
      tx.onabort = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}
function usedNumbers(counter: DeviceCounter, rows: Waiting[]) {
  return rows.flatMap((w) => {
    const o = w.body.offline as { counter: string; seq: number } | undefined;
    return o?.counter === counter.id
      ? [{ date: String(w.body.date), seq: o.seq }]
      : [];
  });
}

export const saveCounter = (claim: DeviceCounter) =>
  counterTransaction(claim.site, (current, rows) => {
    const used = highWater([
      ...claim.used,
      ...(current?.id === claim.id ? current.used : []),
      ...usedNumbers(claim, rows),
    ]);
    const next = { ...claim, used };
    return { next, result: next };
  });

export function enqueueBill(
  counter: DeviceCounter,
  bill: Omit<Waiting, 'no'> & {
    body: { date: string; offline: { counter: string } };
  },
) {
  return counterTransaction(bill.site, (current, rows, queue) => {
    const { date, offline } = bill.body;
    if (
      !current ||
      current.site !== bill.site ||
      counter.site !== bill.site ||
      counter.id !== current.id ||
      current.id !== offline.counter ||
      current.prefix !== counter.prefix
    )
      throw Object.assign(new Error(), { code: 'OFFLINE_COUNTER_CHANGED' });
    const used = highWater([
      ...current.used,
      ...counter.used,
      ...usedNumbers(current, rows),
    ]);
    const { no, seq } = nextNumber({ ...current, used }, date);
    const row: Waiting = {
      ...bill,
      no,
      body: { ...bill.body, offline: { ...offline, seq } },
    };
    queue.add(row);
    const next = { ...current, used: highWater([...used, { date, seq }]) };
    return {
      next,
      result: {
        next,
        no,
        queue: [...rows, row].sort((a, b) => a.created - b.created),
      },
    };
  });
}

export const waiting = (site: string) =>
  run<Waiting[]>('waiting', 'readonly', (s) =>
    s.index('site').getAll(site),
  ).then((list) => list.sort((a, b) => a.created - b.created));
export const keepWaiting = (w: Waiting) =>
  run<undefined>('waiting', 'readwrite', (s) => {
    // An acknowledgement in another tab may already have removed it.
    const existing = s.get(w.clientRef);
    existing.onsuccess = () => {
      if (existing.result?.site === w.site) s.put(w);
    };
    return undefined;
  });
export const sent = (clientRef: string) =>
  run<undefined>('waiting', 'readwrite', (s) => {
    s.delete(clientRef);
    return undefined;
  });

// A fetch that never reached the server (no internet, or the server is down)
// rather than a refusal from it.
export function isNetworkError(e: unknown) {
  if (e instanceof TypeError) return true;
  return (
    !!e &&
    typeof e === 'object' &&
    'status' in e &&
    typeof e.status === 'number' &&
    e.status >= 502
  );
}

// The office asked the counter to slow down (too many requests in a minute):
// the bill is fine and is sent again on the next round, not set aside.
export function isBusy(e: unknown) {
  return !!e && typeof e === 'object' && 'status' in e && e.status === 429;
}

// A shop label scanned at the ERP counter: the code it carries and the pieces
// it stands for (a packet of 6 is 6). Plain codes and names return null and
// are searched as typed. The label's printed rate is ignored: the ERP's own
// price list decides.
export function labelScan(
  raw: string,
): { code: string; pieces: number } | null {
  const t = raw.trim();
  const pieces = (n: unknown) =>
    Number.isInteger(n) && (n as number) > 0 ? Math.min(n as number, 9999) : 1;
  if (t.startsWith('{')) {
    try {
      const j = JSON.parse(t) as { s?: unknown; q?: unknown };
      return typeof j.s === 'string' && j.s.trim()
        ? { code: j.s.trim().toUpperCase(), pieces: pieces(j.q) }
        : null;
    } catch {
      return null;
    }
  }
  if (!/^(BOX:|RJ1\||RJ2-|https?:\/\/|\/p\/)|~/i.test(t)) return null;
  const r = scan(t);
  return (r.kind === 'item' || r.kind === 'box') && r.code
    ? { code: r.code, pieces: pieces(r.pieces) }
    : null;
}

// Item search on the saved copy: SKU from the start, barcode exactly, or name.
/** "Kundan Pendant Set" -> "kps", so typing first letters finds it. */
export function initialsOf(name: string) {
  return (name.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [])
    .map((w) => w[0])
    .join('');
}
export function searchItems(items: readonly SnapItem[], q: string, max = 20) {
  const t = q.trim().toLowerCase();
  if (t.length < 2) return [];
  const out: SnapItem[] = [];
  for (const i of items) {
    if (
      i.sku.toLowerCase().startsWith(t) ||
      i.barcode === q.trim() ||
      i.name.toLowerCase().includes(t) ||
      (/^[a-z]{2,6}$/.test(t) && initialsOf(i.name).startsWith(t))
    )
      out.push(i);
    if (out.length >= max) break;
  }
  return out;
}

// The same quote the server gives, worked out on this device.
export function localQuote(
  snap: Snapshot,
  x: {
    date: string;
    lines: { item: string; qty: number }[];
    manualBp: number;
  },
) {
  const byId = new Map(snap.items.map((i) => [i.id, i]));
  const input = x.lines.map((l, n) => {
    const it = byId.get(l.item);
    if (!it) throw Object.assign(new Error(), { code: 'ITEM_NOT_FOUND' });
    return {
      id: String(n),
      article: it.article,
      hsn: it.hsn,
      mrp: it.mrp,
      price: it.rsp,
      qty: l.qty,
    };
  });
  const offers = promotionsOn(snap.promotions, x.date);
  const priced = priceCounterBill(input, {
    date: x.date,
    promotions: offers,
    manualBp: x.manualBp,
    maxManualBp: snap.policy.maxManualDiscountBp,
    roundTo: snap.policy.roundTo,
    rules:
      (snap.store.scheme ?? 'regular') === 'regular'
        ? shopRates(snap.gstRates ?? [])
        : NO_TAX_RULES,
  });
  const code = new Map(snap.promotions.map((p) => [p.id, p.code]));
  return {
    priced,
    input,
    offers: offers.map((o) => o.id),
    quote: {
      gross: priced.gross,
      promoDiscount: priced.promoDiscount,
      manualDiscount: priced.manualDiscount,
      returned: 0,
      net: priced.net,
      roundOff: priced.roundOff,
      payable: priced.payable,
      modes: snap.policy.paymentModes.filter((m) => OFFLINE_MODES.includes(m)),
      maxManualBp: snap.policy.maxManualDiscountBp,
      lines: priced.lines.map((l, n) => ({
        item: x.lines[n]?.item as string,
        name: byId.get(x.lines[n]?.item as string)?.name ?? '',
        net: l.net,
        rate: l.rate,
        promotionCode: l.promotion ? (code.get(l.promotion) ?? null) : null,
        promoDiscount: l.promoDiscount,
      })),
      promotions: priced.promotions.map((p) => ({
        code: code.get(p.id) ?? '',
        discount: p.discount,
      })),
    },
  };
}

// Number the bill on this counter's own series, one after the highest this
// device has used (sent or still waiting) in the financial year.
export function nextNumber(counter: DeviceCounter, date: string) {
  const seq = nextCounterSeq(counter.used, date);
  return { seq, no: counterDocNo(counter.prefix, date, seq) };
}
