'use client';

import { type InvoiceView, invoiceView } from '@mba/erp-core';
import {
  type ReactNode,
  useCallback,
  useEffect,
  useRef,
  useState,
} from 'react';

import {
  type HeldBill,
  heldPieces,
  hold,
  loadHeld,
  resume,
  saveHeld,
} from './erp-held';
import {
  colsFor,
  InvoicePaper,
  PrinterPicker,
  printProblem,
  useCounterPrinter,
  usePaperWidth,
} from './erp-invoice';
import {
  type DeviceCounter,
  deviceId,
  isBusy,
  isNetworkError,
  keepWaiting,
  labelScan,
  loadCounter,
  loadSnapshot,
  localQuote,
  nextNumber,
  saveCounter,
  saveSnapshot,
  searchItems,
  sent,
  type Snapshot,
  type Waiting,
  waiting,
} from './erp-offline';
import { problemWords } from './erp-problems';
import { printInvoice } from './erp-receipt';
import { type Salesperson } from './erp-salespeople';
import { WhatsAppButton } from './erp-whatsapp';
import { DocNotes } from './erp-workspace';

// ERP E3 store screens: the billing counter (sale, return, same-article exchange,
// promotions, manual discount within the store's limit, split tenders), the
// store day (open, petty cash, till-to-bank close) and promotions with HQ test
// mode and store allocation.

type Bi = (en: string, hi: string) => string;
type Call = (body: Record<string, unknown>) => Promise<unknown>;
type Site = { id: string; code: string; name: string; kind: string };
type StyleRef = { id: string; code: string; name: string };

const STORE_KINDS = new Set(['store_coco', 'store_fofo', 'shop_in_shop']);
const rupees = (p: number | string) => {
  const v = Number(p) / 100;
  return (
    (v < 0 ? '−₹' : '₹') +
    Math.abs(v).toLocaleString('en-IN', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    })
  );
};
const paise = (v: string) => Math.round(Number(v || 0) * 100);
const today = () => {
  const d = new Date();
  d.setMinutes(d.getMinutes() - d.getTimezoneOffset());
  return d.toISOString().slice(0, 10);
};
const pieces = (milli: number) => milli / 1000;
const newRef = () =>
  'web-' +
  (globalThis.crypto?.randomUUID?.() ??
    Math.random().toString(36).slice(2) + Date.now().toString(36));
const errText = (e: unknown) =>
  e && typeof e === 'object' && 'code' in e ? String(e.code) : 'SAVE_FAILED';

function L({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label>
      <span>{label}</span>
      {children}
    </label>
  );
}

function StorePick({
  bi,
  sites,
  site,
  pick,
}: {
  bi: Bi;
  sites: Site[];
  site: string;
  pick: (id: string) => void;
}) {
  return (
    <L label={bi('Store', 'स्टोर')}>
      <select value={site} onChange={(e) => pick(e.target.value)}>
        {sites.map((s) => (
          <option key={s.id} value={s.id}>
            {s.code} · {s.name}
          </option>
        ))}
      </select>
    </L>
  );
}

// ---- Counter ---------------------------------------------------------------------

type Found = {
  id: string;
  sku: string;
  style: string;
  mrp: number;
  rsp: number;
};
type CartLine = {
  item: string;
  sku: string;
  name: string;
  qty: number;
  parityOf?: string;
  salesperson?: string;
};
type BillLine = {
  id: string;
  item: string;
  name: string;
  sku: string;
  qty: number;
  net: number;
  returned: number;
  promotion: string | null;
};
type Bill = {
  id: string;
  no: string;
  date: string;
  siteName: string;
  payable: number;
  lines: BillLine[];
  tenders: { mode: string; amount: number }[];
  phone?: string | null;
};
type Points = {
  points: number;
  value: number;
  expiringSoon: number;
  max: { points: number; amount: number };
  program: { pointValue: number } | null;
};
type Quote = {
  gross: number;
  promoDiscount: number;
  manualDiscount: number;
  returned: number;
  net: number;
  roundOff: number;
  payable: number;
  modes: string[];
  maxManualBp: number;
  lines: {
    item: string;
    name: string;
    net: number;
    rate: number;
    promotionCode: string | null;
    promoDiscount: number;
  }[];
  promotions: { code: string; discount: number }[];
};
type Receipt = {
  id?: string;
  /** The printed tax invoice or credit note, once built. */
  invoice?: InvoiceView;
  no: string;
  payable: number;
  change: number;
  net: number;
  taxable: number;
  cgst: number;
  sgst: number;
  igst: number;
  roundOff: number;
  promoDiscount: number;
  manualDiscount: number;
  deficits: number;
  /** Saved on this device with no internet; sent when it is back. */
  offline?: boolean;
  /** Who answers privacy requests, printed when the bill has a mobile. */
  privacy?: string;
  points?: {
    earned: number;
    redeemed: number;
    refunded: number;
    reversed: number;
    notRecovered: number;
    balance: number;
    balanceValue: number;
  } | null;
};

const MODE: Record<string, [string, string]> = {
  cash: ['Cash', 'नकद'],
  card: ['Card', 'कार्ड'],
  upi: ['UPI', 'UPI'],
  gift_voucher: ['Gift voucher', 'गिफ़्ट वाउचर'],
  wallet: ['Wallet', 'वॉलेट'],
  credit: ['On account', 'उधार'],
  loyalty: ['Points', 'पॉइंट'],
};
// Plain words for what the points tender can refuse.
const POINT_PROBLEM: Record<string, [string, string]> = {
  NO_INTERNET: [
    'No internet. Set up this counter for offline billing while online.',
    'इंटरनेट नहीं है। ऑफ़लाइन बिलिंग के लिए यह काउंटर इंटरनेट रहते सेट करें।',
  ],
  OFFLINE_SAVE_AGAIN: [
    'The internet dropped. Tap Save bill again to keep it on this device.',
    'इंटरनेट चला गया। इस डिवाइस पर रखने के लिए फिर से "बिल सहेजें" दबाएँ।',
  ],
  OFFLINE_NOT_SUPPORTED: [
    'Returns, exchanges, vouchers and points need the internet.',
    'वापसी, बदलाव, वाउचर और पॉइंट के लिए इंटरनेट चाहिए।',
  ],
  LOYALTY_NEEDS_CUSTOMER: [
    'Enter the customer mobile to use points',
    'पॉइंट के लिए ग्राहक का मोबाइल डालें',
  ],
  LOYALTY_NOT_SET_UP: [
    'Loyalty points are not set up yet',
    'लॉयल्टी पॉइंट अभी सेट नहीं हैं',
  ],
  POINTS_BALANCE_LOW: [
    'The customer does not have that many points',
    'ग्राहक के पास इतने पॉइंट नहीं हैं',
  ],
  POINTS_AMOUNT_NOT_EXACT: [
    'Tap the points button to fill an amount in whole points',
    'पूरे पॉइंट की रकम के लिए "पॉइंट इस्तेमाल करें" दबाएँ',
  ],
  POINTS_BELOW_MINIMUM: [
    'Fewer points than the least a customer can use',
    'कम से कम इस्तेमाल होने वाले पॉइंट से कम',
  ],
  POINTS_OVER_LIMIT: [
    'Points can pay only part of this bill',
    'पॉइंट से इस बिल का सिर्फ़ एक हिस्सा दिया जा सकता है',
  ],
  LOYALTY_REFUND_OVER_PAID: [
    'More points back than the bill was paid with',
    'बिल में जितने पॉइंट दिए गए उससे ज़्यादा वापसी',
  ],
  LOYALTY_OTHER_CUSTOMER: [
    'Points go back only to the customer on the original bill',
    'पॉइंट सिर्फ़ मूल बिल के ग्राहक को वापस होते हैं',
  ],
};

/** Shows which letters of a suggestion matched what was typed: a run of
 * letters, or the first letters of each word ("kp" in Kundan Pendant). */
function marked(text: string, typed: string) {
  const t = typed.trim().toLowerCase();
  if (t.length < 1) return text;
  const at = text.toLowerCase().indexOf(t);
  if (at >= 0)
    return (
      <>
        {text.slice(0, at)}
        <mark>{text.slice(at, at + t.length)}</mark>
        {text.slice(at + t.length)}
      </>
    );
  const words = text.split(/(\s+)/);
  let n = 0;
  if (
    !/^[a-z]+$/.test(t) ||
    words
      .filter((w) => w.trim())
      .map((w) => w[0]?.toLowerCase())
      .join('')
      .slice(0, t.length) !== t
  )
    return text;
  return words.map((w, k) => {
    if (!w.trim() || n >= t.length) return w;
    n++;
    return (
      <span key={k}>
        <mark>{w[0]}</mark>
        {w.slice(1)}
      </span>
    );
  });
}

export function CounterTab({
  bi,
  sites,
  call,
  canTest,
  privacy,
}: {
  bi: Bi;
  sites: Site[];
  call: Call;
  canTest: boolean;
  /** The company's privacy notice, shown before a mobile number is taken. */
  privacy?: { notice: string; contact: string };
}) {
  const stores = sites.filter((s) => STORE_KINDS.has(s.kind));
  const [site, pick] = useState(stores[0]?.id ?? '');
  const [day, setDay] = useState<{ date: string; status: string } | null>();
  const [lastFloat, setFloat] = useState(0);
  const [q, setQ] = useState('');
  const [hits, setHits] = useState<Found[]>([]);
  const [cart, setCart] = useState<CartLine[]>([]);
  const [returns, setReturns] = useState<Record<string, number>>({});
  const [refBill, setRef] = useState<Bill | null>(null);
  const [parity, setParity] = useState('');
  const [findQ, setFindQ] = useState('');
  const [manual, setManual] = useState('');
  const [staff, setStaff] = useState<Salesperson[]>([]);
  const [seller, setSeller] = useState('');
  const [quote, setQuote] = useState<Quote | null>(null);
  const [problem, setProblem] = useState('');
  const [tenders, setTenders] = useState<Record<string, string>>({});
  const [given, setGiven] = useState('');
  const [phone, setPhone] = useState('');
  const [gvCode, setGvCode] = useState('');
  const [points, setPoints] = useState<Points | null>(null);
  const [offers, setOffers] = useState(false);
  const [reason, setReason] = useState('');
  const [testMode, setTest] = useState(false);
  const [receipt, setReceipt] = useState<Receipt | null>(null);
  const [busy, wait] = useState(false);
  const clientRef = useRef(newRef());
  // Offline counter: whether the server can be reached, this device's counter
  // and saved copy of items and offers, and the bills waiting to be sent.
  const [online, setOnline] = useState(true);
  const [device, setDevice] = useState('');
  const [counter, setCounter] = useState<DeviceCounter | null>(null);
  const [snap, setSnap] = useState<Snapshot | null>(null);
  const notice = privacy?.notice ?? snap?.privacy?.notice ?? '';
  const contact = privacy?.contact ?? snap?.privacy?.contact ?? '';
  const [queue, setQueue] = useState<Waiting[]>([]);
  const [held, setHeld] = useState<HeldBill[]>([]);
  const offline = !online && !!counter && !!snap;
  const lost = (e: unknown) => {
    if (!isNetworkError(e)) return false;
    setOnline(false);
    return true;
  };

  const loadDay = useCallback(async () => {
    if (!site) return;
    try {
      const r = (await call({ action: 'day', site })) as {
        day: { date: string; status: string } | null;
        lastFloat: number;
      };
      setDay(r.day?.status === 'open' ? r.day : null);
      setFloat(r.lastFloat);
    } catch (e) {
      if (isNetworkError(e)) setOnline(false);
      else setProblem(errText(e));
    }
  }, [call, site]);

  // This device's counter, saved copy and waiting bills for the store.
  const loadLocal = useCallback(async () => {
    if (!site || typeof indexedDB === 'undefined') return;
    try {
      setDevice(await deviceId());
      setCounter((await loadCounter(site)) ?? null);
      setSnap((await loadSnapshot(site)) ?? null);
      setQueue(await waiting(site));
    } catch {
      // Private browsing can refuse storage; billing then needs the internet.
    }
  }, [site]);
  useEffect(() => {
    void loadLocal();
  }, [loadLocal]);
  // Who can be named on a bill: from the server, or the saved copy offline.
  useEffect(() => {
    let live = true;
    call({ action: 'salespeople' })
      .then((r) => {
        if (live) setStaff((r as { salespeople: Salesperson[] }).salespeople);
      })
      .catch(() => {
        if (live) setStaff(snap?.salespeople ?? []);
      });
    return () => {
      live = false;
    };
  }, [call, site, snap]);
  useEffect(() => {
    const up = () => setOnline(navigator.onLine);
    window.addEventListener('online', up);
    window.addEventListener('offline', up);
    up();
    return () => {
      window.removeEventListener('online', up);
      window.removeEventListener('offline', up);
    };
  }, []);

  // Send waiting bills in the order they were made. A refusal stays on the
  // list for a manager to look at; a lost connection or a busy office stops
  // the round, and the next one starts within 20 s.
  const sending = useRef(false);
  const flush = useCallback(async () => {
    if (!site || sending.current || typeof indexedDB === 'undefined') return;
    sending.current = true;
    try {
      for (const w of await waiting(site)) {
        if (w.problem) continue;
        try {
          await call(w.body);
          await sent(w.clientRef);
        } catch (e) {
          if (isNetworkError(e)) {
            setOnline(false);
            break;
          }
          // A busy office: stop this round and try again in 20 s, in order.
          if (isBusy(e)) break;
          await keepWaiting({ ...w, problem: errText(e) });
        }
      }
      setQueue(await waiting(site));
    } finally {
      sending.current = false;
    }
  }, [call, site]);
  useEffect(() => {
    if (online) void flush();
  }, [online, flush]);
  // While offline (or with bills waiting), check the connection every 20 s.
  useEffect(() => {
    if (online && !queue.some((w) => !w.problem)) return;
    const t = setInterval(() => {
      call({ action: 'counters', site })
        .then(() => {
          setOnline(true);
          void flush();
        })
        .catch(() => undefined);
    }, 20_000);
    return () => clearInterval(t);
  }, [call, site, online, queue, flush]);

  async function refreshCopy() {
    try {
      const s = (await call({ action: 'counterSnapshot', site })) as Snapshot;
      await saveSnapshot(s);
      setSnap(s);
    } catch (e) {
      if (!lost(e)) setProblem(errText(e));
    }
  }
  async function claim(id: string, force = false) {
    try {
      const r = (await call({
        action: 'counterClaim',
        counter: id,
        device,
        force,
      })) as DeviceCounter;
      // Numbers this device used that have not reached the server yet.
      const local = (await waiting(site)).flatMap((w) => {
        const o = w.body.offline as
          { counter: string; seq: number } | undefined;
        return o && o.counter === r.id
          ? [{ date: String(w.body.date), seq: o.seq }]
          : [];
      });
      const c = { ...r, site, used: [...r.used, ...local] };
      await saveCounter(c);
      setCounter(c);
      await refreshCopy();
      setProblem('');
    } catch (e) {
      if (!lost(e)) setProblem(errText(e));
    }
  }

  useEffect(() => {
    void loadDay();
  }, [loadDay]);

  const date = day?.date ?? today();
  const returnLines = Object.entries(returns)
    .filter(([, qty]) => qty > 0)
    .map(([line, qty]) => ({ line, qty }));

  // Live price: promotions, manual discount, GST and rounding from the server.
  useEffect(() => {
    if (!site || (!cart.length && !Object.values(returns).some((q) => q > 0))) {
      setQuote(null);
      return;
    }
    if (offline && snap) {
      try {
        if (Object.values(returns).some((q) => q > 0))
          throw Object.assign(new Error(), { code: 'OFFLINE_NOT_SUPPORTED' });
        setQuote(
          localQuote(snap, {
            date,
            lines: cart.map((l) => ({ item: l.item, qty: l.qty })),
            manualBp: Math.round(Number(manual || 0) * 100),
          }).quote as Quote,
        );
        setProblem('');
      } catch (e) {
        setQuote(null);
        setProblem(errText(e));
      }
      return;
    }
    let live = true;
    const t = setTimeout(() => {
      call({
        action: 'price',
        site,
        date,
        lines: cart.map((l) => ({
          item: l.item,
          qty: l.qty,
          ...(l.parityOf ? { parityOf: l.parityOf } : {}),
        })),
        returns: Object.entries(returns)
          .filter(([, qty]) => qty > 0)
          .map(([line, qty]) => ({ line, qty })),
        manualBp: Math.round(Number(manual || 0) * 100),
        includeTest: testMode,
      })
        .then((r) => {
          if (!live) return;
          setQuote(r as Quote);
          setProblem('');
        })
        .catch(
          (e) => live && (setQuote(null), lost(e) || setProblem(errText(e))),
        );
    }, 250);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [call, site, date, cart, returns, manual, testMode, offline, snap]);

  // A scanned shop label: search its code and add the pieces it stands for.
  const scanned = useRef(1);
  // Each typed key starts a lookup; only the newest one may fill the list,
  // so a slow answer for "QA-RING1-1" can't replace the one for "-14-GOLD".
  const searchSeq = useRef(0);
  async function lookupItems(term: string): Promise<Found[]> {
    if (offline && snap)
      return searchItems(snap.items, term).map((i) => ({
        id: i.id,
        sku: i.sku,
        style: i.style,
        mrp: i.mrp,
        rsp: i.rsp,
      }));
    return (
      (await call({ action: 'lookup', q: term })) as {
        items: Found[];
      }
    ).items;
  }
  const [hitAt, setHitAt] = useState(-1);
  async function search(typed: string) {
    setQ(typed);
    setHitAt(-1);
    const label = labelScan(typed);
    scanned.current = label?.pieces ?? 1;
    const term = label?.code ?? typed;
    const n = ++searchSeq.current;
    if (term.trim().length < 2) return setHits([]);
    try {
      const items = await lookupItems(term.trim());
      if (n === searchSeq.current) setHits(items);
    } catch (e) {
      if (n === searchSeq.current) setHits([]);
      if (lost(e) && snap) void search(typed);
    }
  }
  /** Enter from the keyboard or a barcode gun. Looks the code up afresh and
   * adds the exact SKU, never just the first suggestion. The box is cleared
   * at once so the next scan can be typed while this one is looked up. */
  async function enter(typed: string) {
    const label = labelScan(typed);
    const pieces = label?.pieces ?? 1;
    const term = (label?.code ?? typed).trim();
    if (term.length < 2) return;
    searchSeq.current++;
    setQ('');
    setHits([]);
    try {
      const items = await lookupItems(term);
      const code = term.toUpperCase();
      const exact = items.filter((h) => h.sku.toUpperCase() === code);
      const pick =
        exact.length === 1
          ? exact[0]
          : items.length === 1 && !exact.length
            ? items[0]
            : undefined;
      if (pick) {
        scanned.current = pieces;
        add(pick, true);
        setProblem('');
      } else {
        setQ(typed);
        setHits(items);
        setProblem(items.length ? 'PICK_ITEM' : 'ITEM_NOT_FOUND');
      }
    } catch (e) {
      setQ(typed);
      setProblem(errText(e));
    }
  }
  function add(f: Found, fromScan = false) {
    const qty = scanned.current * 1000;
    scanned.current = 1;
    setCart((c) => {
      const i = c.findIndex((l) => l.item === f.id && !l.parityOf);
      if (i >= 0)
        return c.map((l, j) => (j === i ? { ...l, qty: l.qty + qty } : l));
      return [
        ...c,
        {
          item: f.id,
          sku: f.sku,
          name: f.style,
          qty,
          ...(seller ? { salesperson: seller } : {}),
        },
      ];
    });
    if (!fromScan) {
      searchSeq.current++;
      setQ('');
      setHits([]);
    }
  }
  async function find() {
    try {
      const r = (await call({ action: 'findBill', q: findQ.trim() })) as {
        bills: Bill[];
      };
      if (!r.bills.length) return setProblem('BILL_NOT_FOUND');
      setRef(r.bills[0] as Bill);
      setPhone((p) => p || (r.bills[0]?.phone ?? ''));
      setReturns({});
      setProblem('');
    } catch (e) {
      setProblem(errText(e));
    }
  }
  // Bills put aside on this device for this store.
  useEffect(() => {
    if (site) setHeld(loadHeld(site));
  }, [site]);
  function keep(list: HeldBill[]) {
    setHeld(list);
    saveHeld(site, list);
  }
  function putAside() {
    try {
      keep(
        hold(
          loadHeld(site),
          { lines: cart, phone, manual, offers },
          Date.now(),
          newRef(),
        ),
      );
      reset();
      setProblem('');
    } catch (e) {
      setProblem(
        e instanceof Error && e.message === 'HOLD_FULL'
          ? bi(
              'Ten bills are already on hold. Finish or drop one first.',
              'दस बिल पहले से रुके हैं। पहले एक पूरा करें या हटाएँ।',
            )
          : bi('Nothing to hold.', 'रोकने के लिए कुछ नहीं।'),
      );
    }
  }
  function takeBack(id: string) {
    const { bill, rest } = resume(loadHeld(site), id);
    keep(rest);
    if (!bill) return;
    setCart(bill.lines);
    setSeller(bill.lines.find((l) => l.salesperson)?.salesperson ?? '');
    setPhone(bill.phone);
    setManual(bill.manual);
    setOffers(bill.offers);
    setProblem('');
  }
  function reset() {
    setCart([]);
    setSeller('');
    setReturns({});
    setRef(null);
    setManual('');
    setTenders({});
    setGiven('');
    setPhone('');
    setGvCode('');
    setPoints(null);
    setOffers(false);
    setReason('');
    setFindQ('');
    setParity('');
    clientRef.current = newRef();
  }

  const payable = quote?.payable ?? 0;
  // Refund amounts are typed as positive money paid out and sent negative.
  const sign = payable < 0 ? -1 : 1;
  const tendered =
    sign * Object.values(tenders).reduce((a, v) => a + paise(v), 0);
  const cashTender = paise(tenders.cash ?? '');
  const change = paise(given) > cashTender ? paise(given) - cashTender : 0;
  // Points show as a tender when the customer can use them, or when a bill
  // paid with points comes back.
  const pointsBack =
    payable < 0 && !!refBill?.tenders.some((t) => t.mode === 'loyalty');
  const modes = [
    ...(quote?.modes ?? ['cash', 'card', 'upi']),
    ...((payable > 0 && (points?.max.amount ?? 0) > 0) ||
    pointsBack ||
    tenders.loyalty
      ? ['loyalty']
      : []),
  ];
  const problemText = POINT_PROBLEM[problem]
    ? bi(...(POINT_PROBLEM[problem] as [string, string]))
    : problemWords(problem, bi);

  // The customer's points at this store's company, and the most this bill
  // can take in whole points.
  useEffect(() => {
    if (!site || offline || !/^[6-9][0-9]{9}$/.test(phone)) {
      setPoints(null);
      return;
    }
    let live = true;
    const t = setTimeout(() => {
      call({
        action: 'loyalty',
        site,
        phone,
        date,
        payable: Math.max(payable, 0),
      })
        .then(
          (r) =>
            live && setPoints((r as Points).program ? (r as Points) : null),
        )
        .catch(() => live && setPoints(null));
    }, 300);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [call, site, phone, date, payable, offline]);

  // With no internet: number the bill on this counter's own series, keep it on
  // this device and hand the shopper the printed bill. It is sent later.
  async function saveOffline() {
    if (!counter || !snap) return;
    const manualBp = Math.round(Number(manual || 0) * 100);
    const local = localQuote(snap, {
      date,
      lines: cart.map((l) => ({ item: l.item, qty: l.qty })),
      manualBp,
    });
    const { seq, no } = nextNumber(counter, date);
    const payTenders = Object.entries(tenders)
      .filter(([, v]) => paise(v) !== 0)
      .map(([mode, v]) => ({ mode, amount: paise(v) }));
    const body = {
      action: 'bill',
      site,
      date,
      clientRef: clientRef.current,
      lines: cart.map((l) => ({
        item: l.item,
        qty: l.qty,
        ...(l.salesperson ? { salesperson: l.salesperson } : {}),
      })),
      manualBp,
      tenders: payTenders,
      ...(given && payable > 0 ? { cashGiven: paise(given) } : {}),
      ...(phone ? { customerPhone: phone } : {}),
      ...(phone && offers ? { marketingConsent: true } : {}),
      offline: {
        counter: counter.id,
        device,
        seq,
        at: new Date().toISOString(),
        printedPayable: local.priced.payable,
        roundTo: snap.policy.roundTo,
        maxManualBp: snap.policy.maxManualDiscountBp,
        promotions: local.offers,
        lines: local.input.map((l) => ({ price: l.price, mrp: l.mrp })),
      },
    };
    await keepWaiting({
      clientRef: clientRef.current,
      site,
      created: Date.now(),
      no,
      payable: local.priced.payable,
      body,
    });
    const next = { ...counter, used: [...counter.used, { date, seq }] };
    await saveCounter(next);
    setCounter(next);
    setQueue(await waiting(site));
    const p = local.priced;
    const names = new Map(snap.items.map((i) => [i.id, i.name]));
    // The bill is already kept: a paper that can't be built must not stop
    // the counter, or the cashier may save the same sale twice.
    let invoice: InvoiceView | undefined;
    try {
      invoice = invoiceView({
        seller: {
          legalName: snap.store.unit,
          address: snap.store.address ?? null,
          gstin: snap.store.gstin,
          stateCode: snap.store.stateCode ?? null,
          store: snap.store.name,
          city: snap.store.city ?? null,
          scheme: snap.store.scheme ?? 'regular',
        },
        no,
        date,
        at: body.offline.at,
        customer: { phone: phone || null, name: null },
        lines: p.lines.map((l, n) => ({
          name: names.get(cart[n]?.item as string) ?? '',
          hsn: local.input[n]?.hsn ?? '',
          qty: local.input[n]?.qty ?? 0,
          price: local.input[n]?.price ?? 0,
          discount: l.promoDiscount + l.manualDiscount,
          taxable: l.taxable,
          rate: l.rate,
          cgst: l.cgst,
          sgst: l.sgst,
          igst: l.igst,
        })),
        roundOff: p.roundOff,
        payable: p.payable,
        tenders: payTenders,
        offline: true,
        contact: contact || null,
      });
    } catch {
      invoice = undefined;
    }
    setReceipt({
      ...(invoice ? { invoice } : {}),
      ...(phone && contact ? { privacy: contact } : {}),
      no,
      payable: p.payable,
      change,
      net: p.net,
      taxable: p.taxable,
      cgst: p.cgst,
      sgst: p.sgst,
      igst: p.igst,
      roundOff: p.roundOff,
      promoDiscount: p.promoDiscount,
      manualDiscount: p.manualDiscount,
      deficits: 0,
      offline: true,
    });
    reset();
  }

  async function save() {
    wait(true);
    setProblem('');
    if (offline) {
      try {
        await saveOffline();
      } catch (e) {
        setProblem(errText(e));
      } finally {
        wait(false);
      }
      return;
    }
    try {
      const r = (await call({
        action: 'bill',
        site,
        date,
        clientRef: clientRef.current,
        lines: cart.map((l) => ({
          item: l.item,
          qty: l.qty,
          ...(l.parityOf ? { parityOf: l.parityOf } : {}),
          ...(l.salesperson ? { salesperson: l.salesperson } : {}),
        })),
        returns: returnLines,
        manualBp: Math.round(Number(manual || 0) * 100),
        tenders: Object.entries(tenders)
          .filter(([, v]) => paise(v) !== 0)
          .map(([mode, v]) => ({
            mode,
            amount: sign * paise(v),
            ...(mode === 'gift_voucher' && gvCode
              ? { reference: gvCode.trim().toUpperCase() }
              : {}),
          })),
        ...(given && payable > 0 ? { cashGiven: paise(given) } : {}),
        ...(phone ? { customerPhone: phone } : {}),
        ...(phone && offers ? { marketingConsent: true } : {}),
        ...(reason ? { reason } : {}),
      })) as Receipt;
      setReceipt(phone && contact ? { ...r, privacy: contact } : r);
      reset();
    } catch (e) {
      // The connection dropped: this counter can carry on offline. The same
      // client reference stops a double bill if the first one did arrive.
      if (lost(e) && counter && snap && !returnLines.length)
        setProblem('OFFLINE_SAVE_AGAIN');
      else if (!isNetworkError(e)) setProblem(errText(e));
      else setProblem('NO_INTERNET');
    } finally {
      wait(false);
    }
  }

  if (!stores.length)
    return (
      <section className="nejCard">
        <h3>{bi('Billing counter', 'बिलिंग काउंटर')}</h3>
        <p className="erpEmpty">
          {bi(
            'Add a store (COCO, FOFO or shop-in-shop) under Stores & warehouses first.',
            'पहले "स्टोर व गोदाम" में एक स्टोर (COCO, FOFO या शॉप-इन-शॉप) जोड़ें।',
          )}
        </p>
      </section>
    );

  return (
    <div className="posGrid">
      <section className="nejCard">
        <div className="erpFilters">
          <StorePick
            bi={bi}
            sites={stores}
            site={site}
            pick={(id) => (pick(id), reset())}
          />
        </div>
        <CounterPanel
          bi={bi}
          call={call}
          site={site}
          online={online}
          counter={counter}
          snap={snap}
          queue={queue}
          claim={claim}
          refreshCopy={refreshCopy}
          retry={async (ref) => {
            const w = queue.find((x) => x.clientRef === ref);
            if (w) await keepWaiting({ ...w, problem: undefined });
            setQueue(await waiting(site));
            void flush();
          }}
        />
        {day === null && !offline && (
          <form
            className="posDay"
            onSubmit={(e) => {
              e.preventDefault();
              const f = new FormData(e.currentTarget);
              void call({
                action: 'dayOpen',
                site,
                date: String(f.get('date')),
                openingFloat: paise(String(f.get('float'))),
              })
                .then(loadDay)
                .catch((x) => setProblem(errText(x)));
            }}
          >
            <h3>{bi('Open the day', 'दिन शुरू करें')}</h3>
            <L label={bi('Business date', 'कारोबार की तारीख')}>
              <input
                name="date"
                type="date"
                defaultValue={today()}
                max={today()}
                required
              />
            </L>
            <L
              label={bi('Cash float in the drawer (₹)', 'दराज़ में नकद फ़्लोट (₹)')}
            >
              <input
                name="float"
                type="number"
                min={0}
                step="0.01"
                defaultValue={lastFloat / 100}
                required
              />
            </L>
            <button className="primary">{bi('Open day', 'दिन खोलें')}</button>
          </form>
        )}
        {day && (
          <p className="posStatus">
            {bi('Day open', 'दिन खुला')}: <b>{day.date}</b>
          </p>
        )}

        <h3>{bi('Scan or search', 'स्कैन या खोजें')}</h3>
        <input
          type="search"
          aria-label={bi('Barcode, SKU or name', 'बारकोड, SKU या नाम')}
          placeholder={bi('Barcode, SKU or name', 'बारकोड, SKU या नाम')}
          value={q}
          onChange={(e) => void search(e.target.value)}
          role="combobox"
          aria-expanded={hits.length > 0}
          aria-controls="pos-hits"
          aria-activedescendant={hitAt >= 0 ? 'pos-hit-' + hitAt : undefined}
          onKeyDown={(e) => {
            // Arrow keys walk the suggestions; Enter takes the one chosen,
            // or looks the typed code up exactly (barcode guns end in Enter).
            if (e.key === 'ArrowDown' && hits.length) {
              e.preventDefault();
              setHitAt((p) => (p + 1) % hits.length);
            } else if (e.key === 'ArrowUp' && hits.length) {
              e.preventDefault();
              setHitAt((p) => (p <= 0 ? hits.length - 1 : p - 1));
            } else if (e.key === 'Escape') {
              setHits([]);
              setHitAt(-1);
            } else if (e.key === 'Enter') {
              e.preventDefault();
              const chosen = hitAt >= 0 ? hits[hitAt] : undefined;
              if (chosen) {
                setQ('');
                setHits([]);
                setHitAt(-1);
                add(chosen);
              } else void enter(e.currentTarget.value);
            }
          }}
        />
        {hits.length > 0 && (
          <div className="nejList posHits" id="pos-hits" role="listbox">
            {hits.map((h, i) => (
              <button
                type="button"
                className="erpRow"
                key={h.id}
                id={'pos-hit-' + i}
                role="option"
                aria-selected={i === hitAt}
                onMouseEnter={() => setHitAt(i)}
                onClick={() => add(h)}
              >
                <b>{marked(h.sku, q)}</b>
                <span>{marked(h.style, q)}</span>
                <span>{rupees(h.rsp)}</span>
              </button>
            ))}
          </div>
        )}

        {held.length > 0 && (
          <div
            className="posHeld"
            role="region"
            aria-label={bi('Bills on hold', 'रुके हुए बिल')}
          >
            <h3>{bi('Bills on hold', 'रुके हुए बिल')}</h3>
            {held.map((b) => (
              <div className="posLine" key={b.id}>
                <b>
                  {b.lines[0]?.sku}
                  {b.lines.length > 1 &&
                    bi(
                      ` and ${b.lines.length - 1} more`,
                      ` और ${b.lines.length - 1}`,
                    )}
                  <small>
                    {bi(
                      `${heldPieces(b)} pieces · held at ${new Date(b.at).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })}`,
                      `${heldPieces(b)} पीस · ${new Date(b.at).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })} पर रोका`,
                    )}
                    {b.phone && ` · ${b.phone}`}
                  </small>
                </b>
                <button
                  type="button"
                  disabled={busy || cart.length > 0 || returnLines.length > 0}
                  title={
                    cart.length || returnLines.length
                      ? bi(
                          'Hold or finish the bill on screen first',
                          'पहले स्क्रीन वाला बिल रोकें या पूरा करें',
                        )
                      : undefined
                  }
                  onClick={() => takeBack(b.id)}
                >
                  {bi('Resume', 'फिर खोलें')}
                </button>
                <button
                  type="button"
                  aria-label={bi(
                    `Drop held bill ${b.lines[0]?.sku ?? ''}`,
                    `रुका बिल हटाएँ ${b.lines[0]?.sku ?? ''}`,
                  )}
                  onClick={() => keep(resume(held, b.id).rest)}
                >
                  ✕
                </button>
              </div>
            ))}
          </div>
        )}

        <h3>{bi('Bill', 'बिल')}</h3>
        {staff.some((p) => p.active) && (
          <label className="posSeller">
            {bi('Salesperson', 'सेल्सपर्सन')}
            <select
              value={seller}
              onChange={(e) => {
                const v = e.target.value;
                setSeller(v);
                setCart((c) =>
                  c.map((l) => {
                    const rest = { ...l };
                    delete rest.salesperson;
                    return v ? { ...rest, salesperson: v } : rest;
                  }),
                );
              }}
            >
              <option value="">{bi('None', 'कोई नहीं')}</option>
              {staff
                .filter((p) => p.active)
                .map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.code} · {p.name}
                  </option>
                ))}
            </select>
          </label>
        )}
        {!cart.length && !returnLines.length && (
          <p className="erpEmpty">
            {bi('Nothing on the bill yet.', 'बिल में अभी कुछ नहीं।')}
          </p>
        )}
        <div className="erpLines">
          {cart.map((l, i) => {
            const priced = quote?.lines[i];
            return (
              <div className="posLine" key={l.item + (l.parityOf ?? '') + i}>
                <b>
                  {l.sku}
                  <small>
                    {l.name}
                    {l.parityOf &&
                      ' · ' +
                        bi('exchange at paid price', 'चुकाई गई कीमत पर बदलाव')}
                    {priced?.promotionCode && ' · ' + priced.promotionCode}
                    {l.salesperson &&
                      ' · ' +
                        (staff.find((p) => p.id === l.salesperson)?.code ?? '')}
                  </small>
                </b>
                <input
                  aria-label={bi('Quantity', 'मात्रा')}
                  type="number"
                  min={1}
                  step={1}
                  value={pieces(l.qty)}
                  onChange={(e) =>
                    setCart((c) =>
                      c.map((x, j) =>
                        j === i
                          ? {
                              ...x,
                              qty:
                                Math.max(
                                  1,
                                  Math.round(Number(e.target.value) || 1),
                                ) * 1000,
                            }
                          : x,
                      ),
                    )
                  }
                />
                <span>{priced ? rupees(priced.net) : '…'}</span>
                <button
                  type="button"
                  aria-label={bi('Remove', 'हटाएँ')}
                  onClick={() => setCart((c) => c.filter((_, j) => j !== i))}
                >
                  ×
                </button>
              </div>
            );
          })}
        </div>

        {!offline && (
          <details className="posReturn" open={!!refBill}>
            <summary>{bi('Return or exchange', 'वापसी या बदलाव')}</summary>
            <div className="erpFilters">
              <input
                aria-label={bi(
                  'Bill number or customer mobile',
                  'बिल नंबर या ग्राहक मोबाइल',
                )}
                placeholder={bi('Bill number or mobile', 'बिल नंबर या मोबाइल')}
                value={findQ}
                onChange={(e) => setFindQ(e.target.value)}
              />
              <button
                type="button"
                disabled={findQ.trim().length < 3}
                onClick={() => void find()}
              >
                {bi('Find bill', 'बिल खोजें')}
              </button>
            </div>
            {refBill && (
              <>
                <p>
                  <b>{refBill.no}</b> · {refBill.date} · {refBill.siteName} ·{' '}
                  {rupees(refBill.payable)}
                </p>
                <details className="erpDocNotesToggle">
                  <summary>{bi('Team notes', 'टीम नोट')}</summary>
                  <DocNotes
                    key={refBill.no}
                    bi={bi}
                    call={call}
                    type="bill"
                    docRef={refBill.no}
                  />
                </details>
                {refBill.lines
                  .filter((l) => l.qty > 0)
                  .map((l) => {
                    const left = pieces(l.qty - l.returned);
                    return (
                      <div className="posLine" key={l.id}>
                        <b>
                          {l.sku}
                          <small>
                            {bi('paid', 'चुकाया')} {rupees(l.net)} ·{' '}
                            {bi('can return', 'वापसी योग्य')} {left}
                          </small>
                        </b>
                        <input
                          aria-label={bi('Pieces back', 'वापस पीस')}
                          type="number"
                          min={0}
                          max={left}
                          value={pieces(returns[l.id] ?? 0)}
                          disabled={!left}
                          onChange={(e) =>
                            setReturns((r) => ({
                              ...r,
                              [l.id]:
                                Math.min(
                                  left,
                                  Math.max(
                                    0,
                                    Math.round(Number(e.target.value) || 0),
                                  ),
                                ) * 1000,
                            }))
                          }
                        />
                        <button
                          type="button"
                          disabled={!returns[l.id]}
                          title={bi(
                            'Same article, other size or colour',
                            'वही आर्टिकल, दूसरा साइज़ या रंग',
                          )}
                          onClick={() => setParity(l.id)}
                        >
                          {bi('Swap size', 'साइज़ बदलें')}
                        </button>
                      </div>
                    );
                  })}
                <L label={bi('Reason for return', 'वापसी का कारण')}>
                  <input
                    value={reason}
                    maxLength={120}
                    onChange={(e) => setReason(e.target.value)}
                  />
                </L>
              </>
            )}
            {parity && (
              <ParityPick
                bi={bi}
                call={call}
                article={
                  refBill?.lines
                    .find((l) => l.id === parity)
                    ?.sku.split('-')[0] ?? ''
                }
                done={(f) => {
                  if (f)
                    setCart((c) => [
                      ...c,
                      {
                        item: f.id,
                        sku: f.sku,
                        name: f.style,
                        qty: returns[parity] ?? 1000,
                        parityOf: parity,
                        ...(seller ? { salesperson: seller } : {}),
                      },
                    ]);
                  setParity('');
                }}
              />
            )}
          </details>
        )}
      </section>

      {cart.length > 0 && (
        <div
          className="posDock"
          role="region"
          aria-label={bi('Amount due', 'देय राशि')}
        >
          <span>
            {bi('Due', 'देय')} <b>{rupees(Math.abs(payable))}</b>
          </span>
          <a className="primary" href="#pos-pay">
            {bi('Go to payment', 'भुगतान पर जाएँ')} ↓
          </a>
        </div>
      )}
      <section className="nejCard posPay" id="pos-pay">
        <h3>{bi('Payment', 'भुगतान')}</h3>
        {canTest && (
          <label className="posToggle">
            <input
              type="checkbox"
              checked={testMode}
              onChange={(e) => setTest(e.target.checked)}
            />{' '}
            {bi(
              'HQ test mode: try promotions still in test (nothing is saved)',
              'HQ टेस्ट मोड: टेस्ट वाले ऑफ़र आज़माएँ (कुछ सहेजा नहीं जाता)',
            )}
          </label>
        )}
        <L
          label={bi(
            `Manual discount (%)${quote ? ' · max ' + quote.maxManualBp / 100 + '%' : ''}`,
            `मैनुअल छूट (%)${quote ? ' · अधिकतम ' + quote.maxManualBp / 100 + '%' : ''}`,
          )}
        >
          <input
            type="number"
            min={0}
            max={100}
            step="0.5"
            value={manual}
            onChange={(e) => setManual(e.target.value)}
          />
        </L>
        {quote && (
          <dl className="posTotals">
            {quote.gross > 0 && (
              <FragmentRow
                label={bi('Items', 'आइटम')}
                value={rupees(quote.gross)}
              />
            )}
            {quote.promotions.map((p) => (
              <FragmentRow
                key={p.code}
                label={bi('Offer', 'ऑफ़र') + ' ' + p.code}
                value={rupees(-p.discount)}
              />
            ))}
            {quote.manualDiscount > 0 && (
              <FragmentRow
                label={bi('Manual discount', 'मैनुअल छूट')}
                value={rupees(-quote.manualDiscount)}
              />
            )}
            {quote.returned > 0 && (
              <FragmentRow
                label={bi('Returned', 'वापस')}
                value={rupees(-quote.returned)}
              />
            )}
            {quote.roundOff !== 0 && (
              <FragmentRow
                label={bi('Rounding', 'राउंडिंग')}
                value={rupees(quote.roundOff)}
              />
            )}
            <dt className="posDue">
              {payable < 0 ? bi('Refund', 'रिफ़ंड') : bi('To pay', 'देय')}
            </dt>
            <dd className="posDue">{rupees(Math.abs(payable))}</dd>
          </dl>
        )}
        {problem && (
          <p role="alert" className="erpWarn">
            {problemText}
          </p>
        )}
        {quote && payable !== 0 && (
          <>
            <div className="posModes">
              {modes.map((m) => (
                <L key={m} label={bi(...(MODE[m] ?? [m, m]))}>
                  <input
                    type="number"
                    step="0.01"
                    inputMode="decimal"
                    value={tenders[m] ?? ''}
                    onFocus={(e) => {
                      const box = e.currentTarget;
                      if (!tenders[m] && tendered !== payable)
                        setTenders((t) => ({
                          ...t,
                          [m]: (Math.abs(payable - tendered) / 100).toFixed(2),
                        }));
                      // Select the suggested amount so typing replaces it
                      // instead of adding digits on the end.
                      requestAnimationFrame(() => box.select());
                    }}
                    onChange={(e) =>
                      setTenders((t) => ({ ...t, [m]: e.target.value }))
                    }
                  />
                </L>
              ))}
            </div>
            {paise(tenders.gift_voucher ?? '') > 0 && (
              <L label={bi('Gift voucher code', 'गिफ़्ट वाउचर कोड')}>
                <input
                  value={gvCode}
                  maxLength={12}
                  autoCapitalize="characters"
                  onChange={(e) => setGvCode(e.target.value)}
                />
              </L>
            )}
            {payable > 0 && cashTender > 0 && (
              <L label={bi('Cash handed over (₹)', 'ग्राहक ने दिया नकद (₹)')}>
                <input
                  type="number"
                  step="0.01"
                  value={given}
                  onChange={(e) => setGiven(e.target.value)}
                />
              </L>
            )}
            {change > 0 && (
              <p className="posChange">
                {bi('Change to return', 'वापस देने हैं')}: <b>{rupees(change)}</b>
              </p>
            )}
            {tendered !== payable && (
              <p className="erpWarn">
                {payable < 0
                  ? bi('Still to pay out', 'अभी लौटाने हैं')
                  : bi('Still to tender', 'अभी बाकी')}
                : {rupees(Math.abs(payable - tendered))}
              </p>
            )}
          </>
        )}
        <L label={bi('Customer mobile (optional)', 'ग्राहक मोबाइल (वैकल्पिक)')}>
          <input
            inputMode="numeric"
            maxLength={10}
            value={phone}
            onChange={(e) => setPhone(e.target.value.replace(/\D/g, ''))}
          />
        </L>
        {/^[6-9][0-9]{9}$/.test(phone) && notice && (
          <p className="posNotice">
            {notice}
            {contact && (
              <>
                {' '}
                {bi('Questions or requests', 'सवाल या अनुरोध')}: {contact}
              </>
            )}
          </p>
        )}
        {/^[6-9][0-9]{9}$/.test(phone) && (
          <label className="posConsent">
            <input
              type="checkbox"
              checked={offers}
              onChange={(e) => setOffers(e.target.checked)}
            />
            <span>
              {bi(
                'Customer agrees to get offers by SMS or WhatsApp',
                'ग्राहक SMS या WhatsApp पर ऑफ़र पाने के लिए सहमत है',
              )}
            </span>
          </label>
        )}
        {points && (
          <p className="posStatus">
            {bi('Points', 'पॉइंट')}: <b>{points.points}</b> (
            {rupees(points.value)})
            {points.expiringSoon > 0 &&
              ' · ' +
                bi(
                  `${points.expiringSoon} expire within 30 days`,
                  `${points.expiringSoon} अगले 30 दिन में खत्म`,
                )}{' '}
            {payable > 0 && points.max.amount > 0 && (
              <button
                type="button"
                onClick={() =>
                  setTenders((t) => ({
                    ...t,
                    loyalty: (points.max.amount / 100).toFixed(2),
                  }))
                }
              >
                {bi(
                  `Use ${points.max.points} points (${rupees(points.max.amount)})`,
                  `${points.max.points} पॉइंट इस्तेमाल करें (${rupees(points.max.amount)})`,
                )}
              </button>
            )}
          </p>
        )}
        <button
          className="primary"
          disabled={
            busy ||
            !quote ||
            (!day && !offline) ||
            testMode ||
            tendered !== payable ||
            (returnLines.length > 0 && reason.trim().length < 2)
          }
          onClick={() => void save()}
        >
          {payable < 0
            ? bi('Save refund', 'रिफ़ंड सहेजें')
            : bi('Save bill', 'बिल सहेजें')}
        </button>
        <button
          type="button"
          disabled={
            busy || !cart.length || returnLines.length > 0 || Boolean(refBill)
          }
          onClick={putAside}
        >
          {bi('Hold bill', 'बिल रोकें')}
        </button>
        {!day && !offline && (
          <p className="erpEmpty">
            {bi('Open the day to bill.', 'बिलिंग के लिए दिन खोलें।')}
          </p>
        )}
        {receipt && (
          <ReceiptCard
            bi={bi}
            call={call}
            r={receipt}
            close={() => setReceipt(null)}
          />
        )}
      </section>
    </div>
  );
}

function FragmentRow({ label, value }: { label: string; value: string }) {
  return (
    <>
      <dt>{label}</dt>
      <dd>{value}</dd>
    </>
  );
}

function ParityPick({
  bi,
  call,
  article,
  done,
}: {
  bi: Bi;
  call: Call;
  article: string;
  done: (f: Found | null) => void;
}) {
  const [options, setOptions] = useState<Found[]>([]);
  useEffect(() => {
    void call({ action: 'lookup', q: article })
      .then((r) => setOptions((r as { items: Found[] }).items))
      .catch(() => setOptions([]));
  }, [call, article]);
  return (
    <div className="nejList posHits">
      <p className="erpEmpty">
        {bi('Pick the new size or colour', 'नया साइज़ या रंग चुनें')}
      </p>
      {options.map((o) => (
        <button
          type="button"
          className="erpRow"
          key={o.id}
          onClick={() => done(o)}
        >
          <b>{o.sku}</b>
          <span>{o.style}</span>
        </button>
      ))}
      <button type="button" className="erpRow" onClick={() => done(null)}>
        <b>{bi('Cancel', 'रद्द करें')}</b>
      </button>
    </div>
  );
}

// This device's counter: pick or add one, keep a copy of items and offers, and
// see bills waiting to be sent or refused by the office.
const WAIT_PROBLEM: Record<string, [string, string]> = {
  OFFLINE_TOTAL_MISMATCH: [
    'total does not match the office prices',
    'कुल रकम ऑफ़िस की कीमतों से मेल नहीं खाती',
  ],
  COUNTER_NUMBER_USED: ['bill number already used', 'बिल नंबर पहले से इस्तेमाल'],
  PERIOD_LOCKED: ['the month is closed', 'महीना बंद है'],
};

function CounterPanel({
  bi,
  call,
  site,
  online,
  counter,
  snap,
  queue,
  claim,
  refreshCopy,
  retry,
}: {
  bi: Bi;
  call: Call;
  site: string;
  online: boolean;
  counter: DeviceCounter | null;
  snap: Snapshot | null;
  queue: Waiting[];
  claim: (id: string, force?: boolean) => Promise<void>;
  refreshCopy: () => Promise<void>;
  retry: (clientRef: string) => Promise<void>;
}) {
  const [list, setList] = useState<
    { id: string; code: string; prefix: string; device: string | null }[]
  >([]);
  const [chosen, setChosen] = useState('');
  const [code, setCode] = useState('');
  const [note, setNote] = useState('');
  useEffect(() => {
    if (!site || !online || counter) return;
    call({ action: 'counters', site })
      .then((r) => {
        const c = (r as { counters: typeof list }).counters;
        setList(c);
        setChosen(c[0]?.id ?? '');
      })
      .catch(() => setList([]));
  }, [call, site, online, counter]);
  const waitingNow = queue.filter((w) => !w.problem);
  const refused = queue.filter((w) => w.problem);
  return (
    <div
      className="posCounter"
      role="region"
      aria-label={bi('This counter', 'यह काउंटर')}
    >
      <p className={online ? 'posStatus' : 'erpWarn'}>
        {online
          ? bi('Online', 'ऑनलाइन')
          : counter && snap
            ? bi(
                'Offline: bills are kept on this device and sent when the internet is back.',
                'ऑफ़लाइन: बिल इस डिवाइस पर रहेंगे और इंटरनेट आने पर भेजे जाएँगे।',
              )
            : bi(
                'Offline. This device is not set up to bill without internet.',
                'ऑफ़लाइन। यह डिवाइस बिना इंटरनेट बिलिंग के लिए सेट नहीं है।',
              )}
        {waitingNow.length > 0 &&
          ' · ' +
            bi(
              `${waitingNow.length} bills waiting to be sent`,
              `${waitingNow.length} बिल भेजने बाकी`,
            )}
      </p>
      {counter ? (
        <p className="posStatus">
          {bi('Counter', 'काउंटर')} <b>{counter.code}</b> ·{' '}
          {bi('bills numbered', 'बिल नंबर')} {counter.prefix}/…
          {snap &&
            ' · ' +
              bi(
                `copy of ${snap.items.length} items from ${new Date(snap.at).toLocaleString('en-IN')}`,
                `${snap.items.length} आइटम की कॉपी, ${new Date(snap.at).toLocaleString('en-IN')}`,
              )}{' '}
          {online && (
            <button type="button" onClick={() => void refreshCopy()}>
              {bi('Refresh copy', 'कॉपी ताज़ा करें')}
            </button>
          )}
        </p>
      ) : (
        online && (
          <details>
            <summary>
              {bi('Set up offline billing', 'ऑफ़लाइन बिलिंग सेट करें')}
            </summary>
            {list.length > 0 && (
              <div className="erpFilters">
                <L label={bi('Counter', 'काउंटर')}>
                  <select
                    value={chosen}
                    onChange={(e) => setChosen(e.target.value)}
                  >
                    {list.map((k) => (
                      <option key={k.id} value={k.id}>
                        {k.code} · {k.prefix}
                        {k.device ? ' · ' + bi('in use', 'इस्तेमाल में') : ''}
                      </option>
                    ))}
                  </select>
                </L>
                <button
                  type="button"
                  disabled={!chosen}
                  onClick={() => {
                    setNote('');
                    void claim(chosen);
                  }}
                >
                  {bi('Use on this device', 'इस डिवाइस पर इस्तेमाल करें')}
                </button>
                <button
                  type="button"
                  disabled={!chosen}
                  onClick={() => void claim(chosen, true)}
                >
                  {bi('Move here (manager)', 'यहाँ लाएँ (मैनेजर)')}
                </button>
              </div>
            )}
            <form
              className="erpFilters"
              onSubmit={(e) => {
                e.preventDefault();
                call({ action: 'counterSave', site, code: code.trim() })
                  .then((r) => {
                    setCode('');
                    return claim((r as { id: string }).id);
                  })
                  .catch((x) => setNote(errText(x)));
              }}
            >
              <L label={bi('New counter code', 'नया काउंटर कोड')}>
                <input
                  value={code}
                  maxLength={3}
                  placeholder="C1"
                  autoCapitalize="characters"
                  onChange={(e) =>
                    setCode(
                      e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''),
                    )
                  }
                />
              </L>
              <button disabled={!code}>
                {bi('Add counter (manager)', 'काउंटर जोड़ें (मैनेजर)')}
              </button>
            </form>
            {note && (
              <p role="alert" className="erpWarn">
                {note}
              </p>
            )}
          </details>
        )
      )}
      {refused.length > 0 && (
        <ul className="erpWarn">
          {refused.map((w) => (
            <li key={w.clientRef}>
              {w.no} · {rupees(w.payable)} ·{' '}
              {w.problem && WAIT_PROBLEM[w.problem]
                ? bi(...(WAIT_PROBLEM[w.problem] as [string, string]))
                : w.problem}{' '}
              <button type="button" onClick={() => void retry(w.clientRef)}>
                {bi('Try again', 'फिर भेजें')}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function ReceiptCard({
  bi,
  call,
  r,
  close,
}: {
  bi: Bi;
  call: Call;
  r: Receipt;
  close: () => void;
}) {
  const [invoice, setInvoice] = useState<InvoiceView | null>(r.invoice ?? null);
  const [width, setWidth] = usePaperWidth();
  const [printer, setPrinter] = useCounterPrinter();
  const [printNote, setPrintNote] = useState('');
  const printed = useRef(false);
  const print = (v: InvoiceView | null) => {
    setPrintNote('');
    if (!v) return window.print();
    printInvoice(v, printer, colsFor(width)).catch((e: unknown) =>
      setPrintNote(printProblem(bi, e)),
    );
  };
  // Straight to the receipt printer once the bill is ready, when set to.
  useEffect(() => {
    if (!invoice || printed.current || !printer.auto) return;
    if (printer.to === 'browser') return;
    printed.current = true;
    print(invoice);
  }, [invoice, printer]);
  useEffect(() => {
    if (r.invoice || !r.id) return;
    let live = true;
    call({ action: 'billPrint', bill: r.id })
      .then((v) => live && setInvoice(v as InvoiceView))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [call, r.id, r.invoice]);
  return (
    <div
      className={invoice ? 'posReceipt' : 'posReceipt printArea'}
      role="status"
    >
      <h3>
        {r.payable < 0
          ? bi('Refund saved', 'रिफ़ंड सहेजा गया')
          : bi('Bill saved', 'बिल सहेजा गया')}{' '}
        · {r.no}
      </h3>
      {invoice ? (
        r.change > 0 && (
          <dl className="posTotals">
            <dt className="posDue">{bi('Change given', 'वापस दिए')}</dt>
            <dd className="posDue">{rupees(r.change)}</dd>
          </dl>
        )
      ) : (
        <dl className="posTotals">
          <FragmentRow
            label={bi('Taxable value', 'कर योग्य मूल्य')}
            value={rupees(r.taxable)}
          />
          {r.cgst !== 0 && <FragmentRow label="CGST" value={rupees(r.cgst)} />}
          {r.sgst !== 0 && <FragmentRow label="SGST" value={rupees(r.sgst)} />}
          {r.igst !== 0 && <FragmentRow label="IGST" value={rupees(r.igst)} />}
          {r.roundOff !== 0 && (
            <FragmentRow
              label={bi('Rounding', 'राउंडिंग')}
              value={rupees(r.roundOff)}
            />
          )}
          <dt className="posDue">{bi('Total', 'कुल')}</dt>
          <dd className="posDue">{rupees(r.payable)}</dd>
          {r.change > 0 && (
            <FragmentRow
              label={bi('Change given', 'वापस दिए')}
              value={rupees(r.change)}
            />
          )}
        </dl>
      )}
      {r.points && (
        <p className="posStatus">
          {[
            r.points.redeemed > 0 &&
              bi(
                `${r.points.redeemed} points used`,
                `${r.points.redeemed} पॉइंट इस्तेमाल`,
              ),
            r.points.refunded > 0 &&
              bi(
                `${r.points.refunded} points given back`,
                `${r.points.refunded} पॉइंट वापस`,
              ),
            r.points.reversed > 0 &&
              bi(
                `${r.points.reversed} points taken back`,
                `${r.points.reversed} पॉइंट वापस लिए`,
              ),
            r.points.earned > 0 &&
              bi(
                `${r.points.earned} points earned`,
                `${r.points.earned} पॉइंट मिले`,
              ),
            bi(
              `balance ${r.points.balance} points (${rupees(r.points.balanceValue)})`,
              `बाकी ${r.points.balance} पॉइंट (${rupees(r.points.balanceValue)})`,
            ),
          ]
            .filter(Boolean)
            .join(' · ')}
        </p>
      )}
      {r.privacy && !invoice && (
        <p className="posStatus">
          {bi(
            'To see, correct or erase your mobile number, contact',
            'अपना मोबाइल नंबर देखने, सुधारने या मिटाने के लिए संपर्क करें',
          )}
          : {r.privacy}
        </p>
      )}
      {r.points && r.points.notRecovered > 0 && (
        <p className="erpWarn">
          {bi(
            `${r.points.notRecovered} points from the original bill were already used and could not be taken back.`,
            `मूल बिल के ${r.points.notRecovered} पॉइंट पहले ही इस्तेमाल हो चुके थे, वापस नहीं लिए जा सके।`,
          )}
        </p>
      )}
      {r.offline && (
        <p className="erpWarn">
          {bi(
            'Saved on this device with no internet. It is sent to the office when the internet is back.',
            'बिना इंटरनेट के इस डिवाइस पर सहेजा गया। इंटरनेट आने पर ऑफ़िस भेजा जाएगा।',
          )}
        </p>
      )}
      {r.deficits > 0 && (
        <p className="erpWarn">
          {bi(
            'Some items were billed without stock; they will be costed when stock arrives.',
            'कुछ आइटम बिना स्टॉक के बिल हुए; स्टॉक आने पर उनकी लागत लगेगी।',
          )}
        </p>
      )}
      {invoice && <InvoicePaper v={invoice} width={width} />}
      {invoice && (
        <PrinterPicker
          bi={bi}
          width={width}
          setWidth={setWidth}
          printer={printer}
          setPrinter={setPrinter}
        />
      )}
      {printNote && <p role="alert">{printNote}</p>}
      <button type="button" onClick={() => print(invoice)}>
        {invoice
          ? invoice.title === 'credit_note'
            ? bi('Print credit note', 'क्रेडिट नोट प्रिंट करें')
            : bi('Print invoice', 'इनवॉइस प्रिंट करें')
          : bi('Print', 'प्रिंट')}
      </button>{' '}
      <button type="button" onClick={close}>
        {bi('Next customer', 'अगला ग्राहक')}
      </button>
    </div>
  );
}

// ---- Store day: petty cash, bills, till-to-bank close ----------------------------

type DayView = {
  day: {
    id: string;
    date: string;
    status: string;
    openingFloat: number;
    cashExpected: number | null;
    counted: number | null;
    deposited: number | null;
    floatRetained: number | null;
    variance: number | null;
    note: string | null;
  } | null;
  totals?: { bills: number; sales: number; refunds: number; tax: number };
  modes?: { mode: string; amount: number; n: number }[];
  petty?: {
    id: string;
    head: string;
    amount: number;
    narration: string | null;
  }[];
  expected?: number;
  lastFloat: number;
};

export function DayTab({
  bi,
  sites,
  call,
  canClose,
  manages = false,
}: {
  bi: Bi;
  sites: Site[];
  call: Call;
  canClose: boolean;
  manages?: boolean;
}) {
  const stores = sites.filter((s) => STORE_KINDS.has(s.kind));
  const [site, pick] = useState(stores[0]?.id ?? '');
  const [d, setD] = useState<DayView | null>(null);
  const [bills, setBills] = useState<Bill[]>([]);
  // A reprint of a saved bill: the paper says DUPLICATE.
  const [copy, setCopy] = useState<InvoiceView | null>(null);
  const [notesOn, setNotesOn] = useState('');
  const [width, setWidth] = usePaperWidth();
  const [printer, setPrinter] = useCounterPrinter();
  const [printNote, setPrintNote] = useState('');
  const [deposit, setDeposit] = useState('');
  const [keep, setKeep] = useState('');
  const [note, setNote] = useState('');
  const [msg, say] = useState('');
  const load = useCallback(async () => {
    if (!site) return;
    try {
      const r = (await call({ action: 'day', site })) as DayView;
      setD(r);
      if (r.day)
        setBills(
          (
            (await call({ action: 'bills', site, date: r.day.date })) as {
              bills: Bill[];
            }
          ).bills,
        );
      else setBills([]);
    } catch (e) {
      say(errText(e));
    }
  }, [call, site]);
  useEffect(() => {
    void load();
  }, [load]);
  // Bills made offline on this device that have not reached the office yet.
  const [unsent, setUnsent] = useState(0);
  useEffect(() => {
    if (!site || typeof indexedDB === 'undefined') return;
    waiting(site)
      .then((w) => setUnsent(w.length))
      .catch(() => setUnsent(0));
  }, [site, d]);
  const counted = paise(deposit) + paise(keep);
  const expected = d?.expected ?? 0;
  const run = (body: Record<string, unknown>, ok: string) =>
    call(body)
      .then(() => (say(ok), load()))
      .catch((e) => say(errText(e)));

  if (!stores.length)
    return (
      <p className="erpEmpty">{bi('Add a store first.', 'पहले स्टोर जोड़ें।')}</p>
    );
  const open = d?.day?.status === 'open';
  return (
    <div className="nejGrid">
      <section className="nejCard">
        <div className="erpFilters">
          <StorePick bi={bi} sites={stores} site={site} pick={pick} />
        </div>
        {!d?.day && (
          <p className="erpEmpty">
            {bi(
              'No day opened yet at this store.',
              'इस स्टोर पर अभी कोई दिन नहीं खुला।',
            )}
          </p>
        )}
        {d?.day && (
          <>
            <h3>
              {d.day.date} · {open ? bi('open', 'खुला') : bi('closed', 'बंद')}
            </h3>
            <dl className="posTotals">
              <FragmentRow
                label={bi('Bills', 'बिल')}
                value={String(d.totals?.bills ?? 0)}
              />
              <FragmentRow
                label={bi('Sales', 'बिक्री')}
                value={rupees(d.totals?.sales ?? 0)}
              />
              <FragmentRow
                label={bi('Refunds', 'रिफ़ंड')}
                value={rupees(d.totals?.refunds ?? 0)}
              />
              <FragmentRow
                label={bi('GST collected', 'वसूला GST')}
                value={rupees(d.totals?.tax ?? 0)}
              />
              {(d.modes ?? []).map((m) => (
                <FragmentRow
                  key={m.mode}
                  label={bi(...(MODE[m.mode] ?? [m.mode, m.mode]))}
                  value={rupees(m.amount)}
                />
              ))}
              <FragmentRow
                label={bi('Opening float', 'शुरुआती फ़्लोट')}
                value={rupees(d.day.openingFloat)}
              />
              <FragmentRow
                label={bi('Petty cash', 'छोटे खर्च')}
                value={rupees(
                  -(d.petty ?? []).reduce((a, p) => a + Number(p.amount), 0),
                )}
              />
              <dt className="posDue">
                {bi(
                  'Cash that should be in the drawer',
                  'दराज़ में होना चाहिए नकद',
                )}
              </dt>
              <dd className="posDue">
                {rupees(open ? expected : (d.day.cashExpected ?? 0))}
              </dd>
              {!open && (
                <>
                  <FragmentRow
                    label={bi('Counted', 'गिना गया')}
                    value={rupees(d.day.counted ?? 0)}
                  />
                  <FragmentRow
                    label={bi('Sent to bank', 'बैंक भेजा')}
                    value={rupees(d.day.deposited ?? 0)}
                  />
                  <FragmentRow
                    label={bi('Short (−) / excess', 'कम (−) / ज़्यादा')}
                    value={rupees(d.day.variance ?? 0)}
                  />
                </>
              )}
            </dl>
          </>
        )}
        {msg && <p role="status">{msg}</p>}
      </section>

      {open && (
        <form
          className="nejCard"
          onSubmit={(e) => {
            e.preventDefault();
            const f = new FormData(e.currentTarget);
            const el = e.currentTarget;
            void run(
              {
                action: 'pettyCash',
                site,
                head: String(f.get('head')).trim(),
                amount: paise(String(f.get('amount'))),
                ...(String(f.get('narration')).trim()
                  ? { narration: String(f.get('narration')).trim() }
                  : {}),
              },
              bi('Petty cash recorded', 'छोटा खर्च दर्ज'),
            ).then(() => el.reset());
          }}
        >
          <h3>{bi('Petty cash from the drawer', 'दराज़ से छोटा खर्च')}</h3>
          <L label={bi('Head (e.g. Tea, Courier)', 'मद (जैसे चाय, कूरियर)')}>
            <input name="head" required maxLength={40} />
          </L>
          <L label={bi('Amount (₹)', 'राशि (₹)')}>
            <input
              name="amount"
              type="number"
              min={0.01}
              step="0.01"
              required
            />
          </L>
          <L label={bi('Note', 'नोट')}>
            <input name="narration" maxLength={120} />
          </L>
          <button className="primary">{bi('Record', 'दर्ज करें')}</button>
          {(d?.petty ?? []).map((p) => (
            <div className="erpRow" key={p.id}>
              <b>{p.head}</b>
              <span>{p.narration}</span>
              <span>{rupees(p.amount)}</span>
            </div>
          ))}
        </form>
      )}

      {open && canClose && (
        <form
          className="nejCard"
          onSubmit={(e) => {
            e.preventDefault();
            void run(
              {
                action: 'dayClose',
                site,
                counted,
                deposited: paise(deposit),
                floatRetained: paise(keep),
                ...(note.trim() ? { note: note.trim() } : {}),
              },
              bi('Day closed', 'दिन बंद हुआ'),
            );
          }}
        >
          <h3>{bi('Close the day', 'दिन बंद करें')}</h3>
          {unsent > 0 && (
            <p role="alert" className="erpWarn">
              {bi(
                `${unsent} bills made offline on this device have not reached the office yet. Close the day after they are sent, or their cash is left out of the count.`,
                `इस डिवाइस पर ऑफ़लाइन बने ${unsent} बिल अभी ऑफ़िस नहीं पहुँचे। उनके भेजे जाने के बाद दिन बंद करें, वरना उनका नकद गिनती में नहीं आएगा।`,
              )}
            </p>
          )}
          <L label={bi('Cash sent to bank (₹)', 'बैंक भेजा नकद (₹)')}>
            <input
              type="number"
              min={0}
              step="0.01"
              required
              value={deposit}
              onChange={(e) => setDeposit(e.target.value)}
            />
          </L>
          <L label={bi('Float kept for tomorrow (₹)', 'कल के लिए रखा फ़्लोट (₹)')}>
            <input
              type="number"
              min={0}
              step="0.01"
              required
              value={keep}
              onChange={(e) => setKeep(e.target.value)}
            />
          </L>
          <p>
            {bi('Counted', 'गिना गया')}: <b>{rupees(counted)}</b> ·{' '}
            {bi('Short (−) / excess', 'कम (−) / ज़्यादा')}:{' '}
            <b className={counted !== expected ? 'erpWarn' : undefined}>
              {rupees(counted - expected)}
            </b>
          </p>
          <L
            label={bi(
              'Note (needed when cash does not match)',
              'नोट (नकद मेल न खाए तो ज़रूरी)',
            )}
          >
            <input
              value={note}
              maxLength={200}
              required={counted !== expected}
              onChange={(e) => setNote(e.target.value)}
            />
          </L>
          <button className="primary">{bi('Close day', 'दिन बंद करें')}</button>
        </form>
      )}

      <form
        className="nejCard"
        onSubmit={(e) => {
          e.preventDefault();
          const f = new FormData(e.currentTarget);
          const el = e.currentTarget;
          void call({
            action: 'voucherSell',
            site,
            value: paise(String(f.get('value'))),
            mode: String(f.get('mode')),
          })
            .then((r) => {
              const v = r as { code: string; expiresOn: string };
              say(
                bi(
                  `Gift voucher ${v.code} valid till ${v.expiresOn}`,
                  `गिफ़्ट वाउचर ${v.code}, ${v.expiresOn} तक मान्य`,
                ),
              );
              el.reset();
              return load();
            })
            .catch((x) => say(errText(x)));
        }}
      >
        <h3>{bi('Sell a gift voucher', 'गिफ़्ट वाउचर बेचें')}</h3>
        <p className="erpEmpty">
          {bi(
            'No GST now: GST is charged on the goods when the voucher is used.',
            'अभी GST नहीं: वाउचर इस्तेमाल होने पर सामान पर GST लगता है।',
          )}
        </p>
        <L label={bi('Value (₹)', 'मूल्य (₹)')}>
          <input name="value" type="number" min={1} step="1" required />
        </L>
        <L label={bi('Paid by', 'भुगतान')}>
          <select name="mode" defaultValue="cash">
            <option value="cash">{bi('Cash', 'नकद')}</option>
            <option value="card">{bi('Card', 'कार्ड')}</option>
            <option value="upi">UPI</option>
          </select>
        </L>
        <button className="primary">{bi('Sell voucher', 'वाउचर बेचें')}</button>
      </form>

      {manages && <StaffAccess bi={bi} stores={stores} call={call} />}

      {d?.day && (
        <section className="nejList">
          {!bills.length && (
            <p className="erpEmpty">
              {bi('No bills yet.', 'अभी कोई बिल नहीं।')}
            </p>
          )}
          {bills.map((b) => (
            <div className="erpRow" key={b.id}>
              <b>{b.no}</b>
              <span>
                {b.lines.length} {bi('lines', 'लाइनें')}
              </span>
              <span>
                {b.tenders.map((t) => MODE[t.mode]?.[0] ?? t.mode).join(' + ')}
              </span>
              <span>{rupees(b.payable)}</span>
              <span>
                <button
                  type="button"
                  onClick={async () => {
                    try {
                      setCopy(
                        (await call({
                          action: 'billPrint',
                          bill: b.id,
                          duplicate: true,
                        })) as InvoiceView,
                      );
                    } catch (e) {
                      say(errText(e));
                    }
                  }}
                >
                  {bi('Print copy', 'कॉपी प्रिंट करें')}
                </button>
                <WhatsAppButton bi={bi} call={call} kind="bill" id={b.id} />
                <button
                  type="button"
                  aria-expanded={notesOn === b.no}
                  onClick={() => setNotesOn(notesOn === b.no ? '' : b.no)}
                >
                  {bi('Team notes', 'टीम नोट')}
                </button>
              </span>
            </div>
          ))}
          {notesOn && (
            <DocNotes
              key={notesOn}
              bi={bi}
              call={call}
              type="bill"
              docRef={notesOn}
            />
          )}
        </section>
      )}
      {copy && (
        <section className="posReceipt" aria-label={copy.no}>
          <InvoicePaper v={copy} width={width} />
          <PrinterPicker
            bi={bi}
            width={width}
            setWidth={setWidth}
            printer={printer}
            setPrinter={setPrinter}
          />
          {printNote && <p role="alert">{printNote}</p>}
          <button
            type="button"
            onClick={() => {
              setPrintNote('');
              printInvoice(copy, printer, colsFor(width)).catch((e: unknown) =>
                setPrintNote(printProblem(bi, e)),
              );
            }}
          >
            {bi('Print', 'प्रिंट')}
          </button>{' '}
          <button type="button" onClick={() => setCopy(null)}>
            {bi('Close', 'बंद करें')}
          </button>
        </section>
      )}
    </div>
  );
}

// ---- Promotions ----------------------------------------------------------------------

type Promo = {
  id: string;
  code: string;
  name: string;
  basis: 'mrp' | 'net';
  buyStyles: string[];
  getStyles: string[] | null;
  slabs: { min: number; max?: number; percentBp?: number; amount?: number }[];
  sites: string[];
  startsOn: string;
  endsOn: string;
  priority: number;
  status: 'test' | 'active' | 'stopped';
  version: number;
  buyCodes: string | null;
  uses: number;
};
type SlabDraft = {
  min: string;
  max: string;
  value: string;
  kind: 'percent' | 'amount';
};
const STATUS: Record<string, [string, string]> = {
  test: ['In test', 'टेस्ट में'],
  active: ['Live', 'चालू'],
  stopped: ['Stopped', 'बंद'],
};

export function PromotionsTab({
  bi,
  sites,
  styles,
  call,
}: {
  bi: Bi;
  sites: Site[];
  styles: StyleRef[];
  call: Call;
}) {
  const stores = sites.filter((s) => STORE_KINDS.has(s.kind));
  const [list, setList] = useState<Promo[]>([]);
  const [msg, say] = useState('');
  const [buy, setBuy] = useState<string[]>([]);
  const [chosen, setSites] = useState<string[]>([]);
  const [slabs, setSlabs] = useState<SlabDraft[]>([
    { min: '', max: '', value: '', kind: 'percent' },
  ]);
  const load = useCallback(async () => {
    try {
      setList(
        ((await call({ action: 'promotions' })) as { promotions: Promo[] })
          .promotions,
      );
    } catch (e) {
      say(errText(e));
    }
  }, [call]);
  useEffect(() => {
    void load();
  }, [load]);
  const save = (body: Record<string, unknown>, ok: string) =>
    call(body)
      .then(() => (say(ok), load(), true))
      .catch((e) => (say(errText(e)), false));
  const restate = (p: Promo, status: Promo['status']) =>
    save(
      {
        action: 'promotion',
        id: p.id,
        version: p.version,
        code: p.code,
        name: p.name,
        basis: p.basis,
        buyStyles: p.buyStyles,
        ...(p.getStyles ? { getStyles: p.getStyles } : {}),
        slabs: p.slabs,
        sites: p.sites,
        startsOn: p.startsOn,
        endsOn: p.endsOn,
        priority: p.priority,
        status,
      },
      bi('Promotion updated', 'ऑफ़र अपडेट हुआ'),
    );
  const toggle = (set: (f: (v: string[]) => string[]) => void, id: string) =>
    set((v) => (v.includes(id) ? v.filter((x) => x !== id) : [...v, id]));

  return (
    <div className="nejGrid">
      <section className="nejList">
        {!list.length && (
          <p className="erpEmpty">
            {bi('No promotions yet.', 'अभी कोई ऑफ़र नहीं।')}
          </p>
        )}
        {list.map((p) => (
          <div className="erpRow" key={p.id}>
            <b>
              {p.code} · {p.name}
            </b>
            <span>{bi(...(STATUS[p.status] as [string, string]))}</span>
            <span>
              {p.startsOn} → {p.endsOn}
            </span>
            <span>{p.buyCodes}</span>
            <span>
              {p.status === 'test' && (
                <button type="button" onClick={() => void restate(p, 'active')}>
                  {bi('Go live', 'चालू करें')}
                </button>
              )}
              {p.status !== 'stopped' && (
                <button
                  type="button"
                  onClick={() => void restate(p, 'stopped')}
                >
                  {bi('Stop', 'रोकें')}
                </button>
              )}
            </span>
          </div>
        ))}
      </section>
      <form
        className="nejCard"
        onSubmit={(e) => {
          e.preventDefault();
          const f = new FormData(e.currentTarget);
          const g = (n: string) => String(f.get(n) ?? '').trim();
          const el = e.currentTarget;
          void save(
            {
              action: 'promotion',
              code: g('code'),
              name: g('name'),
              basis: g('basis'),
              buyStyles: buy,
              slabs: slabs.map((s) => ({
                min: paise(s.min),
                ...(s.max ? { max: paise(s.max) } : {}),
                ...(s.kind === 'percent'
                  ? { percentBp: Math.round(Number(s.value) * 100) }
                  : { amount: paise(s.value) }),
              })),
              sites: chosen,
              startsOn: g('startsOn'),
              endsOn: g('endsOn'),
              priority: Number(g('priority') || 100),
              status: 'test',
            },
            bi('Promotion saved in test mode', 'ऑफ़र टेस्ट मोड में सहेजा गया'),
          ).then((ok) => {
            if (!ok) return;
            el.reset();
            setBuy([]);
            setSites([]);
            setSlabs([{ min: '', max: '', value: '', kind: 'percent' }]);
          });
        }}
      >
        <h3>{bi('New promotion', 'नया ऑफ़र')}</h3>
        <p>
          {bi(
            'Starts in test mode: try it at the counter with HQ test mode, then make it live. A line gets at most one promotion; lower priority numbers apply first.',
            'टेस्ट मोड में शुरू होता है: काउंटर पर HQ टेस्ट मोड से आज़माएँ, फिर चालू करें। हर लाइन पर एक ही ऑफ़र; कम प्राथमिकता नंबर पहले लगता है।',
          )}
        </p>
        <L label={bi('Code', 'कोड')}>
          <input name="code" required maxLength={16} />
        </L>
        <L label={bi('Name on the bill', 'बिल पर नाम')}>
          <input name="name" required minLength={2} maxLength={80} />
        </L>
        <L label={bi('Slab is measured on', 'स्लैब किस पर')}>
          <select name="basis" defaultValue="net">
            <option value="net">{bi('Selling price', 'बिक्री मूल्य')}</option>
            <option value="mrp">MRP</option>
          </select>
        </L>
        <fieldset className="posChecks">
          <legend>{bi('Styles in the offer', 'ऑफ़र वाली स्टाइल')}</legend>
          {styles.map((s) => (
            <label key={s.id}>
              <input
                type="checkbox"
                checked={buy.includes(s.id)}
                onChange={() => toggle(setBuy, s.id)}
              />{' '}
              {s.code}
            </label>
          ))}
        </fieldset>
        <fieldset className="posSlabs">
          <legend>
            {bi(
              'Slabs (bill value of these styles)',
              'स्लैब (इन स्टाइल का बिल मूल्य)',
            )}
          </legend>
          {slabs.map((s, i) => (
            <div className="erpVoucherLine" key={i}>
              <input
                aria-label={bi('From ₹', 'से ₹')}
                placeholder={bi('From ₹', 'से ₹')}
                type="number"
                min={0}
                required
                value={s.min}
                onChange={(e) =>
                  setSlabs((v) =>
                    v.map((x, j) =>
                      j === i ? { ...x, min: e.target.value } : x,
                    ),
                  )
                }
              />
              <input
                aria-label={bi(
                  'Up to ₹ (blank = no limit)',
                  'तक ₹ (खाली = कोई सीमा नहीं)',
                )}
                placeholder={bi('Up to ₹', 'तक ₹')}
                type="number"
                min={0}
                value={s.max}
                onChange={(e) =>
                  setSlabs((v) =>
                    v.map((x, j) =>
                      j === i ? { ...x, max: e.target.value } : x,
                    ),
                  )
                }
              />
              <select
                aria-label={bi('Benefit', 'लाभ')}
                value={s.kind}
                onChange={(e) =>
                  setSlabs((v) =>
                    v.map((x, j) =>
                      j === i
                        ? { ...x, kind: e.target.value as SlabDraft['kind'] }
                        : x,
                    ),
                  )
                }
              >
                <option value="percent">% {bi('off', 'छूट')}</option>
                <option value="amount">₹ {bi('off', 'छूट')}</option>
              </select>
              <input
                aria-label={bi('Benefit value', 'लाभ मूल्य')}
                placeholder={bi('Value', 'मूल्य')}
                type="number"
                min={0.01}
                step="0.01"
                required
                value={s.value}
                onChange={(e) =>
                  setSlabs((v) =>
                    v.map((x, j) =>
                      j === i ? { ...x, value: e.target.value } : x,
                    ),
                  )
                }
              />
            </div>
          ))}
          <button
            type="button"
            disabled={slabs.length >= 10}
            onClick={() =>
              setSlabs((v) => [
                ...v,
                { min: '', max: '', value: '', kind: 'percent' },
              ])
            }
          >
            {bi('Add slab', 'स्लैब जोड़ें')}
          </button>
        </fieldset>
        <fieldset className="posChecks">
          <legend>{bi('Stores', 'स्टोर')}</legend>
          {stores.map((s) => (
            <label key={s.id}>
              <input
                type="checkbox"
                checked={chosen.includes(s.id)}
                onChange={() => toggle(setSites, s.id)}
              />{' '}
              {s.code}
            </label>
          ))}
        </fieldset>
        <L label={bi('From', 'से')}>
          <input name="startsOn" type="date" defaultValue={today()} required />
        </L>
        <L label={bi('To', 'तक')}>
          <input name="endsOn" type="date" required />
        </L>
        <L label={bi('Priority (1 applies first)', 'प्राथमिकता (1 पहले)')}>
          <input
            name="priority"
            type="number"
            min={1}
            max={999}
            defaultValue={100}
          />
        </L>
        <button className="primary" disabled={!buy.length || !chosen.length}>
          {bi('Save in test mode', 'टेस्ट मोड में सहेजें')}
        </button>
        {msg && <p role="status">{msg}</p>}
      </form>
    </div>
  );
}

type Person = {
  id: string;
  name: string | null;
  email: string;
  role: string;
  sites: string[];
};

function StaffAccess({
  bi,
  stores,
  call,
}: {
  bi: Bi;
  stores: Site[];
  call: Call;
}) {
  const [people, setPeople] = useState<Person[]>([]);
  const [msg, say] = useState('');
  const load = useCallback(async () => {
    try {
      setPeople(
        ((await call({ action: 'staff' })) as { staff: Person[] }).staff,
      );
    } catch (e) {
      say(errText(e));
    }
  }, [call]);
  useEffect(() => {
    void load();
  }, [load]);
  const counter = people.filter(
    (p) => p.role !== 'owner' && p.role !== 'admin',
  );
  return (
    <section className="nejCard">
      <h3>{bi('Who can bill where', 'कौन कहाँ बिल कर सकता है')}</h3>
      <p className="erpEmpty">
        {bi(
          'Staff with no store ticked can bill at every store.',
          'जिनके लिए कोई स्टोर नहीं चुना, वे हर स्टोर पर बिल कर सकते हैं।',
        )}
      </p>
      {!counter.length && (
        <p className="erpEmpty">
          {bi(
            'No cashiers or managers in this shop yet.',
            'इस दुकान में अभी कोई कैशियर या मैनेजर नहीं।',
          )}
        </p>
      )}
      {counter.map((p) => (
        <fieldset className="posChecks" key={p.id}>
          <legend>
            {p.name ?? p.email} · {p.role}
          </legend>
          {stores.map((s) => (
            <label key={s.id}>
              <input
                type="checkbox"
                checked={p.sites.includes(s.id)}
                onChange={() => {
                  const sites = p.sites.includes(s.id)
                    ? p.sites.filter((x) => x !== s.id)
                    : [...p.sites, s.id];
                  void call({ action: 'siteAccess', user: p.id, sites })
                    .then(load)
                    .catch((e) => say(errText(e)));
                }}
              />{' '}
              {s.code}
            </label>
          ))}
        </fieldset>
      ))}
      {msg && <p role="status">{msg}</p>}
    </section>
  );
}
