'use client';

import '@fontsource-variable/inter/wght.css';
import '@fontsource-variable/noto-sans-devanagari/wght.css';
import './console.css';
import './erp-shell.css';

import { docType, siteKind } from '@mba/contracts';
import { ErpError, fromInclusive } from '@mba/erp-core';
import dynamic from 'next/dynamic';
import { useLocale } from 'next-intl';
import {
  type FormEvent,
  type ReactNode,
  useCallback,
  useEffect,
  useRef,
  useState,
} from 'react';

import { accountRequest, AccountRequestError } from './account/client';
import { SymbolIcon } from './billing/symbol';
import { BinsCard } from './erp-bins';
import { BooksTab } from './erp-books';
import { ChannelSalesCard } from './erp-channels';
import { ChatsTab } from './erp-chats';
import { ConnectionsCard } from './erp-connections';
import { CostSheetCard } from './erp-cost-sheet';
import { StockCountCard } from './erp-count';
import { ManagementTab } from './erp-dashboard';
import { type Account, FinanceTab } from './erp-finance';
import { GstTab } from './erp-gst';
import { GstRatesCard } from './erp-gst-rates';
import { SetupGuide } from './erp-guide';
import { TodayCard } from './erp-home';
import { CatalogueCard, ImportCard, WebsiteItemsCard } from './erp-import';
import { ItemLabels } from './erp-labels';
import { LoyaltyCard } from './erp-loyalty';
import {
  CommandBar,
  type Report,
  reportNames,
  setAddress,
} from './erp-navigation';
import {
  isNetworkError,
  keepPageOffline,
  loadView,
  saveView,
} from './erp-offline';
import { OpeningStockCard } from './erp-opening';
import { BreachCard, PrivacyCard } from './erp-privacy';
import { isCode, problemWords } from './erp-problems';
import { ProductionTab } from './erp-production';
import { ReportsTab } from './erp-reports';
import { RestockCard } from './erp-restock';
import { CounterTab, DayTab, PromotionsTab } from './erp-retail';
import { SalesTab } from './erp-sales';
import { SalespeopleCard, SalespersonSalesCard } from './erp-salespeople';
import { SettlementsCard } from './erp-settlements';
import { ShopConnections } from './erp-shop-links';
import { ShoppersCard } from './erp-shoppers';
import {
  PurchaseTab,
  StockTab,
  TransfersTab,
  type Vendor,
  VendorsTab,
} from './erp-stock';
import { Training } from './erp-training';
import { DocNotes, WorkspaceTab } from './erp-workspace';
import { ExpertHelp } from './expert-help';

const ProviderLab = dynamic(() =>
  import('./erp-integration-lab').then((m) => m.IntegrationLab),
);

type Unit = {
  id: string;
  code: string;
  legalName: string;
  gstin: string | null;
  gstScheme?: 'regular' | 'composition' | 'none';
  stateCode: string;
  address: string | null;
  city?: string | null;
  pin?: string | null;
  version: number;
};
type Site = {
  id: string;
  unit: string;
  code: string;
  name: string;
  kind: string;
  stateCode: string;
  city: string | null;
  active: boolean;
  policy: { negativeStock: boolean; maxManualDiscountBp: number };
  version: number;
};
type Series = {
  id: string;
  unit: string;
  docType: string;
  fiscalYear: string;
  prefix: string;
  width: number;
  nextNo: number;
};
type Lock = { unit: string; module: string; lockedThrough: string };
type Style = {
  id: string;
  code: string;
  name: string;
  hsn: string;
  brand: string | null;
  category: string | null;
  items: number;
};
type View = {
  units: Unit[];
  sites: (Site & { unitCode: string })[];
  series: Series[];
  locks: Lock[];
  vendors: Vendor[];
  accounts: Account[];
  finance: boolean;
  privacy?: { notice: string; contact: string };
  role: string;
  styles: number;
};

const TABS = [
  'dashboard',
  'team',
  'chats',
  'planning',
  'units',
  'sites',
  'series',
  'locks',
  'items',
  'vendors',
  'purchase',
  'transfers',
  'stock',
  'sales',
  'production',
  'promotions',
  'counter',
  'day',
  'finance',
  'books',
  'gst',
  'reports',
] as const;
type Tab = (typeof TABS)[number];
const COUNTER_TABS = new Set(['team', 'chats', 'counter', 'day']);
// Count cards only help while setting the shop up; elsewhere they push the
// screen the user opened below the fold.
const SETUP_TABS = new Set<string>([
  'units',
  'sites',
  'series',
  'locks',
  'items',
]);
// The side menu follows a trader's day: today, sell, buy, stock, money, setup.
const GROUPS: {
  key: 'today' | 'sell' | 'buy' | 'stock' | 'money' | 'setup';
  tabs: Tab[];
}[] = [
  { key: 'today', tabs: ['dashboard', 'team', 'chats'] },
  { key: 'sell', tabs: ['counter', 'day', 'sales', 'promotions'] },
  { key: 'buy', tabs: ['purchase', 'vendors', 'planning'] },
  { key: 'stock', tabs: ['items', 'stock', 'transfers', 'production'] },
  { key: 'money', tabs: ['finance', 'books', 'gst', 'reports'] },
  { key: 'setup', tabs: ['units', 'sites', 'series', 'locks'] },
];
const rupees = (v: string) => Math.round(Number(v || 0) * 100);
const fy = (d = new Date()) => {
  const y = d.getMonth() < 3 ? d.getFullYear() - 1 : d.getFullYear();
  return `${y}-${String((y + 1) % 100).padStart(2, '0')}`;
};
const split = (v: string) =>
  v
    .split(',')
    .map((x) => x.trim())
    .filter(Boolean);

const todayIst = () =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(
    new Date(),
  );

function SchemePick({
  bi,
  value,
}: {
  bi: (en: string, hi: string) => string;
  value: string;
}) {
  return (
    <Labelled label={bi('GST registration', 'GST पंजीकरण')}>
      <select name="gstScheme" defaultValue={value}>
        <option value="regular">
          {bi(
            'Regular (charges GST, needs GSTIN)',
            'नियमित (GST लेता है, GSTIN चाहिए)',
          )}
        </option>
        <option value="composition">
          {bi(
            'Composition scheme (no GST on bills)',
            'कंपोज़िशन योजना (बिल पर GST नहीं)',
          )}
        </option>
        <option value="none">
          {bi('Not registered for GST', 'GST में पंजीकृत नहीं')}
        </option>
      </select>
    </Labelled>
  );
}

function Labelled({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label>
      <span>{label}</span>
      {children}
    </label>
  );
}

export function ErpSetup({ org }: { org: string }) {
  const hi = useLocale() === 'hi';
  const [showLab, setShowLab] = useState(false);
  const bi = (en: string, h: string) => (hi ? h : en);
  const schemeName = (k: string) =>
    k === 'composition'
      ? bi('Composition', 'कंपोज़िशन')
      : k === 'none'
        ? bi('No GST', 'GST नहीं')
        : bi('Charges GST', 'GST लेता है');
  const [v, setView] = useState<View>(),
    [tab, go] = useState<(typeof TABS)[number]>('units'),
    [notice, say] = useState(''),
    [locked, lock] = useState(false),
    [busy, wait] = useState(false),
    [offline, setOffline] = useState(false),
    [styles, setStyles] = useState<Style[]>([]),
    [moreStyles, setMoreStyles] = useState(false),
    [docs, setDocs] = useState<{
      po: never[];
      grc: never[];
      transfer: never[];
    }>({ po: [], grc: [], transfer: [] });

  const call = useCallback(
    (body: Record<string, unknown>) =>
      accountRequest(`/api/me/erp/${encodeURIComponent(org)}`, 'POST', body),
    [org],
  );
  const provisioned = useRef(false);
  const refresh = useCallback(async (): Promise<void> => {
    try {
      const data = (await call({ action: 'view' })) as Omit<View, 'sites'> & {
        sites: Site[];
      };
      setOffline(false);
      // What a counter needs to open this page again with no internet.
      void saveView(org, {
        ...data,
        series: [],
        locks: [],
        vendors: [],
        accounts: [],
      }).catch(() => undefined);
      // One book: a shop with seller details on its bills gets its company
      // and store made once, instead of typing them again here.
      if (
        !data.units.length &&
        (data.role === 'owner' || data.role === 'admin') &&
        !provisioned.current
      ) {
        provisioned.current = true;
        const made = (await call({ action: 'provision' }).catch(
          () => null,
        )) as { status?: string } | null;
        if (made?.status === 'created') return refresh();
      }
      const unitCodes = new Map(data.units.map((u) => [u.id, u.code]));
      setView({
        ...data,
        sites: data.sites.map((s) => ({
          ...s,
          unitCode: unitCodes.get(s.unit) ?? s.unit,
        })),
      });
      const first = (await call({ action: 'styles', q: '' })) as {
        styles: Style[];
        hasMore?: boolean;
      };
      setStyles(first.styles);
      setMoreStyles(Boolean(first.hasMore));
    } catch (e) {
      if (e instanceof AccountRequestError && e.status === 402) lock(true);
      else if (isNetworkError(e)) {
        // No internet: open the billing counter from this device's copy.
        const saved = await loadView<Omit<View, 'sites'> & { sites: Site[] }>(
          org,
        ).catch(() => undefined);
        if (!saved) return say('LOAD_FAILED');
        const unitCodes = new Map(saved.units.map((u) => [u.id, u.code]));
        setOffline(true);
        setView({
          ...saved,
          sites: saved.sites.map((s) => ({
            ...s,
            unitCode: unitCodes.get(s.unit) ?? s.unit,
          })),
        });
      } else say(e instanceof AccountRequestError ? e.code : 'LOAD_FAILED');
    }
  }, [call, org]);
  useEffect(() => {
    void refresh();
  }, [refresh]);
  // Each screen may load more build files; keep them too.
  useEffect(() => {
    void keepPageOffline();
  }, [tab]);
  // Back online: load everything again.
  useEffect(() => {
    if (!offline) return;
    const up = () => void refresh();
    window.addEventListener('online', up);
    return () => window.removeEventListener('online', up);
  }, [offline, refresh]);
  const role = v?.role;
  const manages = role === 'owner' || role === 'admin';
  const tabs = offline
    ? TABS.filter((t) => t === 'counter')
    : manages
      ? TABS
      : TABS.filter((t) => COUNTER_TABS.has(t));
  const [revision, remount] = useState(0);
  // How many team posts wait for this person, shown on the Team tab and
  // checked again every minute and on each change of tab.
  const [unread, setUnread] = useState(0);
  useEffect(() => {
    if (!role || offline) return;
    let live = true;
    const check = () =>
      call({ action: 'workspaceUnread' })
        .then((r) => live && setUnread((r as { unread: number }).unread))
        .catch(() => {});
    void check();
    const timer = setInterval(() => void check(), 60000);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, [call, role, offline, tab]);
  useEffect(() => {
    if (!role) return;
    function restore() {
      const requested = new URLSearchParams(location.search).get('tab');
      const allowed = TABS.find(
        (t) => t === requested && (manages || COUNTER_TABS.has(t)),
      );
      go(
        offline ? 'counter' : (allowed ?? (manages ? 'dashboard' : 'counter')),
      );
      remount((n) => n + 1);
    }
    restore();
    window.addEventListener('popstate', restore);
    return () => window.removeEventListener('popstate', restore);
  }, [role, manages, offline]);
  // Jump to the existing review form after React mounts the requested tab.
  const destination = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (!destination.current) return;
    const heading = document.getElementById(destination.current);
    destination.current = undefined;
    if (heading) {
      heading.tabIndex = -1;
      heading.focus({ preventScroll: true });
      heading.scrollIntoView({ block: 'start' });
    }
  }, [tab]);
  function navigate(next: Tab, report?: Report) {
    if (!tabs.includes(next) || (!report && next === tab)) return;
    setAddress(next, { report }, true);
    go(next);
    say('');
    remount((n) => n + 1);
  }
  const loadDocs = useCallback(async () => {
    const get = async (kind: string) =>
      ((await call({ action: 'documents', kind })) as { documents: never[] })
        .documents;
    try {
      setDocs({
        po: await get('po'),
        grc: await get('grc'),
        transfer: await get('transfer'),
      });
    } catch {
      /* paywall or network: the main view shows the reason */
    }
  }, [call]);
  useEffect(() => {
    if (tab === 'purchase' || tab === 'transfers') void loadDocs();
  }, [tab, loadDocs]);

  async function send(body: Record<string, unknown>, ok: string) {
    wait(true);
    say('');
    try {
      await call(body);
      say(ok);
      await refresh();
      return true;
    } catch (e) {
      say(e instanceof AccountRequestError ? e.code : 'SAVE_FAILED');
      return false;
    } finally {
      wait(false);
    }
  }
  const form = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    return {
      get: (n: string) => String(data.get(n) ?? '').trim(),
      el: e.currentTarget,
    };
  };

  if (!org)
    return (
      <main className="nej standalone">
        <p>
          {bi('Open ERP from your shop page.', 'अपनी दुकान के पेज से ERP खोलें।')}
        </p>
        <a href="/orgs">{bi('My shop', 'मेरी दुकान')}</a>
      </main>
    );
  if (locked)
    return (
      <main className="nej standalone">
        <section className="nejCard">
          <small>{bi('Retail ERP', 'रिटेल ERP')}</small>
          <h1>
            {bi(
              'Your free ERP trial has ended',
              'आपका फ्री ERP ट्रायल खत्म हो गया है',
            )}
          </h1>
          <p>
            {bi(
              'Your ERP data is safe. Choose a plan to keep using it: ₹10,000/month alone, or ₹12,000/month with AI labels, billing and stock.',
              'आपका ERP डेटा सुरक्षित है। इसे इस्तेमाल करते रहने के लिए प्लान चुनें: अकेले ₹10,000/माह, या AI लेबल, बिलिंग व स्टॉक के साथ ₹12,000/माह।',
            )}
          </p>
          <a className="primary" href="/plans">
            {bi('See plans', 'प्लान देखें')}
          </a>
        </section>
      </main>
    );
  if (!v)
    return (
      <main className="nej standalone">
        <div className="nejSkeleton" />
        {notice && <p role="alert">{notice}</p>}
      </main>
    );

  const unitName = (id: string) =>
    v.units.find((u) => u.id === id)?.code ?? '—';
  const tabName: Record<(typeof TABS)[number], string> = {
    planning: bi('Purchase planning', 'खरीद योजना'),
    dashboard: bi('Dashboard', 'डैशबोर्ड'),
    team: bi('Team', 'टीम'),
    chats: bi('WhatsApp chats', 'WhatsApp चैट'),
    units: bi('Legal entities', 'कानूनी इकाइयाँ'),
    sites: bi('Stores & warehouses', 'स्टोर व गोदाम'),
    series: bi('Document numbers', 'दस्तावेज़ नंबर'),
    locks: bi('Period locks', 'पीरियड लॉक'),
    items: bi('Items', 'आइटम'),
    vendors: bi('Vendors', 'वेंडर'),
    purchase: bi('Purchasing', 'खरीद'),
    transfers: bi('Transfers', 'ट्रांसफ़र'),
    stock: bi('Stock', 'स्टॉक'),
    sales: bi('Sales & distribution', 'बिक्री व वितरण'),
    production: bi('Production', 'उत्पादन'),
    promotions: bi('Offers and points', 'ऑफ़र व पॉइंट'),
    counter: bi('Billing counter', 'बिलिंग काउंटर'),
    day: bi('Store day', 'स्टोर का दिन'),
    finance: bi('Finance', 'फ़ाइनेंस'),
    books: bi('Bank & year end', 'बैंक व वर्षांत'),
    gst: bi('GST returns', 'GST रिटर्न'),
    reports: bi('Reports', 'रिपोर्ट'),
  };
  // Plain words for store types; the trade term stays in brackets.
  const kindName: Record<(typeof siteKind.options)[number], string> = {
    head_office: bi('Head office', 'मुख्य कार्यालय'),
    warehouse: bi('Warehouse', 'गोदाम'),
    distribution_center: bi('Distribution centre', 'वितरण केंद्र'),
    store_coco: bi('Own store (COCO)', 'अपना स्टोर (COCO)'),
    store_fofo: bi(
      'Franchise store, in your books (FOFO)',
      'फ़्रैंचाइज़ स्टोर, आपके खाते में (FOFO)',
    ),
    shop_in_shop: bi('Counter in a department store', 'डिपार्टमेंट स्टोर में काउंटर'),
    unmanaged: bi(
      'Franchise store, not in your books',
      'फ़्रैंचाइज़ स्टोर, आपके खाते से बाहर',
    ),
  };
  const groupName = {
    today: bi('Today', 'आज'),
    sell: bi('Sell', 'बिक्री'),
    buy: bi('Buy', 'खरीद'),
    stock: bi('Stock', 'स्टॉक'),
    money: bi('Money', 'पैसा'),
    setup: bi('Setup', 'सेटअप'),
  };
  const entries = [
    ...tabs.map((t) => ({ tab: t, label: tabName[t] })),
    ...(manages
      ? Object.entries(reportNames(bi)).map(([key, label]) => ({
          tab: 'reports' as const,
          report: key as Report,
          label,
        }))
      : []),
  ];

  return (
    <main className="nej erpShell" aria-busy={busy}>
      <header className="erpTop">
        <span className="erpTitle">
          <small>{bi('Retail ERP', 'रिटेल ERP')}</small>
          <strong>{tabName[tab]}</strong>
        </span>
        <div>
          <CommandBar entries={entries} bi={bi} open={navigate} />
          <a href="/orgs">{bi('My shop', 'मेरी दुकान')}</a>
        </div>
      </header>
      <nav className="erpSide" aria-label={bi('ERP screens', 'ERP स्क्रीन')}>
        {GROUPS.map((group) => {
          const shown = group.tabs.filter((t) => tabs.includes(t));
          if (!shown.length) return null;
          return (
            <div
              key={group.key}
              role="group"
              aria-labelledby={`erp-group-${group.key}`}
            >
              <span id={`erp-group-${group.key}`} className="erpGroup">
                <SymbolIcon
                  size={15}
                  name={
                    (
                      {
                        today: 'history',
                        sell: 'counter',
                        buy: 'cart',
                        stock: 'orders',
                        money: 'methods',
                        setup: 'settings',
                      } as const
                    )[group.key]
                  }
                />
                {groupName[group.key]}
              </span>
              {shown.map((name) => (
                <button
                  key={name}
                  aria-pressed={tab === name}
                  onClick={() => navigate(name)}
                >
                  {tabName[name]}
                  {name === 'team' && unread > 0 && tab !== 'team' && (
                    <span className="erpTabCount">
                      {' '}
                      {bi(`${unread} new`, `${unread} नए`)}
                    </span>
                  )}
                </button>
              ))}
            </div>
          );
        })}
      </nav>
      <div className="erpMain">
        <div className="nejNotice" role="status">
          {isCode(notice) ? problemWords(notice, bi) : notice}
        </div>
        {offline && (
          <p className="erpWarn" role="alert">
            {bi(
              'No internet. The billing counter works from this device; other screens open when the internet is back.',
              'इंटरनेट नहीं है। बिलिंग काउंटर इस डिवाइस से चलता है; बाकी स्क्रीन इंटरनेट आने पर खुलेंगी।',
            )}
          </p>
        )}
        <Training
          org={org}
          key={'help-' + tab}
          tab={tab}
          allowed={tabs}
          names={tabName}
          hi={bi('en', 'hi') === 'hi'}
        />
        {manages && !offline && tab === 'dashboard' && (
          <SetupGuide
            bi={bi}
            call={call}
            open={(t) => navigate(t as Tab)}
            stamp={v}
          />
        )}
        {manages && !offline && tab === 'dashboard' && (
          <ShopConnections
            owner={role === 'owner'}
            key={`connections-${org}`}
            bi={bi}
            call={call}
            shop={org}
            open={(next, heading) => {
              destination.current = heading;
              navigate(next);
            }}
          />
        )}
        {SETUP_TABS.has(tab) && (
          <div className="nejStats">
            {[
              [tabName.units, v.units.length],
              [tabName.sites, v.sites.length],
              [bi('Styles', 'स्टाइल'), v.styles],
              [tabName.series, v.series.length],
            ].map(([k, n]) => (
              <div key={String(k)}>
                <span>{k}</span>
                <strong>{n}</strong>
              </div>
            ))}
          </div>
        )}
        <fieldset key={org} disabled={busy}>
          {manages && tab === 'dashboard' && (
            <TodayCard
              key={`today-${revision}`}
              bi={bi}
              call={call}
              open={(t) => navigate(t as Tab)}
            />
          )}
          {manages && tab === 'dashboard' && (
            <ManagementTab
              key={revision}
              bi={bi}
              units={v.units}
              sites={v.sites}
              call={call}
            />
          )}
          {tab === 'team' && (
            <WorkspaceTab
              key={revision}
              bi={bi}
              call={call}
              backOffice={role !== 'manager' && role !== 'member'}
            />
          )}
          {tab === 'chats' && <ChatsTab key={org} bi={bi} call={call} />}
          {manages && tab === 'planning' && (
            <RestockCard bi={bi} sites={v.sites} call={call} />
          )}
          {manages && tab === 'units' && (
            <div className="nejGrid">
              <section className="nejCard">
                <h3>{tabName.units}</h3>
                <p>
                  {bi(
                    'One per GSTIN. Code and GSTIN cannot change after creation. A shop not registered for GST, or on the composition scheme, prints a bill of supply with no GST.',
                    'हर GSTIN के लिए एक। बनने के बाद कोड और GSTIN नहीं बदलते। GST में पंजीकृत न हो या कंपोज़िशन योजना में हो, तो बिना GST का बिल ऑफ़ सप्लाई छपता है।',
                  )}
                </p>
                <div className="nejList">
                  {v.units.map((u) => (
                    <div className="erpRow" key={u.id}>
                      <b>{u.code}</b>
                      <span>{u.legalName}</span>
                      <span>{u.gstin ?? bi('No GSTIN', 'GSTIN नहीं')}</span>
                      <span>{schemeName(u.gstScheme ?? 'regular')}</span>
                      <span>
                        {bi('State', 'राज्य')} {u.stateCode}
                      </span>
                      <details>
                        <summary>
                          {u.pin
                            ? `${u.city ?? ''} ${u.pin}`
                            : bi('Add e-invoice address', 'ई-इनवॉइस पता जोड़ें')}
                        </summary>
                        <form
                          aria-label={bi('E-invoice address', 'ई-इनवॉइस पता')}
                          onSubmit={(e) => {
                            const { get } = form(e);
                            void send(
                              {
                                action: 'unit',
                                id: u.id,
                                version: u.version,
                                code: u.code,
                                legalName: u.legalName,
                                ...(u.gstin
                                  ? { gstin: u.gstin }
                                  : { stateCode: u.stateCode }),
                                ...(get('address')
                                  ? { address: get('address') }
                                  : {}),
                                ...(get('city') ? { city: get('city') } : {}),
                                ...(get('pin') ? { pin: get('pin') } : {}),
                              },
                              bi('Address saved', 'पता सहेजा गया'),
                            );
                          }}
                        >
                          <Labelled label={bi('Address', 'पता')}>
                            <input
                              name="address"
                              maxLength={300}
                              defaultValue={u.address ?? ''}
                            />
                          </Labelled>
                          <Labelled label={bi('Town or city', 'शहर')}>
                            <input
                              name="city"
                              minLength={3}
                              maxLength={50}
                              defaultValue={u.city ?? ''}
                            />
                          </Labelled>
                          <Labelled label={bi('PIN code', 'पिन कोड')}>
                            <input
                              name="pin"
                              pattern="[1-9][0-9]{5}"
                              maxLength={6}
                              inputMode="numeric"
                              defaultValue={u.pin ?? ''}
                            />
                          </Labelled>
                          <button>{bi('Save address', 'पता सहेजें')}</button>
                        </form>
                      </details>
                      <details>
                        <summary>
                          {bi('GST registration', 'GST पंजीकरण')}
                        </summary>
                        <form
                          aria-label={bi('GST registration', 'GST पंजीकरण')}
                          onSubmit={(e) => {
                            const { get } = form(e);
                            void send(
                              {
                                action: 'unit',
                                id: u.id,
                                version: u.version,
                                code: u.code,
                                legalName: u.legalName,
                                ...(u.gstin
                                  ? { gstin: u.gstin }
                                  : { stateCode: u.stateCode }),
                                ...(u.address ? { address: u.address } : {}),
                                ...(u.city ? { city: u.city } : {}),
                                ...(u.pin ? { pin: u.pin } : {}),
                                gstScheme: get('gstScheme'),
                              },
                              bi(
                                'GST registration saved',
                                'GST पंजीकरण सहेजा गया',
                              ),
                            );
                          }}
                        >
                          <SchemePick
                            bi={bi}
                            value={u.gstScheme ?? 'regular'}
                          />
                          <button>{bi('Save', 'सहेजें')}</button>
                        </form>
                      </details>
                    </div>
                  ))}
                </div>
              </section>
              <form
                className="nejCard"
                onSubmit={(e) => {
                  const { get, el } = form(e);
                  void send(
                    {
                      action: 'unit',
                      code: get('code'),
                      legalName: get('legalName'),
                      ...(get('gstin')
                        ? { gstin: get('gstin') }
                        : { stateCode: get('stateCode') }),
                      ...(get('address') ? { address: get('address') } : {}),
                      ...(get('city') ? { city: get('city') } : {}),
                      ...(get('pin') ? { pin: get('pin') } : {}),
                      gstScheme: get('gstScheme'),
                    },
                    bi('Legal entity saved', 'इकाई सहेजी गई'),
                  ).then((ok) => ok && el.reset());
                }}
              >
                <h3>{bi('Add legal entity', 'इकाई जोड़ें')}</h3>
                <Labelled label={bi('Code (e.g. MH)', 'कोड (जैसे MH)')}>
                  <input name="code" required maxLength={12} />
                </Labelled>
                <Labelled label={bi('Legal name', 'कानूनी नाम')}>
                  <input name="legalName" required maxLength={100} />
                </Labelled>
                <Labelled label="GSTIN">
                  <input
                    name="gstin"
                    maxLength={15}
                    placeholder="27AAPFU0939F1ZV"
                  />
                </Labelled>
                <Labelled
                  label={bi(
                    'State code (only if no GSTIN)',
                    'राज्य कोड (GSTIN न हो तब)',
                  )}
                >
                  <input name="stateCode" maxLength={2} inputMode="numeric" />
                </Labelled>
                <SchemePick bi={bi} value="regular" />
                <Labelled label={bi('Address', 'पता')}>
                  <input name="address" maxLength={300} />
                </Labelled>
                <Labelled label={bi('Town or city', 'शहर')}>
                  <input name="city" minLength={3} maxLength={50} />
                </Labelled>
                <Labelled label={bi('PIN code', 'पिन कोड')}>
                  <input
                    name="pin"
                    pattern="[1-9][0-9]{5}"
                    maxLength={6}
                    inputMode="numeric"
                  />
                </Labelled>
                <button className="primary">{bi('Save', 'सहेजें')}</button>
              </form>
              <GstRatesCard bi={bi} call={call} today={todayIst()} />
            </div>
          )}

          {tab === 'sites' && (
            <div className="nejGrid">
              <section className="nejCard">
                <h3>{tabName.sites}</h3>
                <div className="nejList">
                  {v.sites.map((s) => (
                    <div className="erpRow" key={s.id}>
                      <b>{s.code}</b>
                      <span>{s.name}</span>
                      <span>
                        {kindName[s.kind as keyof typeof kindName] ?? s.kind}
                      </span>
                      <span>
                        {unitName(s.unit)} · {s.city ?? s.stateCode}
                      </span>
                    </div>
                  ))}
                </div>
              </section>
              <form
                className="nejCard"
                onSubmit={(e) => {
                  const { get, el } = form(e);
                  void send(
                    {
                      action: 'site',
                      unit: get('unit'),
                      code: get('code'),
                      name: get('name'),
                      kind: get('kind'),
                      stateCode: get('stateCode'),
                      ...(get('city') ? { city: get('city') } : {}),
                      policy: {
                        negativeStock: get('negativeStock') === 'on',
                        maxManualDiscountBp: Math.round(
                          Number(get('discount') || 0) * 100,
                        ),
                        roundTo: get('roundTo') === 'on' ? 'rupee' : 'paise',
                        dayEndRequired: get('dayEnd') === 'on',
                        paymentModes: [
                          'cash',
                          'card',
                          'upi',
                          'gift_voucher',
                          'wallet',
                          'credit',
                        ].filter((m) => get('mode_' + m) === 'on'),
                        pettyCashHeads: split(get('petty')).slice(0, 30),
                      },
                    },
                    bi('Site saved', 'साइट सहेजी गई'),
                  ).then((ok) => ok && el.reset());
                }}
              >
                <h3>{bi('Add store or warehouse', 'स्टोर या गोदाम जोड़ें')}</h3>
                <Labelled label={tabName.units}>
                  <select name="unit" required>
                    {v.units.map((u) => (
                      <option key={u.id} value={u.id}>
                        {u.code} · {u.legalName}
                      </option>
                    ))}
                  </select>
                </Labelled>
                <Labelled label={bi('Code', 'कोड')}>
                  <input name="code" required maxLength={12} />
                </Labelled>
                <Labelled label={bi('Name', 'नाम')}>
                  <input name="name" required maxLength={80} />
                </Labelled>
                <Labelled label={bi('Type', 'प्रकार')}>
                  <select name="kind">
                    {siteKind.options.map((k) => (
                      <option key={k} value={k}>
                        {kindName[k]}
                      </option>
                    ))}
                  </select>
                </Labelled>
                <Labelled label={bi('State code', 'राज्य कोड')}>
                  <input
                    name="stateCode"
                    required
                    maxLength={2}
                    inputMode="numeric"
                  />
                </Labelled>
                <Labelled label={bi('City', 'शहर')}>
                  <input name="city" maxLength={60} />
                </Labelled>
                <Labelled
                  label={bi(
                    'Max manual discount at counter (%)',
                    'काउंटर पर अधिकतम छूट (%)',
                  )}
                >
                  <input
                    name="discount"
                    type="number"
                    min={0}
                    max={100}
                    step="0.5"
                    defaultValue={0}
                  />
                </Labelled>
                <label>
                  <input name="negativeStock" type="checkbox" />{' '}
                  {bi(
                    'Allow billing below zero stock',
                    'शून्य से कम स्टॉक पर बिलिंग की अनुमति',
                  )}
                </label>
                <label>
                  <input name="roundTo" type="checkbox" defaultChecked />{' '}
                  {bi('Round bills to the rupee', 'बिल को रुपये में राउंड करें')}
                </label>
                <label>
                  <input name="dayEnd" type="checkbox" defaultChecked />{' '}
                  {bi(
                    'Billing needs an open day (day-end cash count)',
                    'बिलिंग के लिए दिन खुला होना ज़रूरी (दिन-अंत नकद गिनती)',
                  )}
                </label>
                <fieldset className="posChecks">
                  <legend>
                    {bi(
                      'Payment modes at the counter',
                      'काउंटर पर भुगतान के तरीके',
                    )}
                  </legend>
                  {(
                    [
                      ['cash', 'Cash', 'नकद', true],
                      ['card', 'Card', 'कार्ड', true],
                      ['upi', 'UPI', 'UPI', true],
                      ['gift_voucher', 'Gift voucher', 'गिफ़्ट वाउचर', false],
                      ['wallet', 'Wallet', 'वॉलेट', false],
                      ['credit', 'On account', 'उधार', false],
                    ] as const
                  ).map(([m, en, h, on]) => (
                    <label key={m}>
                      <input
                        name={'mode_' + m}
                        type="checkbox"
                        defaultChecked={on}
                      />{' '}
                      {bi(en, h)}
                    </label>
                  ))}
                </fieldset>
                <Labelled
                  label={bi(
                    'Petty cash heads, comma separated (blank = any)',
                    'छोटे खर्च के मद, कॉमा से अलग (खाली = कोई भी)',
                  )}
                >
                  <input name="petty" maxLength={600} />
                </Labelled>
                <button className="primary" disabled={!v.units.length}>
                  {bi('Save', 'सहेजें')}
                </button>
              </form>
              {manages && <SalespeopleCard bi={bi} call={call} />}
              {manages && <ConnectionsCard bi={bi} call={call} />}
              {manages && (
                <ChannelSalesCard bi={bi} call={call} sites={v.sites} />
              )}
            </div>
          )}

          {tab === 'series' && (
            <SeriesTab v={v} bi={bi} send={send} unitName={unitName} />
          )}

          {tab === 'locks' && (
            <div className="nejGrid">
              <section className="nejCard">
                <h3>{tabName.locks}</h3>
                <p>
                  {bi(
                    'Nothing dated on or before the lock date can be posted. Only the owner can reopen.',
                    'लॉक तारीख तक की कोई एंट्री पोस्ट नहीं होगी। केवल मालिक दोबारा खोल सकते हैं।',
                  )}
                </p>
                <div className="nejList">
                  {v.locks.map((l) => (
                    <div className="erpRow" key={l.unit + l.module}>
                      <b>{unitName(l.unit)}</b>
                      <span>{l.module}</span>
                      <span>{l.lockedThrough}</span>
                    </div>
                  ))}
                </div>
              </section>
              <form
                className="nejCard"
                onSubmit={(e) => {
                  const { get } = form(e);
                  void send(
                    {
                      action: 'lock',
                      unit: get('unit'),
                      module: get('module'),
                      lockedThrough: get('date'),
                    },
                    bi('Lock saved', 'लॉक सहेजा गया'),
                  );
                }}
              >
                <h3>{bi('Close a period', 'पीरियड बंद करें')}</h3>
                <Labelled label={tabName.units}>
                  <select name="unit" required>
                    {v.units.map((u) => (
                      <option key={u.id} value={u.id}>
                        {u.code}
                      </option>
                    ))}
                  </select>
                </Labelled>
                <Labelled label={bi('Module', 'मॉड्यूल')}>
                  <select name="module">
                    <option value="inventory">
                      {bi('Inventory', 'इन्वेंटरी')}
                    </option>
                    <option value="finance">{bi('Finance', 'फ़ाइनेंस')}</option>
                  </select>
                </Labelled>
                <Labelled label={bi('Locked through', 'इस तारीख तक लॉक')}>
                  <input name="date" type="date" required />
                </Labelled>
                <button className="primary" disabled={!v.units.length}>
                  {bi('Save', 'सहेजें')}
                </button>
              </form>
            </div>
          )}

          {tab === 'items' && (
            <ItemsTab
              bi={bi}
              first={styles}
              more={moreStyles}
              send={send}
              call={call}
              refresh={refresh}
            />
          )}
          {tab === 'vendors' && (
            <VendorsTab
              bi={bi}
              vendors={v.vendors}
              send={send}
              call={call}
              styles={styles}
            />
          )}
          {tab === 'purchase' && (
            <PurchaseTab
              org={org}
              bi={bi}
              units={v.units}
              sites={v.sites}
              vendors={v.vendors}
              send={send}
              call={call}
              pos={docs.po}
              grcs={docs.grc}
              reload={() => void loadDocs()}
            />
          )}
          {tab === 'transfers' && (
            <TransfersTab
              bi={bi}
              units={v.units}
              sites={v.sites}
              send={send}
              call={call}
              transfers={docs.transfer}
              reload={() => void loadDocs()}
            />
          )}
          {tab === 'stock' && (
            <SectionLinks
              bi={bi}
              panels={{
                ledger: [
                  bi('Book & movements', 'स्टॉक और मूवमेंट'),
                  <StockTab bi={bi} sites={v.sites} call={call} />,
                ],
                opening: [
                  bi('Opening stock', 'ओपनिंग स्टॉक'),
                  <OpeningStockCard bi={bi} sites={v.sites} call={call} />,
                ],
                count: [
                  bi('Count pieces', 'गिनती'),
                  <StockCountCard bi={bi} sites={v.sites} call={call} />,
                ],
                bins: [
                  bi('Bin locations', 'बिन की जगह'),
                  <BinsCard bi={bi} sites={v.sites} call={call} />,
                ],
              }}
            />
          )}
          {tab === 'sales' && (
            <SalesTab
              bi={bi}
              units={v.units}
              sites={v.sites}
              accounts={v.accounts}
              call={call}
            />
          )}
          {tab === 'production' && (
            <>
              <ProductionTab
                bi={bi}
                units={v.units}
                sites={v.sites}
                vendors={v.vendors}
                call={call}
              />
              <CostSheetCard bi={bi} call={call} />
            </>
          )}
          {tab === 'books' && (
            <>
              <BooksTab
                bi={bi}
                units={v.units}
                accounts={v.accounts}
                role={v.role}
                call={call}
              />
              {v.finance && (
                <SettlementsCard
                  bi={bi}
                  sites={v.sites}
                  accounts={v.accounts}
                  call={call}
                />
              )}
            </>
          )}
          {tab === 'reports' && (
            <SectionLinks
              bi={bi}
              panels={{
                summary: [
                  bi('Sales & stock', 'बिक्री और स्टॉक'),
                  <ReportsTab
                    key={revision}
                    bi={bi}
                    units={v.units}
                    sites={v.sites}
                    call={call}
                  />,
                ],
                restock: [
                  bi('Reorder', 'फिर खरीदें'),
                  <RestockCard bi={bi} sites={v.sites} call={call} />,
                ],
                customers: [
                  bi('Customers', 'ग्राहक'),
                  <ShoppersCard bi={bi} sites={v.sites} call={call} />,
                ],
                teamSales: [
                  bi('Staff sales', 'कर्मचारी बिक्री'),
                  <SalespersonSalesCard bi={bi} sites={v.sites} call={call} />,
                ],
                ...(manages
                  ? {
                      privacy: [
                        bi('Privacy', 'प्राइवेसी'),
                        <>
                          <PrivacyCard bi={bi} call={call} />
                          <BreachCard bi={bi} call={call} />
                        </>,
                      ],
                      providers: [
                        bi('Provider tests', 'प्रदाता जाँच'),
                        <details
                          className="nejCard"
                          open={showLab}
                          onToggle={(e) => setShowLab(e.currentTarget.open)}
                        >
                          <summary>
                            {bi('Provider sandbox', 'प्रदाता सैंडबॉक्स')}
                          </summary>
                          {showLab && <ProviderLab hi={hi} />}
                        </details>,
                      ],
                    }
                  : {}),
              }}
            />
          )}
          {tab === 'gst' && <GstTab bi={bi} units={v.units} call={call} />}
          {tab === 'promotions' && (
            <>
              <PromotionsTab
                bi={bi}
                sites={v.sites}
                styles={styles}
                call={call}
              />
              <LoyaltyCard bi={bi} call={call} />
            </>
          )}
          {tab === 'counter' && (
            <CounterTab
              bi={bi}
              sites={v.sites}
              call={call}
              canTest={manages}
              privacy={v.privacy}
            />
          )}
          {tab === 'day' && (
            <DayTab
              bi={bi}
              sites={v.sites}
              call={call}
              canClose={manages || v.role === 'manager'}
              manages={manages}
            />
          )}
          {tab === 'finance' && (
            <FinanceTab
              bi={bi}
              ready={v.finance}
              isOwner={v.role === 'owner'}
              units={v.units}
              vendors={v.vendors}
              accounts={v.accounts}
              send={send}
              call={call}
            />
          )}
        </fieldset>
        {manages && !offline && tab === 'dashboard' && (
          <ExpertHelp topic="erp" compact />
        )}
      </div>
    </main>
  );
}

type Bi = (en: string, hi: string) => string;
type SendFn = (body: Record<string, unknown>, ok: string) => Promise<boolean>;

// Jump without remounting an unfinished count or losing a report filter.
// The link targets stay local to the screen so report URLs still work.
function SectionLinks({
  bi,
  panels,
}: {
  bi: Bi;
  panels: Record<string, [string, ReactNode]>;
}) {
  const label = bi('Jump to section', 'सीधे जाएँ');
  const items = Object.entries(panels);
  const jump = (id: string) => {
    const target = document.getElementById('erp-panel-' + id);
    if (!target) return;
    target.focus({ preventScroll: true });
    target.scrollIntoView({ block: 'start' });
  };
  return (
    <>
      <div className="erpSectionLinks" role="group" aria-label={label}>
        {items.map(([id, [name]]) => (
          <button
            type="button"
            key={id}
            onClick={() => jump(id)}
            aria-controls={'erp-panel-' + id}
          >
            {name}
          </button>
        ))}
        <select
          aria-label={label}
          value=""
          onChange={(e) => jump(e.target.value)}
        >
          <option value="" disabled>
            {label}
          </option>
          {items.map(([id, [name]]) => (
            <option key={id} value={id}>
              {name}
            </option>
          ))}
        </select>
      </div>
      {items.map(([id, [name, content]]) => (
        <div
          className="erpJumpTarget"
          key={id}
          id={'erp-panel-' + id}
          role="group"
          aria-label={name}
          tabIndex={-1}
        >
          {content}
        </div>
      ))}
    </>
  );
}

function SeriesTab({
  v,
  bi,
  send,
  unitName,
}: {
  v: View;
  bi: Bi;
  send: SendFn;
  unitName: (id: string) => string;
}) {
  const [prefix, setPrefix] = useState(''),
    [width, setWidth] = useState(5),
    [start, setStart] = useState(1);
  const preview = prefix + String(start).padStart(width, '0');
  const tooLong = prefix.length + width > 16;
  return (
    <div className="nejGrid">
      <section className="nejCard">
        <h3>{bi('Document numbers', 'दस्तावेज़ नंबर')}</h3>
        <p>
          {bi(
            'GST allows at most 16 characters (letters, digits, - and /), unique in a financial year.',
            'GST में अधिकतम 16 अक्षर (अक्षर, अंक, - और /), हर वित्त वर्ष में अनोखा।',
          )}
        </p>
        <div className="nejList">
          {v.series.map((s) => (
            <div className="erpRow" key={s.id}>
              <b>{unitName(s.unit)}</b>
              <span>{s.docType.replace(/_/g, ' ')}</span>
              <span>{s.fiscalYear}</span>
              <span>
                {bi('Next', 'अगला')}:{' '}
                {s.prefix + String(s.nextNo).padStart(s.width, '0')}
              </span>
            </div>
          ))}
        </div>
      </section>
      <form
        className="nejCard"
        onSubmit={(e) => {
          e.preventDefault();
          const d = new FormData(e.currentTarget);
          void send(
            {
              action: 'series',
              unit: String(d.get('unit')),
              docType: String(d.get('docType')),
              fiscalYear: String(d.get('fiscalYear')),
              prefix,
              width,
              startAt: start,
            },
            bi('Series saved', 'सीरीज़ सहेजी गई'),
          );
        }}
      >
        <h3>{bi('Add numbering series', 'नंबर सीरीज़ जोड़ें')}</h3>
        <Labelled label={bi('Legal entity', 'इकाई')}>
          <select name="unit" required>
            {v.units.map((u) => (
              <option key={u.id} value={u.id}>
                {u.code}
              </option>
            ))}
          </select>
        </Labelled>
        <Labelled label={bi('Document', 'दस्तावेज़')}>
          <select name="docType">
            {docType.options.map((d) => (
              <option key={d} value={d}>
                {d.replace(/_/g, ' ')}
              </option>
            ))}
          </select>
        </Labelled>
        <Labelled label={bi('Financial year', 'वित्त वर्ष')}>
          <input
            name="fiscalYear"
            defaultValue={fy()}
            pattern="20[0-9]{2}-[0-9]{2}"
            required
          />
        </Labelled>
        <Labelled label={bi('Prefix', 'प्रीफ़िक्स')}>
          <input
            value={prefix}
            onChange={(e) =>
              setPrefix(
                e.target.value.replace(/[^A-Za-z0-9/-]/g, '').slice(0, 12),
              )
            }
            placeholder="MUM/2627/"
          />
        </Labelled>
        <Labelled label={bi('Digits', 'अंक')}>
          <input
            type="number"
            min={1}
            max={10}
            value={width}
            onChange={(e) => setWidth(Number(e.target.value) || 1)}
          />
        </Labelled>
        <Labelled label={bi('Start at', 'शुरुआत')}>
          <input
            type="number"
            min={1}
            value={start}
            onChange={(e) => setStart(Math.max(1, Number(e.target.value) || 1))}
          />
        </Labelled>
        <p aria-live="polite">
          {bi('First number', 'पहला नंबर')}: <b>{preview}</b> ·{' '}
          {prefix.length + width}/16
          {tooLong && (
            <span className="erpWarn" role="alert">
              {' '}
              — {bi('too long for GST', 'GST के लिए बहुत लंबा')}
            </span>
          )}
        </p>
        <button className="primary" disabled={tooLong || !v.units.length}>
          {bi('Save', 'सहेजें')}
        </button>
      </form>
    </div>
  );
}

function ItemsTab({
  bi,
  first,
  more,
  send,
  call,
  refresh,
}: {
  bi: Bi;
  first: Style[];
  more: boolean;
  send: SendFn;
  call: (body: Record<string, unknown>) => Promise<unknown>;
  refresh: () => Promise<void>;
}) {
  const [sizes, setSizes] = useState('S, M, L, XL'),
    [colours, setColours] = useState(''),
    [hsn, setHsn] = useState('6109'),
    [mrp, setMrp] = useState(''),
    [open, setOpen] = useState<string>(),
    [items, setItems] = useState<
      { id: string; sku: string; size: string; colour: string; mrp: number }[]
    >([]);
  const [q, search] = useState('');
  const [page, setPage] = useState(0);
  const [results, show] = useState<{ styles: Style[]; hasMore: boolean }>();
  const [error, fail] = useState(false);
  const [retry, again] = useState(0);
  const initial = !q.trim() && !page;
  const current = initial ? { styles: first, hasMore: more } : results;
  useEffect(() => {
    setOpen(undefined);
    setItems([]);
    show(undefined);
    fail(false);
    if (initial) return;
    let live = true;
    const timer = setTimeout(() => {
      void call({ action: 'styles', q: q.trim(), page })
        .then((r) => {
          if (live) show(r as { styles: Style[]; hasMore: boolean });
        })
        .catch(() => {
          if (live) fail(true);
        });
    }, 200);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [q, page, initial, call, first, retry]);
  const [itemError, setItemError] = useState(false);
  useEffect(() => {
    setItems([]);
    setItemError(false);
    if (!open) return;
    let live = true;
    void call({ action: 'items', style: open })
      .then((r) => {
        if (live) setItems((r as { items: typeof items }).items);
      })
      .catch(() => {
        if (live) setItemError(true);
      });
    return () => {
      live = false;
    };
  }, [open, call]);
  const count = split(sizes).length * split(colours).length;
  let band = '';
  try {
    if (mrp && /^\d{4,8}$/.test(hsn)) {
      const r = fromInclusive(
        hsn,
        rupees(mrp),
        new Date().toISOString().slice(0, 10),
      );
      band = `${r.rate / 100}% GST · ${bi('taxable', 'कर योग्य')} ₹${(r.taxable / 100).toFixed(2)}`;
    }
  } catch (e) {
    if (e instanceof ErpError)
      band = bi('GST rate from your HSN master', 'GST दर आपके HSN मास्टर से');
  }
  return (
    <div className="nejGrid">
      <section className="nejCard">
        <h3>{bi('Styles', 'स्टाइल')}</h3>
        <input
          type="search"
          value={q}
          maxLength={40}
          onChange={(e) => {
            search(e.target.value);
            setPage(0);
          }}
          aria-label={bi('Search styles', 'स्टाइल खोजें')}
          placeholder={bi(
            'Code, name, SKU or barcode',
            'कोड, नाम, SKU या बारकोड',
          )}
        />
        <div className="nejList">
          {error ? (
            <button type="button" onClick={() => again((n) => n + 1)}>
              {bi('Search failed. Retry', 'खोज विफल। फिर कोशिश करें')}
            </button>
          ) : (
            <small role="status">
              {!current
                ? bi('Searching…', 'खोज जारी है…')
                : !current.styles.length
                  ? bi('No styles found', 'कोई स्टाइल नहीं मिली')
                  : bi('Styles', 'स्टाइल') +
                    ' ' +
                    (page * 50 + 1) +
                    '–' +
                    (page * 50 + current.styles.length)}
            </small>
          )}
          {current?.styles.map((s) => (
            <button
              className="erpRow"
              key={s.id}
              aria-expanded={open === s.id}
              onClick={() => {
                setItems([]);
                setOpen(open === s.id ? undefined : s.id);
              }}
            >
              <b>{s.code}</b>
              <span>{s.name}</span>
              <span>HSN {s.hsn}</span>
              <span>
                {s.items} {bi('SKUs', 'SKU')}
              </span>
            </button>
          ))}
        </div>
        {(page > 0 || current?.hasMore) && (
          <div className="erpFilters">
            <button
              type="button"
              disabled={!page}
              onClick={() => setPage(page - 1)}
            >
              {bi('Previous styles', 'पिछली स्टाइल')}
            </button>
            <button
              type="button"
              disabled={!current?.hasMore}
              onClick={() => setPage(page + 1)}
            >
              {bi('Next styles', 'अगली स्टाइल')}
            </button>
          </div>
        )}
        {open && itemError && (
          <p role="alert">{bi('Could not load items', 'आइटम नहीं मिल सके')}</p>
        )}
        {open && (
          <div className="nejList">
            {items.map((i) => (
              <div className="erpRow" key={i.id}>
                <b>{i.sku}</b>
                <span>{i.size}</span>
                <span>{i.colour}</span>
                <span>₹{(i.mrp / 100).toFixed(2)}</span>
              </div>
            ))}
          </div>
        )}
        {open && (
          <ItemLabels
            key={open}
            bi={bi}
            call={call}
            items={items}
            style={current?.styles.find((s) => s.id === open)?.code ?? ''}
          />
        )}
        {open && current?.styles.find((s) => s.id === open) && (
          <DocNotes
            key={'notes' + open}
            bi={bi}
            call={call}
            type="style"
            docRef={current.styles.find((s) => s.id === open)?.code ?? ''}
          />
        )}
      </section>
      <form
        className="nejCard"
        onSubmit={(e) => {
          e.preventDefault();
          const d = new FormData(e.currentTarget);
          const g = (n: string) => String(d.get(n) ?? '').trim();
          void send(
            {
              action: 'style',
              style: {
                code: g('code'),
                name: g('name'),
                hsn,
                uom: g('uom') || 'PCS',
                ...(g('brand') ? { brand: g('brand') } : {}),
                ...(g('category') ? { category: g('category') } : {}),
                sizes: split(sizes),
                colours: split(colours),
                mrp: rupees(mrp),
                rsp: rupees(g('rsp') || mrp),
                wsp: rupees(g('wsp')),
              },
            },
            bi(`${count} SKUs created`, `${count} SKU बने`),
          );
        }}
      >
        <h3>
          {bi('New style (size × colour grid)', 'नई स्टाइल (साइज़ × रंग ग्रिड)')}
        </h3>
        <Labelled label={bi('Style code', 'स्टाइल कोड')}>
          <input name="code" required maxLength={24} placeholder="TEE-101" />
        </Labelled>
        <Labelled label={bi('Name', 'नाम')}>
          <input name="name" required maxLength={120} />
        </Labelled>
        <Labelled label="HSN">
          <input
            value={hsn}
            onChange={(e) =>
              setHsn(e.target.value.replace(/\D/g, '').slice(0, 8))
            }
            required
          />
        </Labelled>
        <Labelled label={bi('Brand', 'ब्रांड')}>
          <input name="brand" maxLength={40} />
        </Labelled>
        <Labelled label={bi('Category', 'कैटेगरी')}>
          <input name="category" maxLength={40} />
        </Labelled>
        <Labelled label={bi('Sizes (comma separated)', 'साइज़ (कॉमा से अलग)')}>
          <input
            value={sizes}
            onChange={(e) => setSizes(e.target.value)}
            required
          />
        </Labelled>
        <Labelled label={bi('Colours (comma separated)', 'रंग (कॉमा से अलग)')}>
          <input
            value={colours}
            onChange={(e) => setColours(e.target.value)}
            required
            placeholder="Black, Navy, Off White"
          />
        </Labelled>
        <Labelled label="MRP ₹">
          <input
            value={mrp}
            onChange={(e) => setMrp(e.target.value)}
            inputMode="decimal"
            required
          />
        </Labelled>
        <Labelled label={bi('Retail price ₹ (RSP)', 'रिटेल कीमत ₹ (RSP)')}>
          <input name="rsp" inputMode="decimal" placeholder={mrp} />
        </Labelled>
        <Labelled label={bi('Wholesale price ₹ (WSP)', 'होलसेल कीमत ₹ (WSP)')}>
          <input name="wsp" inputMode="decimal" required />
        </Labelled>
        <p aria-live="polite">
          <b>{count}</b> {bi('SKUs will be created', 'SKU बनेंगे')}
          {band && ` · ${band}`}
        </p>
        <button className="primary" disabled={!count || count > 400}>
          {bi('Create style', 'स्टाइल बनाएँ')}
        </button>
      </form>
      <ImportCard bi={bi} call={call} done={refresh} />
      <CatalogueCard bi={bi} call={call} done={refresh} />
      <WebsiteItemsCard bi={bi} call={call} />
    </div>
  );
}
