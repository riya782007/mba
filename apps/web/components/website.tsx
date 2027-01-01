'use client';
import '@fontsource-variable/inter/wght.css';
import '@fontsource-variable/noto-sans-devanagari/wght.css';
import './website.css';

import {
  type CampaignPage,
  type CatalogLayout,
  hostName,
  type ShareConfig,
  type SiteSettings,
  type SocialPlatform,
  websiteCommand,
} from '@mba/contracts';
import { qrSvg } from '@mba/labels';
import { parse } from '@mba/money';
import { formatPaise as money, matchesQuery } from '@mba/pricing';
import { useLocale } from 'next-intl';
import { useCallback, useEffect, useRef, useState } from 'react';

import { accountRequest, AccountRequestError } from './account/client';
import { ExpertHelp } from './expert-help';
import { ManualLink } from './manual-link';
import { ThemeToggle } from './theme-toggle';

type Person = { name: string; address: string; phone: string; state: string };
type Design = {
  id: string;
  name: string;
  article: string;
  category?: string;
  visible: boolean;
  trade: boolean;
  retail: boolean;
};
type RecordData = { type: string; domain: string; value: string };
type Address = {
  id: string;
  hostname: string;
  channel: string;
  managed: boolean;
  expected: RecordData[] | null;
  state: string;
};
type Ticket = {
  id: string;
  hostname: string;
  shop_id: string;
  diagnostics: { expected: RecordData[]; observed: unknown };
};
type Order = {
  id: string;
  state: string;
  buyer: Person;
  amount: number;
  captured?: number;
  refunded?: number;
  reconciliation?: boolean;
  provider: string;
  created: string;
  snapshot: {
    lines: { sku: string; pieces: number; name: string; colour: string }[];
  };
};
type StoredPage = CampaignPage & {
  id: string;
  version: number;
  updated: string;
};
type FunnelRow = {
  page: string;
  source: string;
  medium: string;
  campaign: string;
  views: number;
  bags: number;
  checkouts: number;
  orders: number;
  revenue: number;
};
type View = {
  settings: (SiteSettings & { version: number }) | null;
  preview?: boolean;
  accounts?: string[];
  active: string[];
  orders: Order[];
  designs: Design[];
  hosts: Address[];
  key: string | null;
  dealers: { id: string; state: string; application: Person }[];
  quotes: {
    id: string;
    buyer: string;
    state: string;
    snapshot: { total: number; lines: { sku: string; pieces: number }[] };
  }[];
  shares: {
    id: string;
    expiry: string;
    count?: number;
    config?: Partial<ShareConfig>;
    views?: number;
  }[];
  pages?: StoredPage[];
  analytics?: FunnelRow[];
};
const PLATFORMS: Array<[SocialPlatform, string, string]> = [
  ['instagram', 'Instagram / Reels', 'paid-social'],
  ['facebook', 'Facebook / Meta Ads', 'paid-social'],
  ['youtube', 'YouTube / Shorts', 'video'],
  ['pinterest', 'Pinterest', 'discovery'],
  ['snapchat', 'Snapchat', 'paid-social'],
  ['google', 'Google Ads', 'cpc'],
  ['x', 'X (Twitter)', 'social'],
  ['linkedin', 'LinkedIn', 'social'],
  ['bio', 'Link-in-Bio Hub', 'bio'],
];
function parseYoutubeInput(raw: string): string | undefined {
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  if (/^[A-Za-z0-9_-]{11}$/.test(trimmed)) return trimmed;
  try {
    const u = new URL(trimmed);
    const v = u.searchParams.get('v');
    if (v && /^[A-Za-z0-9_-]{11}$/.test(v)) return v;
    const parts = u.pathname.split('/').filter(Boolean);
    const id = u.hostname.toLowerCase() === 'youtu.be' ? parts[0] : parts[1];
    return id && /^[A-Za-z0-9_-]{11}$/.test(id) ? id : undefined;
  } catch {
    return undefined;
  }
}
function utmLink(
  host: string,
  slug: string,
  platform: SocialPlatform,
  content: string,
) {
  const med = PLATFORMS.find(([p]) => p === platform)?.[2] ?? 'social';
  const url = new URL('https://' + host + '/p/' + encodeURIComponent(slug));
  url.searchParams.set('utm_source', platform);
  url.searchParams.set('utm_medium', med);
  url.searchParams.set('utm_campaign', slug);
  const c = content
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '');
  if (c) url.searchParams.set('utm_content', c);
  return url.toString();
}
type Text = (en: string, hi: string) => string;
function useCopy(): Text {
  const hi = useLocale() === 'hi';
  return (en, h) => (hi ? h : en);
}
function message(t: Text, e: unknown) {
  const code = e instanceof AccountRequestError ? e.code : '';
  if (code === 'feature_locked')
    return t(
      'Activate the website add-on in Plans.',
      'प्लान में वेबसाइट ऐड-ऑन चालू करें।',
    );
  if (code === 'WEBSITE_BUILD_REQUIRED')
    return t(
      'Website is in free preview mode. Pay the one-time website setup in Plans to unlock custom domains and live Razorpay checkout.',
      'वेबसाइट मुफ़्त प्रीव्यू मोड में है। कस्टम डोमेन और ऑनलाइन भुगतान चालू करने के लिए प्लान में वेबसाइट सेटअप पूरा करें।',
    );
  if (code === 'FORBIDDEN')
    return t(
      'Only the shop owner can manage this site.',
      'केवल मालिक वेबसाइट संभाल सकते हैं।',
    );
  if (code === 'DOMAIN_TAKEN')
    return t(
      'This address is taken. Choose another.',
      'यह पता पहले से लिया गया है। दूसरा चुनें।',
    );
  if (code === 'VERSION_CONFLICT')
    return t(
      'Another change was saved. Reload first.',
      'बदलाव पहले ही हो गया है। फिर लोड करें।',
    );
  if (code === 'DOMAIN_UNAVAILABLE')
    return t(
      'Domain service unavailable. Check the configuration before retrying.',
      'डोमेन सेवा उपलब्ध नहीं है। सेटिंग जाँचें।',
    );
  if (code === 'INVALID_STATE')
    return t(
      'This order has changed. Refresh the order list.',
      'ऑर्डर बदल गया है। सूची फिर लोड करें।',
    );
  return t(
    'Could not save. Check the details and try again.',
    'सेव नहीं हुआ। जानकारी जाँचकर फिर कोशिश करें।',
  );
}
function fields(form: HTMLFormElement) {
  const d = new FormData(form);
  return (key: string) => String(d.get(key) ?? '').trim();
}
function paise(x: string) {
  return Number(parse(x, 'INR').amountMinor);
}
function Copy({ text }: { text: string }) {
  const t = useCopy(),
    [status, set] = useState('');
  return (
    <button
      type="button"
      onClick={() =>
        void navigator.clipboard
          .writeText(text)
          .then(() => set(t('Copied', 'कॉपी हुआ')))
          .catch(() => set(t('Select text to copy', 'टेक्स्ट चुनें')))
      }
    >
      {status || t('Copy', 'कॉपी')}
    </button>
  );
}
function states(t: Text): Record<string, string> {
  return {
    waiting: t('Waiting for DNS', 'DNS का इंतज़ार'),
    verified: t('Verified', 'सत्यापित'),
    ssl: t('SSL issued', 'SSL जारी हुआ'),
    live: t('Live', 'लाइव'),
    pending: t('Waiting', 'लंबित'),
    approved: t('Approved', 'स्वीकृत'),
    declined: t('Declined', 'अस्वीकृत'),
    revoked: t('Access removed', 'पहुँच हटाई'),
    paid: t('Paid · accept or reject', 'भुगतान मिला · निर्णय लें'),
    shortage: t('Short of stock', 'स्टॉक कम है'),
    accepted: t('Accepted', 'स्वीकार किया'),
    review: t('Check payment', 'भुगतान जाँचें'),
    refund_due: t('Refund due', 'रिफ़ंड बाकी'),
    refunded: t('Refunded', 'रिफ़ंड हो गया'),
    new: t('New', 'नया'),
    answered: t('Answered', 'जवाब दिया'),
    closed: t('Closed', 'बंद'),
  };
}
export function Dealer({ host }: { host: string }) {
  const t = useCopy();
  const [view, set] = useState<{
      name: string;
      state: string;
      pass?: string;
    }>(),
    [error, warn] = useState('');
  const load = useCallback(
    async (application?: unknown) => {
      if (!hostName.safeParse(host).success) {
        warn('Invalid host');
        return;
      }
      try {
        set(
          (await accountRequest('/api/me/dealer', 'POST', {
            host,
            application,
          })) as typeof view,
        );
        warn('');
      } catch {
        warn('Access unavailable · प्रवेश उपलब्ध नहीं है');
      }
    },
    [host],
  );
  useEffect(() => {
    void load();
  }, [load]);
  return (
    <main className="studio">
      <section className="box narrow">
        <span>{host}</span>
        <h1>{view?.name ?? t('Dealer access', 'डीलर प्रवेश')}</h1>
        {error && <p role="alert">{error}</p>}
        {view?.state === 'new' ? (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const get = fields(e.currentTarget);
              void load({
                action: 'apply',
                application: {
                  name: get('name'),
                  address: get('address'),
                  phone: get('phone'),
                  state: get('state'),
                },
              });
            }}
          >
            <label>
              {t('Business name', 'व्यापार का नाम')}
              <input required name="name" maxLength={100} />
            </label>
            <label>
              {t('Mobile number', 'मोबाइल नंबर')}
              <input required name="phone" pattern="[6-9][0-9]{9}" />
            </label>
            <label>
              {t('Business address', 'दुकान का पता')}
              <input required name="address" minLength={6} maxLength={100} />
            </label>
            <label>
              {t('GST state code', 'GST राज्य कोड')}
              <select name="state" required defaultValue="">
                <option disabled value="">
                  {t('Choose state', 'राज्य चुनें')}
                </option>
                {[
                  ['01', 'Jammu and Kashmir'],
                  ['02', 'Himachal Pradesh'],
                  ['03', 'Punjab'],
                  ['04', 'Chandigarh'],
                  ['05', 'Uttarakhand'],
                  ['06', 'Haryana'],
                  ['07', 'Delhi'],
                  ['08', 'Rajasthan'],
                  ['09', 'Uttar Pradesh'],
                  ['10', 'Bihar'],
                  ['11', 'Sikkim'],
                  ['12', 'Arunachal Pradesh'],
                  ['13', 'Nagaland'],
                  ['14', 'Manipur'],
                  ['15', 'Mizoram'],
                  ['16', 'Tripura'],
                  ['17', 'Meghalaya'],
                  ['18', 'Assam'],
                  ['19', 'West Bengal'],
                  ['20', 'Jharkhand'],
                  ['21', 'Odisha'],
                  ['22', 'Chhattisgarh'],
                  ['23', 'Madhya Pradesh'],
                  ['24', 'Gujarat'],
                  ['26', 'Dadra and Nagar Haveli and Daman and Diu'],
                  ['27', 'Maharashtra'],
                  ['29', 'Karnataka'],
                  ['30', 'Goa'],
                  ['31', 'Lakshadweep'],
                  ['32', 'Kerala'],
                  ['33', 'Tamil Nadu'],
                  ['34', 'Puducherry'],
                  ['35', 'Andaman and Nicobar Islands'],
                  ['36', 'Telangana'],
                  ['37', 'Andhra Pradesh'],
                  ['38', 'Ladakh'],
                ].map(([code, name]) => (
                  <option key={code} value={code}>
                    {code} · {name}
                  </option>
                ))}
              </select>
            </label>
            <button className="prime">
              {t('Request approval', 'स्वीकृति माँगें')}
            </button>
          </form>
        ) : (
          view && (
            <>
              <p>{states(t)[view.state]}</p>
              {view.pass ? (
                <a
                  className="prime"
                  href={'https://' + host + '/trade#pass=' + view.pass}
                >
                  {t('See wholesale rates', 'थोक भाव देखें')} →
                </a>
              ) : (
                <button onClick={() => void load()}>
                  {t('Check again', 'फिर जाँचें')}
                </button>
              )}
            </>
          )
        )}
      </section>
    </main>
  );
}
export function Website({ org, api }: { org: string; api: string }) {
  const t = useCopy(),
    support = org === 'support',
    uri = '/api/me/website/' + org;
  const [data, set] = useState<View>(),
    [error, warn] = useState(''),
    [notice, say] = useState(''),
    [busy, wait] = useState(false),
    [query, search] = useState(''),
    [large, scale] = useState(false),
    [tab, go] = useState('orders'),
    [selected, select] = useState<string[]>([]),
    [share, link] = useState(''),
    [tickets, list] = useState<Ticket[]>([]),
    [editingPage, setEditingPage] = useState<StoredPage | null>(null),
    [pageProducts, setPageProducts] = useState<string[]>([]),
    [utmPlatform, setUtmPlatform] = useState<SocialPlatform>('instagram'),
    [utmContent, setUtmContent] = useState(''),
    [shareMode, setShareMode] = useState<'retail' | 'trade' | 'lookbook'>(
      'retail',
    ),
    [shareLayout, setShareLayout] = useState<CatalogLayout>('lookbook'),
    [shareCategory, setShareCategory] = useState(''),
    [shareSearch, setShareSearch] = useState(''),
    [sharePicked, setSharePicked] = useState<string[]>([]);
  const lock = useRef(false);
  const refresh = useCallback(async () => {
    if (support)
      list(
        (await accountRequest(
          '/api/me/website-tickets',
          'POST',
          {},
        )) as Ticket[],
      );
    else set((await accountRequest(uri, 'POST', { action: 'view' })) as View);
  }, [support, uri]);
  useEffect(() => {
    void refresh().catch((e: unknown) => warn(message(t, e)));
  }, [refresh]);
  const free = data?.hosts.find((h) => h.managed)?.hostname;
  const run = async (input: unknown) => {
    if (lock.current) return;
    const command = websiteCommand.safeParse(input);
    say('');
    warn('');
    if (!command.success) {
      warn(
        t(
          'Check the highlighted details. Use a unique address with letters, digits or hyphens.',
          'जानकारी जाँचें। पते में अक्षर, अंक या हाइफ़न रखें।',
        ),
      );
      return;
    }
    lock.current = true;
    wait(true);
    try {
      const r = (await accountRequest(uri, 'POST', command.data)) as {
        token?: string;
        state?: string;
      };
      if (r.token && free) link('https://' + free + '/catalog/' + r.token);
      await refresh();
      select([]);
      say(
        r.state
          ? (states(t)[r.state] ?? r.state)
          : command.data.action === 'help'
            ? t('Our technician will call you', 'हमारे तकनीशियन आपको कॉल करेंगे')
            : t('Saved', 'सेव हुआ'),
      );
    } catch (e) {
      warn(message(t, e));
    } finally {
      wait(false);
      lock.current = false;
    }
  };
  const s = data?.settings;
  const labels: Record<string, string> = {
    orders: t('Orders', 'ऑर्डर'),
    designs: t('Designs', 'डिज़ाइन'),
    share: t('Share catalogue', 'कैटलॉग शेयर'),
    pages: t('Social & Pages', 'सोशल और पेज'),
    trade: t('Dealers & quotes', 'डीलर और भाव'),
    settings: t('Settings', 'सेटिंग'),
    domains: t('Domains', 'डोमेन'),
  };
  const qrDataUri = (url: string) =>
    'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(qrSvg(url).svg);
  const matches = (value: string) =>
    value.toLowerCase().includes(query.toLowerCase().trim());
  const orders = data?.orders ?? [],
    attention = orders.filter(
      (o) =>
        ['paid', 'shortage', 'review', 'refund_due'].includes(o.state) ||
        o.reconciliation,
    ).length;
  const settings = !s ? 'settings' : tab;
  const label = states(t);
  const buttons = (x: Design) =>
    [x.retail ? t('Retail', 'खुदरा') : '', x.trade ? t('Trade', 'थोक') : '']
      .filter(Boolean)
      .join(' · ') || t('Private', 'निजी');
  return (
    <main className={'studio' + (large ? ' big' : '')}>
      <header>
        <a href={support ? '/console' : '/plans'}>
          ← {support ? 'Newvora' : t('Plans', 'प्लान')}
        </a>
        <div>
          <button aria-pressed={large} onClick={() => scale(!large)}>
            A+
          </button>
          <ThemeToggle initialTheme="light" />
        </div>
      </header>
      <div className="headline">
        <div>
          <small>{t('WEBSITE', 'वेबसाइट')}</small>
          <h1>
            {support
              ? t('Domain support', 'डोमेन सहायता')
              : (s?.name ?? t('Set up your website', 'वेबसाइट बनाएँ'))}
          </h1>
        </div>
        <div className="headline-links">
          {free && (
            <a target="_blank" rel="noreferrer" href={'https://' + free}>
              {free} ↗
            </a>
          )}
          {!support && settings === 'settings' && (
            <ManualLink shop={org} topic="website_retail" />
          )}
        </div>
      </div>
      {!support && (
        <>
          <ExpertHelp topic="website" compact={!!data?.active.length} />
        </>
      )}
      {support &&
        (!tickets.length ? (
          <p>{t('No open requests', 'कोई अनुरोध बाकी नहीं है')}</p>
        ) : (
          tickets.map((r) => (
            <section className="box" key={r.id}>
              <div className="line">
                <h2>{r.hostname}</h2>
                <button
                  type="button"
                  onClick={() => {
                    void accountRequest('/api/me/website-tickets', 'POST', {
                      action: 'close',
                      id: r.id,
                    })
                      .then(() => refresh())
                      .catch((e: unknown) => warn(message(t, e)));
                  }}
                >
                  {t('Close ticket', 'टिकट बंद करें')}
                </button>
              </div>
              <p>{r.shop_id}</p>
              <pre>{JSON.stringify(r.diagnostics, null, 2)}</pre>
            </section>
          ))
        ))}
      {!support && s && (
        <nav>
          {Object.entries(labels).map(([key, name]) => (
            <button
              key={key}
              aria-pressed={settings === key}
              onClick={() => {
                go(key);
                search('');
                warn('');
                say('');
              }}
            >
              {name}
              {key === 'orders' && attention > 0 ? ' · ' + attention : ''}
            </button>
          ))}
        </nav>
      )}
      {error && <p role="alert">{error}</p>}
      {notice && <p role="status">{notice}</p>}
      {!support && !data && !error && (
        <p role="status">{t('Loading…', 'लोड हो रहा है…')}</p>
      )}
      {data && (
        <fieldset disabled={busy}>
          {!data.active.length && (
            <div className="box line">
              <p>
                {t(
                  'Website access has ended. Existing paid orders are still available.',
                  'वेबसाइट की अवधि पूरी हो गई। पुराने भुगतान वाले ऑर्डर अभी देख सकते हैं।',
                )}
              </p>
              <a className="prime" href="/plans">
                {t('Renew in Plans', 'प्लान में फिर से चालू करें')} →
              </a>
            </div>
          )}
          {data.preview && (
            <div className="box">
              <strong>
                {t(
                  'Free store-visit preview active on your Newvora address',
                  'आपके Newvora पते पर मुफ़्त प्रीव्यू चालू है',
                )}
              </strong>
              <p>
                {t(
                  'Custom domains and live Razorpay checkout unlock automatically after completing the website setup plan.',
                  'वेबसाइट सेटअप प्लान पूरा करने के बाद कस्टम डोमेन और लाइव Razorpay भुगतान अपने आप चालू हो जाएँगे।',
                )}
              </p>
              <a className="prime" href="/plans">
                {t('Complete website setup', 'वेबसाइट सेटअप पूरा करें')} →
              </a>
            </div>
          )}
          {['orders', 'designs', 'trade'].includes(settings) && (
            <div className="tools">
              <input
                type="search"
                aria-label={t('Search', 'खोजें')}
                value={query}
                onChange={(e) => search(e.target.value)}
                placeholder={t('Search by name or code', 'नाम या कोड से खोजें')}
              />
              <button
                onClick={() => void refresh().catch((e) => warn(message(t, e)))}
              >
                {t('Refresh', 'फिर लोड करें')} ↻
              </button>
            </div>
          )}
          {settings === 'orders' && (
            <>
              <div className="numbers">
                <div>
                  <small>{t('Needs attention', 'ध्यान दें')}</small>
                  <strong>{attention}</strong>
                </div>
                <div>
                  <small>{t('Accepted', 'स्वीकृत')}</small>
                  <strong>
                    {orders.filter((o) => o.state === 'accepted').length}
                  </strong>
                </div>
                <div>
                  <small>{t('Refund due', 'रिफ़ंड बाकी')}</small>
                  <strong>
                    {money(
                      orders
                        .filter((o) => o.state === 'refund_due')
                        .reduce((a, b) => a + b.amount, 0),
                    )}
                  </strong>
                </div>
              </div>
              {!orders.length && (
                <section className="box blank">
                  <h2>
                    {t('No paid orders yet', 'अभी कोई भुगतान वाला ऑर्डर नहीं है')}
                  </h2>
                  <p>
                    {t(
                      'Publish designs to start taking orders. Stock moves when you accept.',
                      'ऑर्डर लेने के लिए डिज़ाइन प्रकाशित करें। स्वीकार करने पर ही स्टॉक घटेगा।',
                    )}
                  </p>
                  <button className="prime" onClick={() => go('designs')}>
                    {t('Choose designs', 'डिज़ाइन चुनें')}
                  </button>
                </section>
              )}
              {orders
                .filter((o) =>
                  matches(
                    [
                      o.buyer.name,
                      o.provider,
                      o.buyer.phone,
                      ...o.snapshot.lines.map((l) => l.sku),
                    ].join(' '),
                  ),
                )
                .map((o) => (
                  <section className="box" key={o.id}>
                    <div className="line">
                      <h2>{o.buyer.name}</h2>
                      <strong>{money(o.amount)}</strong>
                    </div>
                    <div className="tools">
                      <span className="badge">{label[o.state]}</span>
                      {o.reconciliation && (
                        <span className="badge">
                          {t('Needs reconciliation', 'मिलान जाँचें')}
                        </span>
                      )}
                    </div>
                    {!!o.refunded && o.refunded > 0 && (
                      <p>
                        {t('Verified refund', 'सत्यापित रिफ़ंड')}:{' '}
                        {money(o.refunded)} / {money(o.amount)}
                      </p>
                    )}
                    <p>
                      {o.buyer.phone} · {o.buyer.address}
                    </p>
                    <small>
                      {o.provider} ·{' '}
                      {new Date(o.created).toLocaleString('en-IN', {
                        timeZone: 'Asia/Kolkata',
                      })}
                    </small>
                    {o.snapshot.lines.map((l, i) => (
                      <div className="line" key={i}>
                        <span>
                          {l.name} · {l.colour} · {l.sku}
                        </span>
                        <b>× {l.pieces}</b>
                      </div>
                    ))}
                    {['paid', 'shortage'].includes(o.state) && (
                      <div className="tools">
                        <button
                          className="prime"
                          onClick={() => {
                            if (
                              confirm(
                                t(
                                  'Accept and deduct stock for ',
                                  'स्वीकार करके स्टॉक घटाएँ ',
                                ) +
                                  money(o.amount) +
                                  '?',
                              )
                            )
                              void run({ action: 'accept', id: o.id });
                          }}
                        >
                          {t('Accept & bill', 'स्वीकार कर बिल बनाएँ')}
                        </button>
                        <button
                          onClick={() => {
                            if (
                              confirm(
                                t(
                                  'Reject and mark refund due for ',
                                  'अस्वीकार करें और रिफ़ंड बाकी रखें ',
                                ) +
                                  money(o.amount) +
                                  '?',
                              )
                            )
                              void run({ action: 'reject', id: o.id });
                          }}
                        >
                          {t('Reject', 'अस्वीकार करें')}
                        </button>
                      </div>
                    )}
                    {o.state === 'refund_due' && (
                      <p>
                        {t(
                          'Issue the refund in your Razorpay dashboard. The verified refund will update here.',
                          'Razorpay डैशबोर्ड से रिफ़ंड करें। पुष्टि के बाद यहाँ अपडेट होगा।',
                        )}
                      </p>
                    )}
                  </section>
                ))}
            </>
          )}
          {settings === 'designs' && (
            <section className="box">
              <div className="line">
                <h2>{t('Publish designs', 'डिज़ाइन प्रकाशित करें')}</h2>
                <span>
                  {selected.length} {t('selected', 'चुने')}
                </span>
              </div>
              <div className="tools">
                {[
                  [true, false],
                  [false, true],
                  [true, true],
                  [false, false],
                ].map(([retail, trade], i) => (
                  <button
                    key={i}
                    disabled={!selected.length}
                    onClick={() =>
                      void run({
                        action: 'publish',
                        products: selected,
                        retail,
                        trade,
                      })
                    }
                  >
                    {
                      [
                        t('Retail only', 'केवल खुदरा'),
                        t('Trade only', 'केवल थोक'),
                        t('Both', 'दोनों'),
                        t('Unpublish', 'हटाएँ'),
                      ][i]
                    }
                  </button>
                ))}
                <button
                  className="prime"
                  disabled={!selected.length || !s?.trade}
                  onClick={() =>
                    void run({ action: 'share', products: selected, hours: 24 })
                  }
                >
                  {t('Share rates · 24h', 'भाव लिंक · 24 घंटे')}
                </button>
              </div>
              {share && (
                <div className="line">
                  <code>{share}</code>
                  <Copy text={share} />
                </div>
              )}
              <p>
                {t(
                  'Only visible, in-stock designs appear. Trade links include published trade designs only.',
                  'केवल दिखने वाले और स्टॉक में मौजूद डिज़ाइन दिखेंगे। थोक लिंक में केवल प्रकाशित थोक डिज़ाइन होंगे।',
                )}
              </p>
              {selected.length === 1 &&
                data.designs
                  .filter((d) => d.id === selected[0])
                  .map((d) => {
                    const name = d.name.trim(),
                      category = d.category?.trim();
                    const text = t(
                      `Explore ${name}${category ? ' from our ' + category + ' collection' : ''}. ${d.article ? 'Quote ' + d.article + ' when asking about available options.' : 'Ask us about available options.'}`,
                      `${category ? category + ' कलेक्शन में ' : ''}${name} देखें। उपलब्ध विकल्पों के लिए ${d.article ? 'कोड ' + d.article + ' बताकर ' : ''}संपर्क करें।`,
                    );
                    return (
                      <details key={d.id} className="box">
                        <summary>
                          {t(
                            'Review listing and description',
                            'लिस्टिंग और विवरण जाँचें',
                          )}{' '}
                          · {name}
                        </summary>
                        <p>{text}</p>
                        <Copy text={text} />
                        <p>
                          {[
                            !d.article &&
                              t('Add an article code', 'आर्टिकल कोड जोड़ें'),
                            !category && t('Choose a category', 'श्रेणी चुनें'),
                            !d.visible && t('Hidden', 'छिपा हुआ'),
                            !d.trade &&
                              !d.retail &&
                              t('No sales channel', 'बिक्री चैनल नहीं'),
                            d.article &&
                              data.designs.some(
                                (other) =>
                                  other.id !== d.id &&
                                  other.article.trim().toLowerCase() ===
                                    d.article.trim().toLowerCase(),
                              ) &&
                              t(
                                'Check shared article code',
                                'समान आर्टिकल कोड जाँचें',
                              ),
                          ]
                            .filter(Boolean)
                            .join(' · ')}
                        </p>
                        <small>
                          {t(
                            'Check the photo, price and stock before publishing.',
                            'प्रकाशन से पहले फ़ोटो, दर और स्टॉक जाँचें।',
                          )}
                        </small>
                      </details>
                    );
                  })}
              {!data.designs.length && (
                <a href={'/catalogue?shop=' + org}>
                  {t('Go to catalogue', 'कैटलॉग खोलें')} →
                </a>
              )}
              {data.designs
                .filter(
                  (d) =>
                    matches(d.name + ' ' + d.article) ||
                    matchesQuery({ ...d, sku: d.article }, query),
                )
                .map((d) => (
                  <label className="line pick" key={d.id}>
                    <input
                      type="checkbox"
                      checked={selected.includes(d.id)}
                      onChange={(e) =>
                        select(
                          e.target.checked
                            ? [...selected, d.id]
                            : selected.filter((id) => id !== d.id),
                        )
                      }
                    />
                    <span>
                      <b>{d.name}</b>
                      <small>{d.article}</small>
                    </span>
                    <span className="badge">
                      {d.visible ? buttons(d) : t('Hidden', 'छिपा हुआ')}
                    </span>
                  </label>
                ))}
              {data.shares.map((h) => (
                <div className="line" key={h.id}>
                  <small>
                    {t('Expires', 'समाप्ति')} ·{' '}
                    {new Date(h.expiry).toLocaleString()}
                  </small>
                  <button
                    onClick={() => {
                      link('');
                      void run({ action: 'revokeShare', id: h.id });
                    }}
                  >
                    {t('Revoke link', 'लिंक बंद करें')}
                  </button>
                </div>
              ))}
            </section>
          )}
          {settings === 'share' && (
            <div className="cols">
              <form
                className="box"
                onSubmit={(e) => {
                  e.preventDefault();
                  const g = fields(e.currentTarget);
                  const chosenChannel: 'retail' | 'trade' =
                    shareMode === 'trade'
                      ? 'trade'
                      : shareMode === 'lookbook'
                        ? s?.retail
                          ? 'retail'
                          : 'trade'
                        : 'retail';
                  void run({
                    action: 'share',
                    products: sharePicked,
                    hours: Number(g('hours')) || 168,
                    title: g('title') || undefined,
                    titleHi: g('titleHi') || undefined,
                    note: g('note') || undefined,
                    channel: chosenChannel,
                    layout: shareLayout,
                    showPrices: shareMode !== 'lookbook',
                  });
                }}
              >
                <h2>
                  {t('Create shareable catalogue', 'शेयर करने योग्य कैटलॉग बनाएँ')}
                </h2>
                <label>
                  {t('Catalogue title', 'कैटलॉग शीर्षक')}
                  <input
                    name="title"
                    maxLength={100}
                    defaultValue={t('Curated Jewellery Edit', 'विशेष आभूषण संग्रह')}
                    placeholder="Bridal Festive Edit"
                  />
                </label>
                <label>
                  {t('Hindi title (optional)', 'हिंदी शीर्षक (वैकल्पिक)')}
                  <input
                    name="titleHi"
                    maxLength={100}
                    placeholder="त्योहारी आभूषण संग्रह"
                  />
                </label>
                <label>
                  {t('Customer note (optional)', 'ग्राहक संदेश (वैकल्पिक)')}
                  <input
                    name="note"
                    maxLength={240}
                    placeholder="Handpicked lightweight pieces ready for dispatch."
                  />
                </label>
                <div className="tools">
                  <label>
                    {t('Audience & pricing', 'ग्राहक प्रकार और मूल्य')}
                    <select
                      value={shareMode}
                      onChange={(e) => {
                        setShareMode(
                          e.target.value as 'retail' | 'trade' | 'lookbook',
                        );
                        setSharePicked([]);
                      }}
                    >
                      {s?.retail && (
                        <option value="retail">
                          {t('Retail catalogue', 'खुदरा कैटलॉग')}
                        </option>
                      )}
                      {s?.trade && (
                        <option value="trade">
                          {t('Wholesale catalogue', 'थोक कैटलॉग')}
                        </option>
                      )}
                      <option value="lookbook">
                        {t('VIP Lookbook (hide prices)', 'VIP लुकबुक (दाम छुपाएँ)')}
                      </option>
                    </select>
                  </label>
                  <label>
                    {t('Default layout', 'डिफ़ॉल्ट लेआउट')}
                    <select
                      value={shareLayout}
                      onChange={(e) =>
                        setShareLayout(e.target.value as CatalogLayout)
                      }
                    >
                      <option value="lookbook">
                        {t('Editorial lookbook', 'एडिटोरियल लुकबुक')}
                      </option>
                      <option value="grid">
                        {t('Compact grid', 'कॉम्पैक्ट ग्रिड')}
                      </option>
                      <option value="linesheet">
                        {t('Line sheet', 'रेट सूची')}
                      </option>
                    </select>
                  </label>
                  <label>
                    {t('Link validity', 'लिंक वैधता')}
                    <select name="hours" defaultValue="168">
                      <option value="24">{t('24 hours', '24 घंटे')}</option>
                      <option value="72">{t('3 days', '3 दिन')}</option>
                      <option value="168">{t('7 days', '7 दिन')}</option>
                      <option value="720">{t('30 days', '30 दिन')}</option>
                    </select>
                  </label>
                </div>
                {(() => {
                  const targetChannel =
                    shareMode === 'trade'
                      ? 'trade'
                      : shareMode === 'lookbook'
                        ? s?.retail
                          ? 'retail'
                          : 'trade'
                        : 'retail';
                  const eligible = data.designs.filter(
                    (d) =>
                      d.visible &&
                      (targetChannel === 'trade' ? d.trade : d.retail),
                  );
                  const cats = [
                    ...new Set(
                      eligible.map((d) => d.category ?? '').filter(Boolean),
                    ),
                  ].sort();
                  const filtered = eligible.filter(
                    (d) =>
                      (!shareCategory || d.category === shareCategory) &&
                      (d.name + ' ' + d.article)
                        .toLowerCase()
                        .includes(shareSearch.toLowerCase().trim()),
                  );
                  return (
                    <>
                      <div className="tools">
                        <input
                          type="search"
                          value={shareSearch}
                          onChange={(e) => setShareSearch(e.target.value)}
                          placeholder={t(
                            'Filter designs by name or article',
                            'नाम या कोड से खोजें',
                          )}
                        />
                        <button
                          type="button"
                          disabled={!filtered.length}
                          onClick={() =>
                            setSharePicked(
                              [
                                ...new Set([
                                  ...sharePicked,
                                  ...filtered.slice(0, 250).map((d) => d.id),
                                ]),
                              ].slice(0, 250),
                            )
                          }
                        >
                          {t('Select visible', 'दिखने वाले चुनें')} (
                          {filtered.length})
                        </button>
                        <button
                          type="button"
                          disabled={!sharePicked.length}
                          onClick={() => setSharePicked([])}
                        >
                          {t('Clear', 'साफ़ करें')}
                        </button>
                      </div>
                      {cats.length > 0 && (
                        <nav>
                          {['', ...cats].map((c) => (
                            <button
                              key={c}
                              type="button"
                              aria-pressed={c === shareCategory}
                              onClick={() => setShareCategory(c)}
                            >
                              {c || t('All', 'सभी')}
                            </button>
                          ))}
                        </nav>
                      )}
                      <small>
                        {sharePicked.length}{' '}
                        {t('of 250 max selected', 'अधिकतम 250 में से चुने')}
                      </small>
                      <div className="pick-scroll">
                        {filtered.slice(0, 100).map((d) => (
                          <label className="line pick" key={d.id}>
                            <input
                              type="checkbox"
                              checked={sharePicked.includes(d.id)}
                              onChange={(e) =>
                                setSharePicked(
                                  e.target.checked
                                    ? [...sharePicked, d.id].slice(0, 250)
                                    : sharePicked.filter((id) => id !== d.id),
                                )
                              }
                            />
                            <span>
                              <b>{d.name}</b>
                              <small>
                                {d.category ? `${d.category} · ` : ''}
                                {d.article}
                              </small>
                            </span>
                          </label>
                        ))}
                        {!filtered.length && (
                          <p>
                            {t(
                              'No published designs match this channel yet. Publish designs in the Designs tab first.',
                              'इस चैनल के लिए अभी कोई प्रकाशित डिज़ाइन नहीं है। पहले डिज़ाइन टैब में प्रकाशित करें।',
                            )}
                          </p>
                        )}
                      </div>
                    </>
                  );
                })()}
                <button className="prime" disabled={!sharePicked.length}>
                  {t(
                    `Create share link & QR (${sharePicked.length})`,
                    `शेयर लिंक और QR बनाएँ (${sharePicked.length})`,
                  )}
                </button>
              </form>
              <div>
                {share && (
                  <section className="box">
                    <h2>{t('Ready to share', 'शेयर करने के लिए तैयार')}</h2>
                    <code>{share}</code>
                    <div className="tools">
                      <Copy text={share} />
                      <a target="_blank" rel="noreferrer" href={share}>
                        {t('Open preview', 'प्रीव्यू खोलें')} ↗
                      </a>
                      {typeof navigator !== 'undefined' &&
                        'share' in navigator && (
                          <button
                            type="button"
                            onClick={() =>
                              void navigator
                                .share({
                                  title: s?.name ?? 'Catalogue',
                                  url: share,
                                })
                                .catch(() => undefined)
                            }
                          >
                            {t('Share', 'शेयर करें')}
                          </button>
                        )}
                    </div>
                    <div className="qr-box">
                      <img
                        src={qrDataUri(share)}
                        width={148}
                        height={148}
                        alt={t('Catalogue QR code', 'कैटलॉग QR कोड')}
                      />
                      <a
                        href={qrDataUri(share)}
                        download="curated-catalogue-qr.svg"
                      >
                        {t('Download QR SVG', 'QR डाउनलोड करें')}
                      </a>
                    </div>
                  </section>
                )}
                {free && s?.retail && (
                  <section className="box">
                    <h2>
                      {t(
                        'Public catalogue & counter QR',
                        'सार्वजनिक कैटलॉग और QR',
                      )}
                    </h2>
                    <p>
                      {t(
                        'Shoppers and counter visitors can filter, shortlist, print A4 PDF lookbooks, or share selected pieces.',
                        'ग्राहक डिज़ाइन फ़िल्टर कर सकते हैं, PDF प्रिंट कर सकते हैं या चुने हुए डिज़ाइन शेयर कर सकते हैं।',
                      )}
                    </p>
                    <div className="line">
                      <code>{'https://' + free + '/catalog'}</code>
                      <Copy text={'https://' + free + '/catalog'} />
                    </div>
                    <div className="qr-box">
                      <img
                        src={qrDataUri('https://' + free + '/catalog')}
                        width={128}
                        height={128}
                        alt={t('Public catalogue QR', 'सार्वजनिक कैटलॉग QR')}
                      />
                      <div className="tools">
                        <a
                          target="_blank"
                          rel="noreferrer"
                          href={'https://' + free + '/catalog'}
                        >
                          {t('Open catalogue', 'कैटलॉग खोलें')} ↗
                        </a>
                        <a
                          href={qrDataUri('https://' + free + '/catalog')}
                          download="store-catalogue-qr.svg"
                        >
                          {t('Download QR SVG', 'QR डाउनलोड करें')}
                        </a>
                      </div>
                    </div>
                  </section>
                )}
                <section className="box">
                  <h2>{t('Active shared links', 'सक्रिय शेयर किए गए लिंक')}</h2>
                  {!data.shares.length && (
                    <p>
                      {t(
                        'Created catalogue links and their view counts appear here.',
                        'बनाए गए कैटलॉग लिंक और व्यू संख्या यहाँ दिखेंगी।',
                      )}
                    </p>
                  )}
                  {data.shares.map((h) => (
                    <article key={h.id}>
                      <div className="line">
                        <b>
                          {h.config?.title ?? t('Curated Catalogue', 'कैटलॉग')}
                        </b>
                        <span className="badge">
                          {h.config?.showPrices === false
                            ? t('VIP Lookbook', 'VIP लुकबुक')
                            : h.config?.channel === 'retail'
                              ? t('Retail', 'खुदरा')
                              : t('Trade', 'थोक')}{' '}
                          · {h.config?.layout ?? 'lookbook'}
                        </span>
                      </div>
                      <small>
                        {h.count ?? 0} {t('designs', 'डिज़ाइन')} · {h.views ?? 0}{' '}
                        {t('opens', 'बार खुला')} · {t('Expires', 'समाप्ति')}{' '}
                        {new Date(h.expiry).toLocaleDateString()}
                      </small>
                      <div className="tools">
                        <button
                          type="button"
                          onClick={() => {
                            link('');
                            void run({ action: 'revokeShare', id: h.id });
                          }}
                        >
                          {t('Revoke link', 'लिंक बंद करें')}
                        </button>
                      </div>
                    </article>
                  ))}
                </section>
              </div>
            </div>
          )}
          {settings === 'pages' && (
            <div className="cols">
              <form
                className="box"
                key={editingPage?.id ?? 'new-page'}
                onSubmit={(e) => {
                  e.preventDefault();
                  const g = fields(e.currentTarget);
                  const rawVideo = g('videoId');
                  const videoId = parseYoutubeInput(rawVideo);
                  if (rawVideo && !videoId) {
                    warn(
                      t(
                        'Enter a valid YouTube video URL or 11-character video ID.',
                        'सही YouTube वीडियो लिंक या 11-अक्षर का ID डालें।',
                      ),
                    );
                    return;
                  }
                  void run({
                    action: 'savePage',
                    page: {
                      slug: g('slug'),
                      platform: g('platform') as SocialPlatform,
                      active: !!g('active'),
                      eyebrow: g('eyebrow') || undefined,
                      headline: g('headline'),
                      headlineHi: g('headlineHi') || undefined,
                      subheadline: g('subheadline') || undefined,
                      subheadlineHi: g('subheadlineHi') || undefined,
                      ctaLabel: g('ctaLabel') || 'Shop now',
                      badge: g('badge') || undefined,
                      heroProduct: g('heroProduct') || undefined,
                      videoId,
                      products: pageProducts,
                      sort: g('sort') as CampaignPage['sort'],
                      bundleCta: !!g('bundleCta'),
                      showTrust: true,
                      links: [],
                    },
                  }).then(() => {
                    setEditingPage(null);
                    setPageProducts([]);
                  });
                }}
              >
                <h2>
                  {editingPage
                    ? t('Edit social campaign page', 'सोशल पेज बदलें')
                    : t('New social campaign page', 'नया सोशल कैंपेन पेज')}
                </h2>
                <label>
                  {t('Target social channel', 'लक्षित सोशल मीडिया')}
                  <select
                    name="platform"
                    defaultValue={editingPage?.platform ?? 'instagram'}
                  >
                    {PLATFORMS.map(([val, name]) => (
                      <option key={val} value={val}>
                        {name}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  {t(
                    'Page URL slug (e.g. bridal-reels)',
                    'पेज पता (जैसे bridal-reels)',
                  )}
                  <input
                    name="slug"
                    required
                    defaultValue={editingPage?.slug}
                    placeholder="bridal-reels"
                    pattern="[a-z0-9][a-z0-9\-]{1,48}[a-z0-9]"
                  />
                </label>
                <div className="tools">
                  <label>
                    <input
                      type="checkbox"
                      name="active"
                      defaultChecked={editingPage?.active ?? true}
                    />{' '}
                    {t('Publish live', 'लाइव प्रकाशित करें')}
                  </label>
                  <label>
                    <input
                      type="checkbox"
                      name="bundleCta"
                      defaultChecked={editingPage?.bundleCta ?? false}
                    />{' '}
                    {t(
                      'Shop-the-look (add all to bag)',
                      'पूरा सेट एक क्लिक में जोड़ें',
                    )}
                  </label>
                </div>
                <label>
                  {t('Headline (English)', 'शीर्षक (English)')}
                  <input
                    name="headline"
                    required
                    maxLength={100}
                    defaultValue={editingPage?.headline}
                    placeholder="Bridal Kundan Edit"
                  />
                </label>
                <label>
                  {t('Headline (Hindi, optional)', 'शीर्षक (हिंदी, वैकल्पिक)')}
                  <input
                    name="headlineHi"
                    maxLength={100}
                    defaultValue={editingPage?.headlineHi}
                    placeholder="ब्राइडल कुंदन कलेक्शन"
                  />
                </label>
                <label>
                  {t('Subheadline', 'उप-शीर्षक')}
                  <input
                    name="subheadline"
                    maxLength={240}
                    defaultValue={editingPage?.subheadline}
                    placeholder="Lightweight gold-plated sets ready for dispatch."
                  />
                </label>
                <div className="tools">
                  <label>
                    {t('Eyebrow tag', 'छोटा टैग')}
                    <input
                      name="eyebrow"
                      maxLength={100}
                      defaultValue={editingPage?.eyebrow}
                      placeholder="AS SEEN ON REELS"
                    />
                  </label>
                  <label>
                    {t('Trust badge', 'विश्वास बैज')}
                    <input
                      name="badge"
                      maxLength={60}
                      defaultValue={editingPage?.badge}
                      placeholder="Anti-tarnish finish"
                    />
                  </label>
                </div>
                <label>
                  {t('CTA button label', 'बटन का नाम')}
                  <input
                    name="ctaLabel"
                    maxLength={40}
                    defaultValue={editingPage?.ctaLabel ?? 'Shop now'}
                  />
                </label>
                <label>
                  {t('Hero design photo', 'मुख्य डिज़ाइन फ़ोटो')}
                  <select
                    name="heroProduct"
                    defaultValue={editingPage?.heroProduct ?? ''}
                  >
                    <option value="">
                      {t('First featured design', 'पहला डिज़ाइन')}
                    </option>
                    {data.designs
                      .filter((d) => d.visible && d.retail)
                      .map((d) => (
                        <option key={d.id} value={d.id}>
                          {d.name}
                        </option>
                      ))}
                  </select>
                </label>
                <label>
                  {t(
                    'YouTube / Shorts video URL or ID (optional)',
                    'YouTube वीडियो लिंक या ID',
                  )}
                  <input
                    name="videoId"
                    defaultValue={editingPage?.videoId}
                    placeholder="https://youtube.com/shorts/..."
                  />
                </label>
                <label>
                  {t('Product sort order', 'डिज़ाइन क्रम')}
                  <select
                    name="sort"
                    defaultValue={editingPage?.sort ?? 'featured'}
                  >
                    <option value="featured">{t('Featured', 'प्रमुख')}</option>
                    <option value="new">
                      {t('New arrivals', 'नए डिज़ाइन')}
                    </option>
                    <option value="offers">
                      {t('Best offers', 'बेस्ट ऑफ़र')}
                    </option>
                    <option value="price_asc">
                      {t('Price low to high', 'कम से अधिक दाम')}
                    </option>
                    <option value="price_desc">
                      {t('Price high to low', 'अधिक से कम दाम')}
                    </option>
                  </select>
                </label>
                <small>
                  {t(
                    `Featured designs (${pageProducts.length} selected; leave empty to show all published retail designs)`,
                    `चुने गए डिज़ाइन (${pageProducts.length}; खाली छोड़ने पर सभी खुदरा डिज़ाइन दिखेंगे)`,
                  )}
                </small>
                {data.designs
                  .filter((d) => d.visible && d.retail)
                  .slice(0, 40)
                  .map((d) => (
                    <label className="line pick" key={d.id}>
                      <input
                        type="checkbox"
                        checked={pageProducts.includes(d.id)}
                        onChange={(e) =>
                          setPageProducts(
                            e.target.checked
                              ? [...pageProducts, d.id]
                              : pageProducts.filter((id) => id !== d.id),
                          )
                        }
                      />
                      <span>
                        <b>{d.name}</b>
                        <small>{d.article}</small>
                      </span>
                    </label>
                  ))}
                <div className="tools">
                  <button className="prime">
                    {t('Save campaign page', 'पेज सेव करें')}
                  </button>
                  {editingPage && (
                    <button
                      type="button"
                      onClick={() => {
                        setEditingPage(null);
                        setPageProducts([]);
                      }}
                    >
                      {t('Cancel edit', 'रद्द करें')}
                    </button>
                  )}
                </div>
              </form>
              <div>
                <section className="box">
                  <h2>{t('Link-in-Bio Hub', 'बायो लिंक हब')}</h2>
                  <p>
                    {t(
                      'Put this link in your Instagram, YouTube, Facebook, and Pinterest profiles to showcase all active drops and categories.',
                      'अपने सभी सोशल प्रोफ़ाइल बायो में यह लिंक लगाएँ।',
                    )}
                  </p>
                  {free && (
                    <div className="line">
                      <code>{'https://' + free + '/links'}</code>
                      <Copy text={'https://' + free + '/links'} />
                    </div>
                  )}
                </section>
                <section className="box">
                  <h2>
                    {t('Campaign pages & UTM builder', 'कैंपेन पेज और UTM लिंक')}
                  </h2>
                  <div className="tools">
                    <label>
                      {t('Copy link for platform', 'प्लेटफ़ॉर्म चुनें')}
                      <select
                        value={utmPlatform}
                        onChange={(e) =>
                          setUtmPlatform(e.target.value as SocialPlatform)
                        }
                      >
                        {PLATFORMS.map(([val, name]) => (
                          <option key={val} value={val}>
                            {name}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label>
                      {t(
                        'Ad / Reel tag (utm_content)',
                        'विज्ञापन टैग (utm_content)',
                      )}
                      <input
                        value={utmContent}
                        onChange={(e) => setUtmContent(e.target.value)}
                        placeholder="reel-hook-1"
                      />
                    </label>
                  </div>
                  {!(data.pages ?? []).length && (
                    <p>
                      {t(
                        'Create your first targeted landing page on the left.',
                        'बाएँ फॉर्म से अपना पहला सोशल लैंडिंग पेज बनाएँ।',
                      )}
                    </p>
                  )}
                  {(data.pages ?? []).map((p) => (
                    <article key={p.id}>
                      <div className="line">
                        <b>{p.headline}</b>
                        <span className="badge">
                          {p.active ? t('Live', 'लाइव') : t('Draft', 'ड्राफ्ट')} ·{' '}
                          {p.platform}
                        </span>
                      </div>
                      <small>/p/{p.slug}</small>
                      {free && (
                        <div className="line">
                          <code>
                            {utmLink(free, p.slug, utmPlatform, utmContent)}
                          </code>
                          <Copy
                            text={utmLink(
                              free,
                              p.slug,
                              utmPlatform,
                              utmContent,
                            )}
                          />
                        </div>
                      )}
                      <div className="tools">
                        <button
                          type="button"
                          onClick={() => {
                            setEditingPage(p);
                            setPageProducts(p.products);
                          }}
                        >
                          {t('Edit', 'बदलें')}
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            void run({
                              action: 'savePage',
                              page: { ...p, active: !p.active },
                            })
                          }
                        >
                          {p.active
                            ? t('Pause', 'रोकें')
                            : t('Publish', 'प्रकाशित करें')}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            if (confirm(t('Delete ', 'हटाएँ ') + p.slug + '?'))
                              void run({ action: 'deletePage', id: p.id });
                          }}
                        >
                          {t('Delete', 'हटाएँ')}
                        </button>
                      </div>
                    </article>
                  ))}
                </section>
                <section className="box">
                  <h2>
                    {t('30-day social attribution', '30 दिन का सोशल प्रदर्शन')}
                  </h2>
                  {!(data.analytics ?? []).length ? (
                    <p>
                      {t(
                        'Visits, bag adds, checkouts, and paid orders from social links appear here.',
                        'सोशल लिंक से आने वाले विज़िट, बैग और ऑर्डर यहाँ दिखेंगे।',
                      )}
                    </p>
                  ) : (
                    (data.analytics ?? []).map((a, idx) => (
                      <article key={idx}>
                        <div className="line">
                          <b>
                            /p/{a.page} · {a.source}
                          </b>
                          <strong>{money(a.revenue)}</strong>
                        </div>
                        <small>
                          {a.medium} / {a.campaign} · {a.views}{' '}
                          {t('views', 'विज़िट')} · {a.bags} {t('bags', 'बैग')} ·{' '}
                          {a.checkouts} {t('checkouts', 'चेकआउट')} · {a.orders}{' '}
                          {t('orders', 'ऑर्डर')}
                        </small>
                      </article>
                    ))
                  )}
                </section>
              </div>
            </div>
          )}
          {settings === 'trade' && (
            <div className="cols">
              <section className="box">
                <h2>{t('Dealer applications', 'डीलर आवेदन')}</h2>
                {!data.dealers.length && (
                  <p>{t('Applications will appear here.', 'आवेदन यहाँ दिखेंगे।')}</p>
                )}
                {data.dealers
                  .filter((d) =>
                    matches(d.application.name + d.application.phone),
                  )
                  .map((d) => (
                    <article key={d.id}>
                      <b>{d.application.name}</b> · {label[d.state]}
                      <p>
                        {d.application.phone} · {d.application.address}
                      </p>
                      <div className="tools">
                        {(d.state === 'approved'
                          ? ['revoked']
                          : ['approved', 'declined']
                        ).map((state) => (
                          <button
                            key={state}
                            onClick={() =>
                              void run({ action: 'dealer', id: d.id, state })
                            }
                          >
                            {state === 'approved'
                              ? t('Approve', 'स्वीकारें')
                              : state === 'declined'
                                ? t('Decline', 'अस्वीकार करें')
                                : t('Remove access', 'पहुँच हटाएँ')}
                          </button>
                        ))}
                      </div>
                    </article>
                  ))}
              </section>
              <section className="box">
                <h2>{t('Quote requests', 'भाव के अनुरोध')}</h2>
                {!data.quotes.length && (
                  <p>{t('No requests yet', 'अभी कोई अनुरोध नहीं है')}</p>
                )}
                {data.quotes
                  .filter((q) => matches(q.buyer))
                  .map((q) => (
                    <article key={q.id}>
                      <b>
                        {q.buyer} · {money(q.snapshot.total)}
                      </b>
                      <p>
                        {q.snapshot.lines
                          .map((l) => l.sku + ' × ' + l.pieces)
                          .join(', ')}
                      </p>
                      {label[q.state]}{' '}
                      {q.state !== 'closed' && (
                        <button
                          onClick={() =>
                            void run({
                              action: 'quote',
                              id: q.id,
                              state: q.state === 'new' ? 'answered' : 'closed',
                            })
                          }
                        >
                          {q.state === 'new'
                            ? t('Mark answered', 'जवाब दिया')
                            : t('Close', 'बंद करें')}
                        </button>
                      )}
                    </article>
                  ))}
              </section>
            </div>
          )}

          {settings === 'settings' && (
            <div className="cols">
              <form
                className="box"
                key={s?.version}
                onSubmit={(e) => {
                  e.preventDefault();
                  const g = fields(e.currentTarget);
                  try {
                    void run({
                      action: 'settings',
                      version: s?.version ?? 0,
                      settings: {
                        name: g('name'),
                        slug: g('slug'),
                        retail: !!g('retail'),
                        trade: !!g('trade'),
                        autoList: !!g('autoList'),
                        accent: g('accent'),
                        shipping: paise(g('shipping')),
                        minimum: paise(g('minimum')),
                        account: g('account'),
                        logo: g('logo') || undefined,
                        social: {
                          ...(g('socialInstagram')
                            ? { instagram: g('socialInstagram') }
                            : {}),
                          ...(g('socialFacebook')
                            ? { facebook: g('socialFacebook') }
                            : {}),
                          ...(g('socialYoutube')
                            ? { youtube: g('socialYoutube') }
                            : {}),
                          ...(g('socialPinterest')
                            ? { pinterest: g('socialPinterest') }
                            : {}),
                          ...(g('socialPhone')
                            ? { phone: g('socialPhone') }
                            : {}),
                          ...(g('socialEmail')
                            ? { email: g('socialEmail') }
                            : {}),
                          ...(g('socialCity') ? { city: g('socialCity') } : {}),
                          ...(g('socialStory')
                            ? { story: g('socialStory') }
                            : {}),
                        },
                      },
                    });
                  } catch {
                    warn(
                      t(
                        'Enter amounts to two decimal places',
                        'दो दशमलव तक राशि भरें',
                      ),
                    );
                  }
                }}
              >
                <h2>{t('Store details', 'दुकान की जानकारी')}</h2>
                <label>
                  {t('Shop name', 'दुकान का नाम')}
                  <input
                    name="name"
                    defaultValue={s?.name}
                    maxLength={100}
                    required
                  />
                </label>
                <label>
                  {t('Free website address', 'मुफ़्त वेबसाइट पता')}
                  <input
                    name="slug"
                    defaultValue={s?.slug}
                    placeholder="pearl-house"
                    pattern="[a-z0-9][a-z0-9\-]{1,38}[a-z0-9]"
                    required
                  />
                  {s && (
                    <small>
                      {t(
                        'If you change this, the old address stops working. Update any links you have shared.',
                        'इसे बदलने पर पुराना पता काम करना बंद कर देगा। जो लिंक आपने भेजे हैं, उन्हें बदल दें।',
                      )}
                    </small>
                  )}
                </label>
                <div className="tools">
                  <label>
                    <input
                      name="retail"
                      type="checkbox"
                      defaultChecked={s?.retail}
                    />{' '}
                    {t('Retail shop', 'खुदरा दुकान')}
                  </label>
                  <label>
                    <input
                      name="trade"
                      type="checkbox"
                      defaultChecked={s?.trade}
                    />{' '}
                    {t('Trade portal', 'थोक पोर्टल')}
                  </label>
                </div>
                <label>
                  <input
                    name="autoList"
                    type="checkbox"
                    defaultChecked={s?.autoList ?? false}
                  />{' '}
                  {t(
                    'Show new products on the shop website by themselves',
                    'नए प्रोडक्ट अपने आप वेबसाइट पर दिखाएँ',
                  )}
                </label>
                <label>
                  {t('Brand colour', 'ब्रांड का रंग')}
                  <input
                    name="accent"
                    type="color"
                    defaultValue={s?.accent ?? '#155749'}
                  />
                </label>
                <label>
                  {t('Logo from a published design', 'प्रकाशित डिज़ाइन से लोगो')}
                  <select name="logo" defaultValue={s?.logo ?? ''}>
                    <option value="">{t('Shop name only', 'केवल नाम')}</option>
                    {data.designs
                      .filter((d) => d.visible && (d.trade || d.retail))
                      .map((d) => (
                        <option key={d.id} value={d.id}>
                          {d.name}
                        </option>
                      ))}
                  </select>
                </label>
                <label>
                  {t('Retail shipping (₹)', 'खुदरा डिलीवरी (₹)')}
                  <input
                    name="shipping"
                    required
                    inputMode="decimal"
                    defaultValue={((s?.shipping ?? 8000) / 100).toFixed(2)}
                  />
                </label>
                <label>
                  {t('Minimum trade order (₹)', 'थोक न्यूनतम ऑर्डर (₹)')}
                  <input
                    name="minimum"
                    required
                    inputMode="decimal"
                    defaultValue={((s?.minimum ?? 300000) / 100).toFixed(2)}
                  />
                </label>
                <label>
                  {t('Razorpay receipt account', 'Razorpay भुगतान खाता')}
                  <input
                    name="account"
                    list="payment-accounts"
                    required
                    defaultValue={s?.account ?? 'Razorpay'}
                  />
                  <datalist id="payment-accounts">
                    {(data.accounts ?? ['Razorpay']).map((a) => (
                      <option key={a} value={a} />
                    ))}
                  </datalist>
                </label>
                <details>
                  <summary>
                    {t(
                      'Social handles & brand story (optional)',
                      'सोशल हैंडल और ब्रांड परिचय (वैकल्पिक)',
                    )}
                  </summary>
                  <label>
                    Instagram
                    <input
                      name="socialInstagram"
                      defaultValue={s?.social?.instagram}
                      placeholder="yourshop"
                    />
                  </label>
                  <label>
                    Facebook
                    <input
                      name="socialFacebook"
                      defaultValue={s?.social?.facebook}
                      placeholder="yourshop"
                    />
                  </label>
                  <label>
                    YouTube handle
                    <input
                      name="socialYoutube"
                      defaultValue={s?.social?.youtube}
                      placeholder="yourshop"
                    />
                  </label>
                  <label>
                    Pinterest
                    <input
                      name="socialPinterest"
                      defaultValue={s?.social?.pinterest}
                      placeholder="yourshop"
                    />
                  </label>
                  <label>
                    {t('Support phone', 'संपर्क फ़ोन')}
                    <input
                      name="socialPhone"
                      pattern="[6-9][0-9]{9}"
                      defaultValue={s?.social?.phone}
                    />
                  </label>
                  <label>
                    {t('Support email', 'संपर्क ईमेल')}
                    <input
                      name="socialEmail"
                      type="email"
                      defaultValue={s?.social?.email}
                    />
                  </label>
                  <label>
                    {t('City', 'शहर')}
                    <input name="socialCity" defaultValue={s?.social?.city} />
                  </label>
                  <label>
                    {t('Short brand story', 'संक्षिप्त ब्रांड परिचय')}
                    <input
                      name="socialStory"
                      maxLength={500}
                      defaultValue={s?.social?.story}
                    />
                  </label>
                </details>
                <button className="prime">
                  {t('Save settings', 'सेटिंग सेव करें')}
                </button>
              </form>
              <section className="box">
                <h2>{t('Online payments', 'ऑनलाइन भुगतान')}</h2>
                <p>
                  {t(
                    'Use this shop’s Razorpay account. Secret values are encrypted and never displayed after saving.',
                    'इस दुकान का Razorpay खाता उपयोग करें। गुप्त जानकारी एन्क्रिप्ट होती है और सेव होने के बाद नहीं दिखाई जाती।',
                  )}
                </p>
                {data.key && (
                  <>
                    <span className="badge">
                      {t('Keys saved', 'कुंजियाँ सेव हैं')}
                    </span>
                    <p>
                      {t(
                        'Webhook for payment.captured and refund.processed',
                        'payment.captured और refund.processed का वेबहुक',
                      )}
                    </p>
                    <code>
                      {api + '/v1/webhooks/website/' + org + '/' + data.key}
                    </code>
                    <Copy
                      text={
                        api + '/v1/webhooks/website/' + org + '/' + data.key
                      }
                    />
                  </>
                )}
                <form
                  autoComplete="off"
                  onSubmit={(e) => {
                    e.preventDefault();
                    const g = fields(e.currentTarget);
                    if (
                      data.key &&
                      !confirm(
                        t(
                          'Rotate these keys and update the webhook?',
                          'कुंजियाँ बदलें और वेबहुक अपडेट करें?',
                        ),
                      )
                    )
                      return;
                    void run({
                      action: 'keys',
                      merchant: {
                        keyId: g('keyId'),
                        keySecret: g('keySecret'),
                        webhookSecret: g('webhookSecret'),
                      },
                    });
                    e.currentTarget.reset();
                  }}
                >
                  <label>
                    Razorpay Key ID
                    <input name="keyId" required />
                  </label>
                  <label>
                    Key secret
                    <input
                      autoComplete="new-password"
                      name="keySecret"
                      type="password"
                      minLength={12}
                      required
                    />
                  </label>
                  <label>
                    Webhook secret
                    <input
                      name="webhookSecret"
                      type="password"
                      autoComplete="new-password"
                      minLength={16}
                      required
                    />
                  </label>
                  <button>
                    {data.key
                      ? t('Replace keys', 'कुंजियाँ बदलें')
                      : t('Save keys', 'कुंजियाँ सेव करें')}
                  </button>
                </form>
              </section>
            </div>
          )}
          {settings === 'domains' && (
            <div className="cols">
              <section className="box">
                <h2>{t('Your domains', 'आपके डोमेन')}</h2>
                {data.hosts.map((h) => (
                  <article key={h.id}>
                    <div className="line">
                      <b>{h.hostname}</b>
                      <span className="badge">{label[h.state]}</span>
                    </div>
                    {!h.managed && (
                      <>
                        <div className="tools">
                          {['waiting', 'verified', 'ssl', 'live'].map((k) => (
                            <small key={k}>
                              {k === h.state ? '● ' : ''}
                              {label[k]}
                            </small>
                          ))}
                        </div>
                        {h.expected?.map((r) => (
                          <div key={r.domain + r.value}>
                            <small>
                              {r.type} · {r.domain}
                            </small>
                            <code>{r.value}</code>
                            <Copy text={r.value} />
                          </div>
                        ))}
                        <div className="tools">
                          <button
                            onClick={() =>
                              void run({ action: 'check', id: h.id })
                            }
                          >
                            {t('Check now', 'अभी जाँचें')}
                          </button>
                          <button
                            onClick={() =>
                              void run({ action: 'help', id: h.id })
                            }
                          >
                            {t('I need help', 'सहायता चाहिए')}
                          </button>
                          <button
                            onClick={() => {
                              if (
                                confirm(
                                  t('Disconnect ', 'हटाएँ ') + h.hostname + '?',
                                )
                              )
                                void run({ action: 'remove', id: h.id });
                            }}
                          >
                            {t('Disconnect', 'हटाएँ')}
                          </button>
                        </div>
                      </>
                    )}
                  </article>
                ))}
              </section>
              <section className="box">
                <h2>{t('Connect a domain', 'डोमेन जोड़ें')}</h2>
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    const g = fields(e.currentTarget);
                    void run({
                      action: 'domain',
                      host: g('host'),
                      channel: g('channel'),
                    });
                  }}
                >
                  <label>
                    {t('Domain', 'डोमेन')}
                    <input name="host" placeholder="shop.example.in" required />
                  </label>
                  <label>
                    {t('Channel', 'चैनल')}
                    <select name="channel">
                      <option value="retail">{t('Retail', 'खुदरा')}</option>
                      <option value="trade">{t('Trade', 'थोक')}</option>
                    </select>
                  </label>
                  <button className="prime">
                    {t('Get DNS records', 'DNS रिकॉर्ड देखें')}
                  </button>
                </form>
                <p>
                  {t(
                    'Add the records at your registrar, then press Check now. Never share your password. You have 48 hours before the request ends.',
                    'अपने रजिस्ट्रार पर रिकॉर्ड जोड़ें, फिर अभी जाँचें दबाएँ। पासवर्ड न दें। अनुरोध 48 घंटे तक खुला रहेगा।',
                  )}
                </p>
                {[
                  [
                    'GoDaddy',
                    t(
                      'My Products → Domain → DNS → Manage DNS → Add New Record (choose A, CNAME or TXT and paste the exact host and value above).',
                      'My Products → Domain → DNS → Manage DNS → Add New Record (ऊपर दिया A, CNAME या TXT चुनें और मान पेस्ट करें)।',
                    ),
                  ],
                  [
                    'Hostinger',
                    t(
                      'hPanel → Domains → Manage → DNS / Nameservers → Manage DNS records → add each A, CNAME and TXT record above.',
                      'hPanel → Domains → Manage → DNS / Nameservers → Manage DNS records → ऊपर दिए सभी A, CNAME और TXT रिकॉर्ड जोड़ें।',
                    ),
                  ],
                  [
                    'BigRock',
                    t(
                      'Manage Orders → List/Search Orders → your domain → DNS Management → Manage DNS → Add Record for each entry above.',
                      'Manage Orders → अपना डोमेन → DNS Management → Manage DNS → Add Record से हर रिकॉर्ड जोड़ें।',
                    ),
                  ],
                  [
                    'Namecheap',
                    t(
                      'Domain List → Manage → Advanced DNS → Host Records → Add New Record for each A, CNAME and TXT entry above.',
                      'Domain List → Manage → Advanced DNS → Host Records → Add New Record से हर A, CNAME और TXT रिकॉर्ड जोड़ें।',
                    ),
                  ],
                ].map(([registrar, guide]) => (
                  <details key={registrar}>
                    <summary>{registrar}</summary>
                    <p>{guide}</p>
                  </details>
                ))}
              </section>
            </div>
          )}
        </fieldset>
      )}
    </main>
  );
}
