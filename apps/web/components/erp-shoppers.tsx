'use client';

import { useRef, useState } from 'react';

import { csv, Table } from './erp-gst';
import { downloadShopperData } from './erp-privacy';

// Store customer profiles: every mobile number on a store bill, with bills,
// spend, last visit and points, in groups a store can act on (new, regular,
// occasional, lapsed, top spenders). Open one shopper for their recent bills.

type Bi = (en: string, hi: string) => string;
type Call = (body: Record<string, unknown>) => Promise<unknown>;
type Site = { id: string; code: string; name?: string; kind?: string };
type Group = 'new' | 'regular' | 'occasional' | 'lapsed';
type Shopper = {
  phone: string;
  name: string | null;
  bills: number;
  returns: number;
  spend: number;
  average: number;
  first: string;
  last: string;
  daysSince: number;
  points: number;
  store: string;
  group: Group;
  top: boolean;
  consent: boolean | null;
};
type Result = {
  asOf: string;
  matched: number;
  truncated: boolean;
  shoppers: Shopper[];
  summary: Record<Group | 'shoppers' | 'top' | 'spend', number>;
};
type Detail = {
  phone: string;
  consent: {
    granted: boolean;
    source: string;
    at: string;
    site: string | null;
  }[];
  points: { unit: string; points: number; value: number }[];
  bills: { no: string; date: string; siteName: string; payable: number }[];
};

const rupees = (p: number) =>
  '₹' + (p / 100).toLocaleString('en-IN', { minimumFractionDigits: 2 });
const SELLS = new Set(['store_coco', 'store_fofo', 'shop_in_shop']);

export function ShoppersCard({
  bi,
  sites,
  call,
}: {
  bi: Bi;
  sites: Site[];
  call: Call;
}) {
  const stores = sites.filter((s) => s.kind && SELLS.has(s.kind));
  const [sort, sortBy] = useState('spend'),
    [page, move] = useState(0);
  const detail = useRef<HTMLDivElement>(null),
    request = useRef(0);
  const [site, setSite] = useState(''),
    [group, setGroup] = useState(''),
    [q, setQ] = useState(''),
    [out, setOut] = useState<Result>(),
    [open, setOpen] = useState<Detail>(),
    [agreed, setAgreed] = useState(false),
    [erase, setErase] = useState({ confirm: '', reason: '' }),
    [msg, say] = useState(''),
    [busy, wait] = useState(false);
  const sorted = [...(out?.shoppers ?? [])].sort((a, b) =>
    sort === 'recent'
      ? a.daysSince - b.daysSince
      : sort === 'lapsed'
        ? b.daysSince - a.daysSince
        : sort === 'bills'
          ? b.bills - a.bills
          : b.spend - a.spend,
  );
  const GROUP: Record<string, string> = {
    new: bi('New', 'नए'),
    regular: bi('Regular', 'नियमित'),
    occasional: bi('Occasional', 'कभी-कभी'),
    lapsed: bi('Lapsed', 'छूटे हुए'),
    top: bi('Top spenders', 'सबसे ज़्यादा खर्च'),
  };
  // Never export the previous store or an unfiltered list under a new
  // consent checkbox. Invalidate detail lookups as well as the visible rows.
  const clearResults = () => {
    request.current++;
    move(0);
    say('');
    setOpen(undefined);
    setOut(undefined);
  };
  const run = async () => {
    clearResults();
    wait(true);
    try {
      setOut(
        (await call({
          action: 'shoppers',
          q: q.trim(),
          ...(site ? { site } : {}),
          ...(group ? { group } : {}),
          ...(agreed ? { consented: true } : {}),
        })) as Result,
      );
    } catch {
      setOut(undefined);
      say(bi('Could not load customers', 'ग्राहक नहीं खुले'));
    } finally {
      wait(false);
    }
  };
  const show = async (phone: string) => {
    const token = ++request.current;
    setOpen(undefined);
    try {
      setErase({ confirm: '', reason: '' });
      const result = (await call({ action: 'shopper', phone })) as Detail;
      if (request.current !== token) return;
      setOpen(result);
      requestAnimationFrame(() => {
        detail.current?.focus();
        detail.current?.scrollIntoView({ block: 'start' });
      });
    } catch {
      if (request.current !== token) return;
      say(bi('Could not open this customer', 'यह ग्राहक नहीं खुला'));
    }
  };
  const record = async (phone: string, granted: boolean) => {
    wait(true);
    try {
      await call({ action: 'shopperConsent', phone, granted });
      if (agreed && !granted) {
        await run();
        say(
          (previous) =>
            previous ||
            bi(
              'Removed from customers who agreed to offers.',
              'ऑफ़र के लिए सहमत ग्राहकों से हटाया।',
            ),
        );
        return;
      }
      say(
        granted
          ? bi('Recorded: agrees to offers', 'दर्ज: ऑफ़र के लिए सहमत')
          : bi('Recorded: no offers', 'दर्ज: ऑफ़र नहीं'),
      );
      setOut((prev) =>
        prev
          ? {
              ...prev,
              shoppers: prev.shoppers.map((x) =>
                x.phone === phone ? { ...x, consent: granted } : x,
              ),
            }
          : prev,
      );
      await show(phone);
    } catch {
      clearResults();
      say(
        bi(
          'Check the customer again before exporting.',
          'डाउनलोड से पहले ग्राहक की पसंद फिर जाँचें।',
        ),
      );
    } finally {
      wait(false);
    }
  };
  const eraseNow = async (phone: string) => {
    wait(true);
    try {
      const r = (await call({
        action: 'shopperErase',
        phone,
        confirm: erase.confirm.trim(),
        reason: erase.reason.trim(),
      })) as { bills: number; points: number };
      setOpen(undefined);
      // Refresh first: loading the list clears the status line.
      if (out) await run();
      say(
        bi(
          `Erased: number removed from ${r.bills} bills, ${r.points} points closed`,
          `मिटाया गया: ${r.bills} बिलों से नंबर हटाया, ${r.points} पॉइंट बंद`,
        ),
      );
    } catch {
      say(
        bi(
          'Could not erase. Check the number typed again and the reason.',
          'नहीं मिटा। दोबारा लिखा नंबर और कारण जाँचें।',
        ),
      );
    } finally {
      wait(false);
    }
  };

  return (
    <section className="nejCard erpImport" aria-busy={busy}>
      <h3>{bi('Store customers', 'स्टोर ग्राहक')}</h3>
      <form
        className="erpFilters"
        onSubmit={(event) => {
          event.preventDefault();
          if (!busy) void run();
        }}
      >
        <label>
          <span>{bi('Mobile or name', 'मोबाइल या नाम')}</span>
          <input
            type="search"
            value={q}
            maxLength={40}
            disabled={busy}
            onChange={(e) => {
              clearResults();
              setQ(e.target.value);
            }}
          />
        </label>
        <label>
          <span>{bi('Store', 'स्टोर')}</span>
          <select
            value={site}
            disabled={busy}
            onChange={(e) => {
              clearResults();
              setSite(e.target.value);
            }}
          >
            <option value="">{bi('All stores', 'सभी स्टोर')}</option>
            {stores.map((x) => (
              <option key={x.id} value={x.id}>
                {x.code} · {x.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          <span>{bi('Group', 'समूह')}</span>
          <select
            value={group}
            disabled={busy}
            onChange={(e) => {
              clearResults();
              setGroup(e.target.value);
            }}
          >
            <option value="">{bi('Everyone', 'सभी')}</option>
            {Object.entries(GROUP).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
        </label>
        <label className="posConsent">
          <input
            type="checkbox"
            checked={agreed}
            disabled={busy}
            onChange={(e) => {
              clearResults();
              setAgreed(e.target.checked);
            }}
          />
          <span>
            {bi('Only those who agreed to offers', 'सिर्फ़ ऑफ़र के लिए सहमत')}
          </span>
        </label>
        <div className="erpImportActions">
          <button type="submit" className="primary" disabled={busy}>
            {bi('Show customers', 'ग्राहक दिखाएँ')}
          </button>
        </div>
      </form>
      <p role="status" aria-live="polite">
        {msg}
      </p>
      {out && (
        <>
          <dl className="erpImportSummary">
            <div>
              <dt>{bi('In this list', 'इस सूची में')}</dt>
              <dd>{sorted.length}</dd>
            </div>
            <div>
              <dt>{GROUP.regular}</dt>
              <dd>{sorted.filter((r) => r.group === 'regular').length}</dd>
            </div>
            <div>
              <dt>{GROUP.lapsed}</dt>
              <dd>{sorted.filter((r) => r.group === 'lapsed').length}</dd>
            </div>
          </dl>
          <div className="erpFilters">
            <label>
              {bi('Sort customers', 'ग्राहक क्रम')}
              <select
                value={sort}
                onChange={(e) => {
                  sortBy(e.target.value);
                  move(0);
                }}
              >
                <option value="spend">{GROUP.top}</option>
                <option value="recent">
                  {bi('Recent visits', 'हाल में आए')}
                </option>
                <option value="lapsed">
                  {bi('Longest away', 'सबसे लंबे समय से नहीं आए')}
                </option>
                <option value="bills">
                  {bi('Most bills', 'सबसे अधिक बिल')}
                </option>
              </select>
            </label>
            {out.shoppers.length > 0 && (
              <button
                type="button"
                disabled={busy}
                onClick={() =>
                  csv(
                    'store-customers.csv',
                    [
                      'Mobile',
                      'Name',
                      'Bills',
                      'Returns',
                      'Spend',
                      'Average bill',
                      'First visit',
                      'Last visit',
                      'Days since',
                      'Group',
                      'Top spender',
                      'Points',
                      'Last store',
                      'Agreed to offers',
                    ],
                    sorted.map((r) => [
                      r.phone,
                      r.name ?? '',
                      r.bills,
                      r.returns,
                      r.spend / 100,
                      r.average / 100,
                      r.first,
                      r.last,
                      r.daysSince,
                      r.group,
                      r.top ? 'yes' : '',
                      r.points,
                      r.store,
                      r.consent === true
                        ? 'yes'
                        : r.consent === false
                          ? 'no'
                          : '',
                    ]),
                  )
                }
              >
                {bi('Download CSV', 'CSV डाउनलोड करें')}
              </button>
            )}
            {sorted.length > 25 && (
              <>
                <button
                  type="button"
                  disabled={!page}
                  onClick={() => move(page - 1)}
                >
                  ←
                </button>
                {page + 1} / {Math.ceil(sorted.length / 25)}
                <button
                  type="button"
                  disabled={(page + 1) * 25 >= sorted.length}
                  onClick={() => move(page + 1)}
                >
                  →
                </button>
              </>
            )}
          </div>
          <Table
            label={bi('Store customers', 'स्टोर ग्राहक')}
            head={[
              bi('Mobile', 'मोबाइल'),
              bi('Name', 'नाम'),
              bi('Bills', 'बिल'),
              bi('Spend', 'खर्च'),
              bi('Last visit', 'आखिरी बार'),
              bi('Group', 'समूह'),
              bi('Points', 'पॉइंट'),
              bi('Offers', 'ऑफ़र'),
            ]}
            rows={sorted.slice(page * 25, page * 25 + 25).map((r) => [
              <button
                key={r.phone}
                disabled={busy}
                type="button"
                onClick={() => void show(r.phone)}
              >
                {r.phone}
              </button>,
              r.name ?? '—',
              r.bills,
              rupees(r.spend),
              r.last,
              GROUP[r.group] + (r.top ? ' · ★' : ''),
              r.points,
              r.consent === null
                ? '—'
                : r.consent
                  ? bi('Agreed', 'सहमत')
                  : bi('Said no', 'मना किया'),
            ])}
            empty={bi(
              'No customers match. Bills need a mobile number to show here.',
              'कोई ग्राहक नहीं मिला। यहाँ दिखने के लिए बिल पर मोबाइल नंबर चाहिए।',
            )}
          />
          {out.truncated && (
            <p className="erpWarn">
              {bi(
                `Showing the first 2,000 of ${out.matched}. Narrow by store or group.`,
                `${out.matched} में से पहले 2,000 दिख रहे हैं। स्टोर या समूह चुनें।`,
              )}
            </p>
          )}
        </>
      )}
      {open && (
        <div
          ref={detail}
          tabIndex={-1}
          role="region"
          aria-label={bi('Customer history', 'ग्राहक इतिहास')}
        >
          <h4>{open.phone}</h4>
          {out?.shoppers
            .filter((r) => r.phone === open.phone)
            .map((r) => (
              <p key={r.phone}>
                {r.name} · {bi('First visit', 'पहली बार')} {r.first} ·{' '}
                {bi('Average bill', 'औसत बिल')} {rupees(r.average)} ·{' '}
                {bi('Returns', 'वापसी')} {r.returns}
              </p>
            ))}
          {open.consent[0]?.granted &&
            out?.shoppers
              .filter((x) => x.phone === open.phone && x.consent === true)
              .map((x) => (
                <details key={x.phone} className="tradeHelp">
                  <summary>
                    {bi('Draft a follow-up', 'फ़ॉलो-अप का ड्राफ़्ट')}
                  </summary>
                  <p>
                    {bi('Hello', 'नमस्ते')} {x.name ?? ''},{' '}
                    {x.group === 'lapsed'
                      ? bi(
                          'It has been a while. Would you like us to share what is new at the store?',
                          'काफ़ी समय हो गया। क्या हम आपको दुकान का नया कलेक्शन दिखाएँ?',
                        )
                      : x.group === 'new'
                        ? bi(
                            'Thank you for your first visit. How was your purchase?',
                            'पहली बार आने के लिए धन्यवाद। खरीदारी कैसी रही?',
                          )
                        : bi(
                            'Thank you for visiting us again. Would you like help finding something for your next visit?',
                            'फिर आने के लिए धन्यवाद। अगली बार के लिए कुछ ढूँढ़ने में मदद करें?',
                          )}{' '}
                    {bi('Reply STOP to opt out.', 'संदेश बंद करने के लिए STOP लिखें।')}
                  </p>
                  <small>
                    {bi(
                      'Draft only. Recheck consent before sending.',
                      'केवल ड्राफ़्ट। भेजने से पहले सहमति फिर जाँचें।',
                    )}
                  </small>
                </details>
              ))}

          <p>
            {open.consent[0]
              ? (open.consent[0].granted
                  ? bi('Agreed to offers', 'ऑफ़र के लिए सहमत')
                  : bi('Said no to offers', 'ऑफ़र से मना किया')) +
                ' · ' +
                open.consent[0].at.slice(0, 10)
              : bi('No consent recorded', 'कोई सहमति दर्ज नहीं')}
          </p>
          <div className="erpImportActions">
            <button
              type="button"
              disabled={busy}
              onClick={() => void record(open.phone, true)}
            >
              {bi('Record yes to offers', 'ऑफ़र के लिए हाँ दर्ज करें')}
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => void record(open.phone, false)}
            >
              {bi('Record no to offers', 'ऑफ़र के लिए ना दर्ज करें')}
            </button>
            <button
              type="button"
              onClick={() =>
                void downloadShopperData(call, open.phone).catch(() =>
                  say(bi('Could not download', 'डाउनलोड नहीं हुआ')),
                )
              }
            >
              {bi('Download their data', 'उनका डेटा डाउनलोड करें')}
            </button>
          </div>
          {open.points.map((p) => (
            <p key={p.unit}>
              {p.unit}: {p.points} {bi('points', 'पॉइंट')} ({rupees(p.value)})
            </p>
          ))}
          <Table
            label={bi('Recent bills', 'हाल के बिल')}
            head={[
              bi('Bill', 'बिल'),
              bi('Date', 'तारीख'),
              bi('Store', 'स्टोर'),
              bi('Amount', 'रकम'),
            ]}
            rows={open.bills.map((b) => [
              b.no,
              b.date,
              b.siteName,
              rupees(Number(b.payable)),
            ])}
            empty={bi('No bills', 'कोई बिल नहीं')}
          />
          <details>
            <summary>{bi('Erase this customer', 'यह ग्राहक मिटाएँ')}</summary>
            <p>
              {bi(
                'Removes the number and name from every store bill (amounts and GST stay), closes any points left and keeps a record of the erasure. This cannot be undone.',
                'हर स्टोर बिल से नंबर और नाम हटाता है (रकम और GST रहते हैं), बचे पॉइंट बंद करता है और मिटाने का रिकॉर्ड रखता है। यह वापस नहीं होगा।',
              )}
            </p>
            <label>
              <span>
                {bi('Type the mobile number again', 'मोबाइल नंबर दोबारा लिखें')}
              </span>
              <input
                inputMode="numeric"
                maxLength={10}
                value={erase.confirm}
                onChange={(e) =>
                  setErase((x) => ({ ...x, confirm: e.target.value }))
                }
              />
            </label>
            <label>
              <span>{bi('Reason', 'कारण')}</span>
              <input
                maxLength={200}
                value={erase.reason}
                onChange={(e) =>
                  setErase((x) => ({ ...x, reason: e.target.value }))
                }
              />
            </label>
            <button
              type="button"
              disabled={
                busy ||
                erase.confirm.trim() !== open.phone ||
                erase.reason.trim().length < 2
              }
              onClick={() => void eraseNow(open.phone)}
            >
              {bi('Erase customer', 'ग्राहक मिटाएँ')}
            </button>
          </details>
        </div>
      )}
    </section>
  );
}
