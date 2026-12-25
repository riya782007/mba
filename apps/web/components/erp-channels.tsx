'use client';

import { useCallback, useEffect, useState } from 'react';

// Website sales: pick the store or warehouse whose stock and books take the
// website's orders. Each order the shop accepts becomes an ERP sale there;
// one that can't post is listed with its reason and a Try again button.

type Bi = (en: string, hi: string) => string;
type Call = (body: Record<string, unknown>) => Promise<unknown>;
type Site = { id: string; code: string; name: string; kind: string };
type Channel = {
  channel: 'website';
  site: string;
  siteCode: string;
  siteName: string;
  active: boolean;
  version: number;
};
type Sale = {
  id: string;
  reference: string | null;
  status: 'posted' | 'failed';
  problem: string | null;
  attempts: number;
  billNo: string | null;
  payable: string | null;
};
type View = {
  channels: Channel[];
  sales: Sale[];
  counts: { posted: number; failed: number };
};

const STOCK_SITES = new Set([
  'store_coco',
  'store_fofo',
  'shop_in_shop',
  'warehouse',
  'distribution_center',
]);
const codeOf = (e: unknown) =>
  e && typeof e === 'object' && 'code' in e ? String(e.code) : '';
const rupees = (p: string | null) =>
  p === null
    ? ''
    : '₹' +
      (Number(p) / 100).toLocaleString('en-IN', { maximumFractionDigits: 2 });

export function saleProblem(bi: Bi, code: string | null) {
  const t: Record<string, string> = {
    ITEM_NOT_IN_ERP: bi(
      'An item on this order is not in the ERP yet. Bring the catalogue in under Items, then try again.',
      'इस ऑर्डर का एक आइटम अभी ERP में नहीं है। आइटम में कैटलॉग लाएँ, फिर कोशिश करें।',
    ),
    NO_NUMBER_SERIES: bi(
      'Set up a POS bill number series for this year under Number series.',
      'नंबर सीरीज़ में इस साल की POS बिल सीरीज़ बनाएँ।',
    ),
    NUMBER_SERIES_EXHAUSTED: bi(
      'The POS bill number series is full. Start a new one under Number series.',
      'POS बिल नंबर सीरीज़ भर गई। नंबर सीरीज़ में नई बनाएँ।',
    ),
    PERIOD_LOCKED: bi(
      'This month is locked for stock. Unlock it under Period locks, then try again.',
      'यह महीना स्टॉक के लिए बंद है। पीरियड लॉक में खोलें, फिर कोशिश करें।',
    ),
    SITE_INACTIVE: bi(
      'The chosen store is switched off. Pick another one above.',
      'चुना गया स्टोर बंद है। ऊपर दूसरा चुनें।',
    ),
    NOT_A_STOCK_SITE: bi(
      'Pick a store or warehouse that holds stock.',
      'ऐसा स्टोर या गोदाम चुनें जिसमें स्टॉक रहता है।',
    ),
    CHANNEL_OFF: bi(
      'Website sales are switched off. Switch them on above.',
      'वेबसाइट बिक्री बंद है। ऊपर चालू करें।',
    ),
    ERP_NOT_ACTIVE: bi(
      'The ERP plan is not active for this shop.',
      'इस दुकान के लिए ERP प्लान चालू नहीं है।',
    ),
    VERSION_CONFLICT: bi(
      'Someone changed this just now. It has been reloaded.',
      'अभी किसी ने इसे बदला। फिर से लोड किया गया।',
    ),
  };
  return (
    (code && t[code]) ??
    bi(
      "This sale couldn't be posted. Try again, and if it fails again, tell us.",
      'यह बिक्री दर्ज नहीं हो सकी। फिर कोशिश करें; फिर भी न हो तो हमें बताएँ।',
    )
  );
}

export function ChannelSalesCard({
  bi,
  call,
  sites,
}: {
  bi: Bi;
  call: Call;
  sites: Site[];
}) {
  const [v, setV] = useState<View | null>(null);
  const [msg, say] = useState('');
  const [busy, setBusy] = useState(false);
  const load = useCallback(async () => {
    try {
      setV((await call({ action: 'channelSales' })) as View);
    } catch {
      /* shown by the shell */
    }
  }, [call]);
  useEffect(() => {
    void load();
  }, [load]);
  const web = v?.channels.find((c) => c.channel === 'website');
  const choices = sites.filter((s) => STOCK_SITES.has(s.kind));
  const failed = v?.sales.filter((s) => s.status === 'failed') ?? [];
  const run = async (body: Record<string, unknown>, done: string) => {
    setBusy(true);
    try {
      const r = (await call(body)) as { status?: string; problem?: string };
      say(r.status === 'failed' ? saleProblem(bi, r.problem ?? null) : done);
    } catch (e) {
      say(saleProblem(bi, codeOf(e)));
    } finally {
      setBusy(false);
      await load();
    }
  };
  return (
    <section
      className="nejCard"
      aria-label={bi('Website sales', 'वेबसाइट बिक्री')}
    >
      <h3>{bi('Website sales', 'वेबसाइट बिक्री')}</h3>
      <p>
        {bi(
          'Every website order you accept is also recorded here as a sale, so stock, GST, the books and the dashboard include it. Pick the store or warehouse that sends website parcels.',
          'वेबसाइट का हर स्वीकार किया ऑर्डर यहाँ भी बिक्री के रूप में दर्ज होता है, ताकि स्टॉक, GST, खाते और डैशबोर्ड में शामिल हो। वह स्टोर या गोदाम चुनें जहाँ से वेबसाइट के पार्सल जाते हैं।',
        )}
      </p>
      <form
        aria-label={bi('Website sales setting', 'वेबसाइट बिक्री सेटिंग')}
        onSubmit={(e) => {
          e.preventDefault();
          const f = new FormData(e.currentTarget);
          void run(
            {
              action: 'channel',
              channel: 'website',
              site: String(f.get('site') ?? ''),
              active: f.get('active') === 'on',
              version: web?.version ?? 0,
            },
            bi('Saved.', 'सेव हुआ।'),
          );
        }}
      >
        <label>
          {bi('Store or warehouse', 'स्टोर या गोदाम')}
          <select
            name="site"
            required
            defaultValue={web?.site ?? ''}
            key={web?.site ?? 'none'}
          >
            <option value="" disabled>
              {bi('Choose…', 'चुनें…')}
            </option>
            {choices.map((s) => (
              <option key={s.id} value={s.id}>
                {s.code} · {s.name}
              </option>
            ))}
          </select>
        </label>
        <label className="posToggle">
          <input
            name="active"
            type="checkbox"
            defaultChecked={web?.active ?? true}
            key={String(web?.active ?? true)}
          />{' '}
          {bi('Record website sales', 'वेबसाइट बिक्री दर्ज करें')}
        </label>
        <button className="primary" disabled={busy || !choices.length}>
          {bi('Save', 'सेव करें')}
        </button>
      </form>
      {v && (
        <p>
          {bi(
            `${v.counts.posted} recorded, ${v.counts.failed} waiting.`,
            `${v.counts.posted} दर्ज, ${v.counts.failed} बाकी।`,
          )}
        </p>
      )}
      {failed.length > 0 && (
        <ul aria-label={bi('Sales not recorded', 'दर्ज न हुई बिक्री')}>
          {failed.map((s) => (
            <li key={s.id} className="erpRow">
              <span className="erpConnInfo">
                <strong>
                  {s.reference ?? bi('Website order', 'वेबसाइट ऑर्डर')}
                </strong>{' '}
                {saleProblem(bi, s.problem)}
              </span>
              <button
                type="button"
                disabled={busy}
                onClick={() =>
                  void run(
                    { action: 'channelRetry', id: s.id },
                    bi('Recorded.', 'दर्ज हुआ।'),
                  )
                }
              >
                {bi('Try again', 'फिर कोशिश करें')}
              </button>
            </li>
          ))}
        </ul>
      )}
      {v && v.sales.some((s) => s.status === 'posted') && (
        <details>
          <summary>{bi('Recent website sales', 'हाल की वेबसाइट बिक्री')}</summary>
          <ul>
            {v.sales
              .filter((s) => s.status === 'posted')
              .slice(0, 20)
              .map((s) => (
                <li key={s.id}>
                  {s.billNo} · {s.reference} · {rupees(s.payable)}
                </li>
              ))}
          </ul>
        </details>
      )}
      {msg && (
        <p role="status" aria-live="polite">
          {msg}
        </p>
      )}
    </section>
  );
}
