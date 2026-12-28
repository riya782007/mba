'use client';

import { useCallback, useEffect, useState } from 'react';

// Website sales: pick the store or warehouse whose stock and books take the
// website's orders. Each order the shop accepts becomes an ERP sale there;
// one that can't post is listed with its reason and a Try again button.

type Bi = (en: string, hi: string) => string;
type Call = (body: Record<string, unknown>) => Promise<unknown>;
type Site = { id: string; code: string; name: string; kind: string };
type Channel = {
  channel: 'website' | 'billing';
  site: string;
  siteCode: string;
  siteName: string;
  active: boolean;
  version: number;
};
type Sale = {
  id: string;
  channel: 'website' | 'billing';
  kind: 'sale' | 'return' | 'void';
  reference: string | null;
  status: 'posted' | 'failed' | 'skipped';
  problem: string | null;
  attempts: number;
  billNo: string | null;
  payable: string | null;
};
type View = {
  channels: Channel[];
  sales: Sale[];
  counts: { posted: number; failed: number; skipped: number };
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
    SALE_NOT_IN_ERP: bi(
      'The bill this goes with is not recorded yet. Try that bill first; this one follows by itself.',
      'इसका मूल बिल अभी दर्ज नहीं है। पहले वह बिल दर्ज करें; यह अपने आप हो जाएगा।',
    ),
    NO_ORIGINAL_BILL: bi(
      'A return made without its original bill. Record it in the ERP by hand under Retail.',
      'मूल बिल के बिना की गई वापसी। इसे ERP में रिटेल के अंदर हाथ से दर्ज करें।',
    ),
    RETURN_LINE_NOT_FOUND: bi(
      'The returned item could not be matched to its bill. Record it in the ERP by hand.',
      'वापस आया आइटम उसके बिल से नहीं मिला। ERP में हाथ से दर्ज करें।',
    ),
    RETURN_EXCEEDS_SALE: bi(
      'More pieces came back than the ERP shows as sold on this bill.',
      'ERP में इस बिल पर बिके से ज़्यादा पीस वापस आए।',
    ),
    AMOUNTS_DIFFER: bi(
      'The amount differs from the item values by more than 50 paise. Record it in the ERP by hand.',
      'राशि आइटम मूल्यों से 50 पैसे से ज़्यादा अलग है। ERP में हाथ से दर्ज करें।',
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

function ChannelForm({
  bi,
  ch,
  name,
  choices,
  busy,
  save,
}: {
  bi: Bi;
  ch: Channel | undefined;
  name: 'website' | 'billing';
  choices: Site[];
  busy: boolean;
  save: (body: Record<string, unknown>) => void;
}) {
  const web = name === 'website';
  return (
    <form
      aria-label={
        web
          ? bi('Website sales setting', 'वेबसाइट बिक्री सेटिंग')
          : bi('Billing counter sales setting', 'बिलिंग काउंटर बिक्री सेटिंग')
      }
      onSubmit={(e) => {
        e.preventDefault();
        const f = new FormData(e.currentTarget);
        save({
          action: 'channel',
          channel: name,
          site: String(f.get('site') ?? ''),
          active: f.get('active') === 'on',
          version: ch?.version ?? 0,
        });
      }}
    >
      <h4>
        {web
          ? bi('Website orders', 'वेबसाइट ऑर्डर')
          : bi('Billing counter', 'बिलिंग काउंटर')}
      </h4>
      <p>
        {web
          ? bi(
              'Each website order you accept is recorded as a sale. Pick where website parcels leave from.',
              'हर स्वीकार किया वेबसाइट ऑर्डर बिक्री के रूप में दर्ज होता है। चुनें कि वेबसाइट के पार्सल कहाँ से जाते हैं।',
            )
          : bi(
              'Each bill from the billing counter is recorded as a sale, its credit notes as returns, and a cancelled bill is reversed. Pick the store the counter belongs to.',
              'बिलिंग काउंटर का हर बिल बिक्री, उसके क्रेडिट नोट वापसी, और रद्द बिल उलटा दर्ज होता है। वह स्टोर चुनें जिसका यह काउंटर है।',
            )}
      </p>
      <label>
        {bi('Store or warehouse', 'स्टोर या गोदाम')}
        <select
          name="site"
          required
          defaultValue={ch?.site ?? ''}
          key={ch?.site ?? 'none'}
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
          defaultChecked={ch?.active ?? true}
          key={String(ch?.active ?? true)}
        />{' '}
        {web
          ? bi('Record website sales', 'वेबसाइट बिक्री दर्ज करें')
          : bi('Record billing counter sales', 'बिलिंग काउंटर बिक्री दर्ज करें')}
      </label>
      <button className="primary" disabled={busy || !choices.length}>
        {bi('Save', 'सेव करें')}
      </button>
    </form>
  );
}

function what(bi: Bi, s: Sale) {
  const ref =
    s.reference ??
    (s.channel === 'website'
      ? bi('Website order', 'वेबसाइट ऑर्डर')
      : bi('Counter bill', 'काउंटर बिल'));
  if (s.kind === 'return') return bi(`Credit note ${ref}`, `क्रेडिट नोट ${ref}`);
  if (s.kind === 'void') return bi(`Cancelled ${ref}`, `रद्द ${ref}`);
  return ref;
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
  const choices = sites.filter((s) => STOCK_SITES.has(s.kind));
  const failed = v?.sales.filter((s) => s.status === 'failed') ?? [];
  const skipped = v?.sales.filter((s) => s.status === 'skipped') ?? [];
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
      aria-label={bi('Sales from other counters', 'दूसरे काउंटरों की बिक्री')}
    >
      <h3 id="erp-channel-title">
        {bi('Sales from other counters', 'दूसरे काउंटरों की बिक्री')}
      </h3>
      <p>
        {bi(
          'Sales made on your website and at the billing counter are also recorded here, so stock, GST, the books and the dashboard include them.',
          'आपकी वेबसाइट और बिलिंग काउंटर की बिक्री यहाँ भी दर्ज होती है, ताकि स्टॉक, GST, खाते और डैशबोर्ड में शामिल हो।',
        )}
      </p>
      {(['website', 'billing'] as const).map((name) => (
        <ChannelForm
          key={name}
          bi={bi}
          name={name}
          ch={v?.channels.find((c) => c.channel === name)}
          choices={choices}
          busy={busy}
          save={(body) => void run(body, bi('Saved.', 'सेव हुआ।'))}
        />
      ))}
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
                <strong>{what(bi, s)}</strong> {saleProblem(bi, s.problem)}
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
      {skipped.length > 0 && (
        <ul aria-label={bi('Record these by hand', 'इन्हें हाथ से दर्ज करें')}>
          {skipped.map((s) => (
            <li key={s.id}>
              <strong>{what(bi, s)}</strong> {saleProblem(bi, s.problem)}
            </li>
          ))}
        </ul>
      )}
      {v && v.sales.some((s) => s.status === 'posted') && (
        <details>
          <summary>{bi('Recently recorded', 'हाल में दर्ज')}</summary>
          <ul>
            {v.sales
              .filter((s) => s.status === 'posted')
              .slice(0, 20)
              .map((s) => (
                <li key={s.id}>
                  {s.billNo} · {what(bi, s)} · {rupees(s.payable)}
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
