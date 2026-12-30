'use client';
import type {
  AttributionTag,
  CatalogLayout,
  SiteCard,
  SocialProfile,
} from '@mba/contracts';
import { type FormEvent, useEffect, useRef, useState } from 'react';

import type {
  InitialCatalogFilters,
  LinksHubPayload,
  PublicPagePayload,
  SharedCatalogPayload,
} from './[[...path]]/page';
import { infoPageContent, isInfoSlug } from './seo';
export type Brand = {
  name: string;
  accent: string;
  retail: boolean;
  trade: boolean;
  minimum: number;
  shipping: number;
  logo?: string;
  social?: SocialProfile;
  preview?: boolean;
};
const cleanTag = (raw: string | null | undefined, fallback: string) => {
  const v = (raw ?? '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
  return v || fallback;
};
function captureAttribution(pageSlug: string): AttributionTag {
  const params = new URLSearchParams(location.search);
  const clicks: Array<[string, string, string]> = [
    ['fbclid', 'facebook', 'paid-social'],
    ['gclid', 'google', 'cpc'],
    ['ttclid', 'tiktok', 'paid-social'],
    ['epik', 'pinterest', 'discovery'],
    ['ScCid', 'snapchat', 'paid-social'],
  ];
  const hit = clicks.find(([k]) => params.has(k));
  const hasNew =
    params.has('utm_source') || params.has('utm_campaign') || !!hit;
  if (!hasNew) {
    try {
      const saved = sessionStorage.getItem('nej-attr');
      if (saved) {
        return { ...(JSON.parse(saved) as AttributionTag), page: pageSlug };
      }
    } catch {
      /* ignore malformed storage */
    }
  }
  const tag: AttributionTag = {
    page: cleanTag(pageSlug, 'home'),
    source: cleanTag(params.get('utm_source') ?? hit?.[1], 'direct'),
    medium: cleanTag(params.get('utm_medium') ?? hit?.[2], 'none'),
    campaign: cleanTag(params.get('utm_campaign'), pageSlug || 'none'),
    ...(params.get('utm_content')
      ? { content: cleanTag(params.get('utm_content'), '') }
      : {}),
    ...(params.get('utm_term')
      ? { term: cleanTag(params.get('utm_term'), '') }
      : {}),
  };
  try {
    sessionStorage.setItem('nej-attr', JSON.stringify(tag));
  } catch {
    /* ignore storage quota */
  }
  return tag;
}
function socialLinks(social?: SocialProfile) {
  if (!social) return [];
  return [
    social.instagram && {
      label: 'Instagram',
      href: 'https://instagram.com/' + encodeURIComponent(social.instagram),
    },
    social.facebook && {
      label: 'Facebook',
      href: 'https://facebook.com/' + encodeURIComponent(social.facebook),
    },
    social.youtube && {
      label: 'YouTube',
      href: 'https://youtube.com/@' + encodeURIComponent(social.youtube),
    },
    social.pinterest && {
      label: 'Pinterest',
      href: 'https://pinterest.com/' + encodeURIComponent(social.pinterest),
    },
    social.x && {
      label: 'X',
      href: 'https://x.com/' + encodeURIComponent(social.x),
    },
    social.linkedin && {
      label: 'LinkedIn',
      href:
        'https://linkedin.com/company/' + encodeURIComponent(social.linkedin),
    },
  ].filter((x): x is { label: string; href: string } => Boolean(x));
}
type Facets = {
  subcategories: string[];
  styles: string[];
  colours: string[];
  priceRange: { min: number; max: number };
};
type Page = {
  items: SiteCard[];
  categories: string[];
  facets?: Facets;
  total: number;
};
type SortOption = 'featured' | 'new' | 'offers' | 'price_asc' | 'price_desc';
const PRICE_BANDS = [
  {
    id: 'all',
    label: 'All prices',
    labelHi: 'सभी दाम',
    min: undefined,
    max: undefined,
  },
  {
    id: 'u500',
    label: 'Under ₹500',
    labelHi: '₹500 से कम',
    min: undefined,
    max: 50000,
  },
  {
    id: '500-1500',
    label: '₹500 – ₹1,500',
    labelHi: '₹500 – ₹1,500',
    min: 50000,
    max: 150000,
  },
  {
    id: '1500-3000',
    label: '₹1,500 – ₹3,000',
    labelHi: '₹1,500 – ₹3,000',
    min: 150000,
    max: 300000,
  },
  {
    id: '3000p',
    label: '₹3,000+',
    labelHi: '₹3,000+',
    min: 300000,
    max: undefined,
  },
] as const;
type PriceBandId = (typeof PRICE_BANDS)[number]['id'];
function swatchTone(name: string): string {
  const s = name.toLowerCase();
  if (s.includes('rose')) return '#c88a78';
  if (s.includes('gold') || s.includes('antique')) return '#c99b42';
  if (s.includes('silver') || s.includes('rhodium') || s.includes('white'))
    return '#c4c7ce';
  if (s.includes('oxid') || s.includes('black') || s.includes('gun'))
    return '#4b5563';
  if (
    s.includes('emerald') ||
    s.includes('green') ||
    s.includes('mint') ||
    s.includes('mehendi')
  )
    return '#1e7858';
  if (
    s.includes('ruby') ||
    s.includes('maroon') ||
    s.includes('red') ||
    s.includes('wine')
  )
    return '#a22c3c';
  if (s.includes('pink') || s.includes('rani') || s.includes('magenta'))
    return '#c9537e';
  if (s.includes('blue') || s.includes('teal') || s.includes('peacock'))
    return '#26618a';
  if (s.includes('pearl') || s.includes('cream') || s.includes('ivory'))
    return '#efe6d5';
  if (s.includes('kundan') || s.includes('multi'))
    return 'linear-gradient(135deg,#c99b42,#a22c3c,#1e7858)';
  return '#b89f72';
}
type Line = SiteCard & { pieces: number };
type Intent = {
  keyId: string;
  amount: number;
  provider: string;
  token: string;
  order: string;
};
type Payment = { razorpay_payment_id: string; razorpay_signature: string };
type Razorpay = new (options: Record<string, unknown>) => { open: () => void };
const amount = (paise: number) =>
  new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    minimumFractionDigits: paise % 100 ? 2 : 0,
  }).format(paise / 100);
async function send<T>(body: unknown): Promise<T> {
  const res = await fetch('/api', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
    cache: 'no-store',
  });
  const data = await res.json().catch(() => null);
  if (!res.ok || !data) throw new Error(data?.code ?? 'UNAVAILABLE');
  return data;
}
function Photo({ item }: { item: SiteCard }) {
  return item.image ? (
    <img className="photo" src={item.image} alt={item.name} />
  ) : (
    <div className="photo missing" aria-hidden="true">
      <svg
        viewBox="0 0 130 130"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.2"
      >
        {item.category === 'Earrings' ? (
          [39, 91].map((x) => (
            <g key={x} transform={'translate(' + x + ' 40)'}>
              <circle r="6" />
              <circle r="3" />
              <path d="M0 7Q-43 52 0 58Q43 52 0 7M0 15Q-26 46 0 50Q26 46 0 15" />
              <circle cy="39" r="8" />
              <circle cy="63" r="3" />
            </g>
          ))
        ) : item.category === 'Bangles' ? (
          [48, 59, 70, 81].map((x) => (
            <ellipse
              key={x}
              cx={x}
              cy="65"
              rx="27"
              ry="42"
              transform="rotate(24 65 65)"
            />
          ))
        ) : (
          <>
            <path d="M18 14Q25 84 65 86Q105 84 112 14M21 14Q28 81 65 83Q102 81 109 14" />
            <path d="M65 86L80 98L65 116L50 98Z" />
            <circle cx="65" cy="99" r="7" />
            {Array.from({ length: 9 }, (_, i) => (
              <circle
                key={i}
                cx={25 + i * 10}
                cy={88 - 2 * (i - 4) ** 2}
                r="3"
              />
            ))}
          </>
        )}
      </svg>
    </div>
  );
}
export function Shop({
  brand,
  path,
  dealerUrl,
  initialItem,
  campaignData,
  linksHub,
  sharedCatalog,
  initialFilters,
}: {
  brand: Brand;
  path: string[];
  dealerUrl: string;
  initialItem?: SiteCard;
  campaignData?: PublicPagePayload;
  linksHub?: LinksHubPayload;
  sharedCatalog?: SharedCatalogPayload;
  initialFilters?: InitialCatalogFilters;
}) {
  const trade =
    path[0] === 'trade' ||
    sharedCatalog?.share.channel === 'trade' ||
    (!brand.retail && brand.trade);
  const channel = trade ? 'trade' : 'retail';
  const storage = 'bag-' + channel;
  const savedStorage = 'saved-' + channel;
  const infoSlug =
    path.length === 1 && isInfoSlug(path[0] ?? '') ? path[0] : '';
  const initialSort: SortOption | undefined =
    initialFilters?.sort ??
    (path[0] === 'shop' && path[1] === 'bestsellers'
      ? 'offers'
      : path[0] === 'shop' && path[1] === 'new'
        ? 'new'
        : undefined);
  const initialCategory =
    initialFilters?.category ??
    (path[0] === 'shop' && path[1] === 'c' && path[2]
      ? decodeURIComponent(path[2])
      : '');
  const initialView = initialItem
    ? 'item'
    : campaignData
      ? 'campaign'
      : linksHub
        ? 'links'
        : sharedCatalog
          ? 'shared'
          : path[0] === 'catalog'
            ? 'catalog'
            : infoSlug
              ? 'info'
              : path[0] === 'checkout'
                ? 'checkout'
                : 'home';
  const [hi, language] = useState(false),
    [dark, night] = useState(false),
    [large, scale] = useState(false);
  const t = (a: string, b: string) => (hi ? b : a);
  const [data, set] = useState<Page>(),
    [bag, cart] = useState<Line[]>([]),
    [saved, setSaved] = useState<SiteCard[]>([]),
    [query, search] = useState(initialFilters?.q ?? ''),
    [category, filter] = useState(initialCategory),
    [subcategory, setSubcategory] = useState(initialFilters?.subcategory ?? ''),
    [styleFilter, setStyleFilter] = useState(initialFilters?.style ?? ''),
    [colourFilter, setColourFilter] = useState(initialFilters?.colour ?? ''),
    [skuFilter, setSkuFilter] = useState<string[]>(initialFilters?.skus ?? []),
    [priceBand, setPriceBand] = useState<PriceBandId>(
      PRICE_BANDS.find((b) => b.id === initialFilters?.band)?.id ?? 'all',
    ),
    [offersOnly, setOffersOnly] = useState(!!initialFilters?.offersOnly),
    [filtersOpen, setFiltersOpen] = useState(false),
    [layout, setLayout] = useState<CatalogLayout>(
      sharedCatalog?.share.layout ?? initialFilters?.layout ?? 'grid',
    ),
    [sort, setSort] = useState<SortOption | undefined>(initialSort),
    [page, move] = useState(0);
  const [view, go] = useState(initialView),
    [item, open] = useState<SiteCard | undefined>(initialItem),
    [quickView, setQuickView] = useState<SiteCard | undefined>(undefined),
    [quickVariant, setQuickVariant] = useState<string | undefined>(undefined),
    [cardVariants, setCardVariants] = useState<Record<string, string>>({}),
    [savedOpen, setSavedOpen] = useState(false),
    [picking, setPicking] = useState(false),
    [picks, setPicks] = useState<SiteCard[]>([]),
    [sharedSearch, searchShared] = useState(''),
    [showQr, setShowQr] = useState(false),
    [sharedCategory, setSharedCategory] = useState(''),
    [error, warn] = useState(''),
    [busy, wait] = useState(false),
    [status, report] = useState(''),
    [retry, refresh] = useState(0);
  const [ready, start] = useState(false),
    [share, shareKey] = useState(''),
    [copied, setCopied] = useState(false),
    [sheet, printSheet] = useState(
      path[0] === 'trade' && path[1] === 'line-sheet',
    );
  const [attribution, setAttribution] = useState<AttributionTag>({
    page: campaignData?.page.slug ?? (linksHub ? 'links' : 'home'),
    source: 'direct',
    medium: 'none',
    campaign: 'none',
  });
  const [quote, price] = useState<{
    grand: number;
    goods: number;
    round: number;
    cgst: number;
    sgst: number;
    igst: number;
  }>();
  const order = path[0] === 'order' ? path[1] : undefined;
  const requestKey = useRef('');
  const heading = useRef<HTMLHeadingElement>(null);
  const count = bag.reduce((sum, l) => sum + l.pieces, 0),
    subtotal = bag.reduce((sum, l) => sum + l.price * l.pieces, 0);
  const lines = bag.map(({ variant, pieces }) => ({ variant, pieces }));
  useEffect(() => {
    const params = new URLSearchParams(location.hash.slice(1));
    const pass = params.get('pass');
    if (params.has('share')) shareKey(params.get('share') ?? '');
    if (pass || params.has('share') || params.has('token'))
      history.replaceState({}, '', location.pathname);
    language(localStorage.getItem('locale') === 'hi');
    night(localStorage.getItem('mode') === 'dark');
    scale(localStorage.getItem('large') === 'yes');
    try {
      if (!trade)
        cart(JSON.parse(localStorage.getItem(storage) ?? '[]') as Line[]);
    } catch {
      cart([]);
    }
    try {
      setSaved(
        JSON.parse(localStorage.getItem(savedStorage) ?? '[]') as SiteCard[],
      );
    } catch {
      setSaved([]);
    }
    const pageSlug =
      campaignData?.page.slug ??
      (linksHub
        ? 'links'
        : sharedCatalog
          ? 'shared-catalog'
          : path[0] === 'catalog'
            ? 'catalog'
            : initialItem
              ? 'product'
              : 'home');
    const captured = captureAttribution(pageSlug);
    setAttribution(captured);
    if (
      !trade &&
      brand.retail &&
      !order &&
      (campaignData || linksHub || captured.source !== 'direct')
    ) {
      void send({
        action: 'trackEvent',
        event: 'view',
        attribution: captured,
      }).catch(() => undefined);
    }
    if (order) {
      const token =
        params.get('token') ?? localStorage.getItem('track-' + order);
      if (!token) {
        go('track');
        warn('NOT_FOUND');
        return;
      }
      localStorage.setItem('track-' + order, token);
      go('track');
      void send<{ state: string }>({ action: 'track', order, token })
        .then((r) => report(r.state))
        .catch(() => warn('NOT_FOUND'));
      return;
    }
    if (pass)
      void send({ pass })
        .then(() => start(true))
        .catch(() => warn('DEALER_REQUIRED'));
    else start(true);
  }, [order, storage]);
  useEffect(() => {
    document.documentElement.lang = hi ? 'hi-IN' : 'en-IN';
  }, [hi]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setQuickView(undefined);
        setSavedOpen(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  useEffect(() => {
    if (!ready || (view !== 'home' && view !== 'catalog')) return;
    let active = true;
    const band = PRICE_BANDS.find((b) => b.id === priceBand);
    const timer = setTimeout(
      () => {
        warn('');
        const cmd =
          view === 'home' && sheet
            ? { action: 'sheet' }
            : {
                action: 'catalogue',
                channel,
                query,
                category: category || undefined,
                subcategory: subcategory || undefined,
                style: styleFilter || undefined,
                colour: colourFilter || undefined,
                skus: skuFilter.length ? skuFilter : undefined,
                offersOnly: offersOnly || undefined,
                minPrice: band?.min,
                maxPrice: band?.max,
                sort,
                page,
                share: share || undefined,
              };
        void send<Page>(cmd)
          .then((result) => {
            if (active) set(result);
          })
          .catch((e: Error) => {
            if (active) {
              set(undefined);
              warn(e.message);
            }
          });
      },
      query ? 180 : 0,
    );
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [
    ready,
    view,
    page,
    channel,
    query,
    category,
    subcategory,
    styleFilter,
    colourFilter,
    skuFilter,
    priceBand,
    offersOnly,
    sort,
    retry,
    share,
    sheet,
  ]);
  function navigate(target: string) {
    go(target);
    warn('');
    report('');
    price(undefined);
    window.scrollTo(0, 0);
    requestAnimationFrame(() => heading.current?.focus());
  }
  function update(next: Line[]) {
    price(undefined);
    requestKey.current = '';
    cart(next);
    if (!trade)
      localStorage.setItem(
        storage,
        JSON.stringify(next.map((x) => ({ ...x, image: null }))),
      );
  }
  function change(p: SiteCard, delta: number) {
    const exists = bag.find((l) => l.variant === p.variant);
    if (delta > 0 && !trade && brand.retail) {
      void send({ action: 'trackEvent', event: 'bag', attribution }).catch(
        () => undefined,
      );
    }
    update(
      exists
        ? bag
            .map((l) =>
              l.variant === p.variant ? { ...p, pieces: l.pieces + delta } : l,
            )
            .filter((l) => l.pieces > 0)
        : [...bag, { ...p, pieces: 1 }],
    );
  }
  function addLook(cards: SiteCard[]) {
    if (!cards.length) return;
    const next = [...bag];
    for (const p of cards) {
      const idx = next.findIndex((l) => l.variant === p.variant);
      if (idx >= 0) {
        const current = next[idx];
        if (current) next[idx] = { ...p, pieces: current.pieces + 1 };
      } else {
        next.push({ ...p, pieces: 1 });
      }
    }
    if (!trade && brand.retail) {
      void send({ action: 'trackEvent', event: 'bag', attribution }).catch(
        () => undefined,
      );
    }
    update(next);
    setSavedOpen(false);
    navigate('bag');
  }
  function isSaved(p: SiteCard) {
    return saved.some((s) => s.variant === p.variant);
  }
  function toggleSave(p: SiteCard) {
    const exists = isSaved(p);
    const next = exists
      ? saved.filter((s) => s.variant !== p.variant)
      : [...saved, p];
    setSaved(next);
    try {
      localStorage.setItem(savedStorage, JSON.stringify(next));
    } catch {
      /* ignore quota */
    }
  }
  function resolveCard(p: SiteCard): SiteCard {
    const activeSku = cardVariants[p.product];
    const picked = activeSku
      ? p.colours?.find((c) => c.sku === activeSku)
      : undefined;
    if (!picked) return p;
    return {
      ...p,
      variant: picked.variant,
      sku: picked.sku,
      colour: picked.colour,
      price: p.hidePrice ? 0 : picked.price,
      image: picked.image ?? p.image,
      polish: picked.polish ?? p.polish,
      size: picked.size ?? p.size,
    };
  }
  const pickedSkus = picks.map((p) => p.sku);
  const pageItems =
    view === 'catalog' ? (data?.items.map(resolveCard) ?? []) : [];
  const allOnPage =
    pageItems.length > 0 && pageItems.every((p) => pickedSkus.includes(p.sku));
  const merged = [
    ...new Map([...picks, ...pageItems].map((p) => [p.sku, p])).values(),
  ];
  function buildCatalogHref(selectedSkus: string[]) {
    const u = new URL('/catalog', location.origin);
    if (selectedSkus.length) {
      u.searchParams.set('skus', selectedSkus.join(','));
    } else {
      if (priceBand !== 'all') u.searchParams.set('band', priceBand);
      if (offersOnly) u.searchParams.set('offers', '1');
      if (category) u.searchParams.set('category', category);
      if (subcategory) u.searchParams.set('subcategory', subcategory);
      if (styleFilter) u.searchParams.set('style', styleFilter);
      if (colourFilter) u.searchParams.set('colour', colourFilter);
      if (query.trim()) u.searchParams.set('q', query.trim());
      if (sort && sort !== 'featured') u.searchParams.set('sort', sort);
      if (skuFilter.length) u.searchParams.set('skus', skuFilter.join(','));
    }
    if (layout !== 'grid') u.searchParams.set('layout', layout);
    return u.toString();
  }
  function shareLink(url: string, label: string) {
    if (navigator.share) {
      void navigator.share({ title: label, url }).catch(() => undefined);
    } else {
      void navigator.clipboard
        ?.writeText(url)
        .then(() => {
          setCopied(true);
          setTimeout(() => setCopied(false), 1800);
        })
        .catch(() => undefined);
    }
  }
  function copyText(url: string) {
    void navigator.clipboard
      ?.writeText(url)
      .then(() => {
        setCopied(true);
        setTimeout(() => setCopied(false), 1800);
      })
      .catch(() => undefined);
  }
  function togglePick(item: SiteCard) {
    setPicks((prev) =>
      prev.some((p) => p.sku === item.sku)
        ? prev.filter((p) => p.sku !== item.sku)
        : prev.length >= 250
          ? prev
          : [...prev, item],
    );
  }
  function clearAllFilters() {
    filter('');
    setSubcategory('');
    setStyleFilter('');
    setColourFilter('');
    setSkuFilter([]);
    setPriceBand('all');
    setOffersOnly(false);
    search('');
    setSort(undefined);
    move(0);
  }
  const activeFilterCount =
    (category ? 1 : 0) +
    (subcategory ? 1 : 0) +
    (styleFilter ? 1 : 0) +
    (colourFilter ? 1 : 0) +
    (skuFilter.length ? 1 : 0) +
    (priceBand !== 'all' ? 1 : 0) +
    (offersOnly ? 1 : 0);
  const gridClass = (mode: CatalogLayout) =>
    mode === 'linesheet'
      ? 'grid sheet'
      : mode === 'lookbook'
        ? 'grid lookbook'
        : 'grid';
  function openDetail(p: SiteCard) {
    open(p);
    navigate('item');
  }
  function renderFacetToolbar(allowLayoutSheet: boolean) {
    if (!data) return null;
    const facets = data.facets;
    const subList = facets?.subcategories ?? [];
    const styleList = facets?.styles ?? [];
    const colourList = facets?.colours ?? [];
    return (
      <>
        <div className="catalog-toolbar no-print">
          <div className="actions">
            <button
              type="button"
              aria-expanded={filtersOpen}
              onClick={() => setFiltersOpen((o) => !o)}
            >
              {t('Filters', 'फ़िल्टर')}
              {activeFilterCount > 0 ? ` (${activeFilterCount})` : ''}
            </button>
            <button type="button" onClick={() => setSavedOpen(true)}>
              ♡ {t('Saved', 'पसंदीदा')} ({saved.length})
            </button>
            {!trade && view === 'home' && (
              <a href="/catalog">{t('Share catalogue', 'कैटलॉग शेयर करें')} ↗</a>
            )}
          </div>
          <div className="actions">
            <select
              aria-label={t('Sort designs', 'क्रम चुनें')}
              value={sort ?? 'featured'}
              onChange={(e) => {
                setSort(e.target.value as SortOption);
                move(0);
              }}
            >
              <option value="featured">{t('Featured', 'प्रमुख')}</option>
              <option value="new">{t('New arrivals', 'नए डिज़ाइन')}</option>
              <option value="offers">{t('Best offers', 'बेस्ट ऑफ़र')}</option>
              <option value="price_asc">
                {t('Price: Low to high', 'कम से अधिक दाम')}
              </option>
              <option value="price_desc">
                {t('Price: High to low', 'अधिक से कम दाम')}
              </option>
            </select>
            <div
              className="layout-switch"
              role="group"
              aria-label={t('View mode', 'दृश्य मोड')}
            >
              <button
                type="button"
                aria-pressed={layout === 'lookbook'}
                onClick={() => setLayout('lookbook')}
              >
                {t('Lookbook', 'लुकबुक')}
              </button>
              <button
                type="button"
                aria-pressed={layout === 'grid'}
                onClick={() => setLayout('grid')}
              >
                {t('Grid', 'ग्रिड')}
              </button>
              {allowLayoutSheet && (
                <button
                  type="button"
                  aria-pressed={layout === 'linesheet'}
                  onClick={() => setLayout('linesheet')}
                >
                  {t('Sheet', 'शीट')}
                </button>
              )}
            </div>
          </div>
        </div>
        {activeFilterCount > 0 && (
          <div className="active-chips no-print">
            {category && (
              <button
                type="button"
                onClick={() => {
                  filter('');
                  setSubcategory('');
                  setStyleFilter('');
                  move(0);
                }}
              >
                {category} ✕
              </button>
            )}
            {subcategory && (
              <button
                type="button"
                onClick={() => {
                  setSubcategory('');
                  move(0);
                }}
              >
                {subcategory} ✕
              </button>
            )}
            {styleFilter && (
              <button
                type="button"
                onClick={() => {
                  setStyleFilter('');
                  move(0);
                }}
              >
                {styleFilter} ✕
              </button>
            )}
            {colourFilter && (
              <button
                type="button"
                onClick={() => {
                  setColourFilter('');
                  move(0);
                }}
              >
                {colourFilter} ✕
              </button>
            )}
            {priceBand !== 'all' && (
              <button
                type="button"
                onClick={() => {
                  setPriceBand('all');
                  move(0);
                }}
              >
                {
                  PRICE_BANDS.find((b) => b.id === priceBand)?.[
                    hi ? 'labelHi' : 'label'
                  ]
                }{' '}
                ✕
              </button>
            )}
            {offersOnly && (
              <button
                type="button"
                onClick={() => {
                  setOffersOnly(false);
                  move(0);
                }}
              >
                {t('Offers only', 'केवल ऑफ़र')} ✕
              </button>
            )}
            {skuFilter.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  setSkuFilter([]);
                  move(0);
                }}
              >
                {skuFilter.length} {t('selected SKUs', 'चुने SKU')} ✕
              </button>
            )}
            <button type="button" onClick={clearAllFilters}>
              {t('Clear all', 'सभी हटाएँ')}
            </button>
          </div>
        )}
        {filtersOpen && (
          <div className="filter-panel no-print">
            <div>
              <small>{t('Category', 'श्रेणी')}</small>
              <nav>
                {['', ...data.categories].map((c) => (
                  <button
                    type="button"
                    key={c}
                    aria-pressed={c === category}
                    onClick={() => {
                      filter(c);
                      setSubcategory('');
                      setStyleFilter('');
                      move(0);
                    }}
                  >
                    {c || t('All', 'सभी')}
                  </button>
                ))}
              </nav>
            </div>
            {subList.length > 0 && (
              <div>
                <small>{t('Type', 'प्रकार')}</small>
                <nav>
                  {['', ...subList].map((s) => (
                    <button
                      type="button"
                      key={s}
                      aria-pressed={s === subcategory}
                      onClick={() => {
                        setSubcategory(s);
                        move(0);
                      }}
                    >
                      {s || t('All types', 'सभी प्रकार')}
                    </button>
                  ))}
                </nav>
              </div>
            )}
            {styleList.length > 0 && (
              <div>
                <small>{t('Style & craft', 'शैली')}</small>
                <nav>
                  {['', ...styleList].map((s) => (
                    <button
                      type="button"
                      key={s}
                      aria-pressed={s === styleFilter}
                      onClick={() => {
                        setStyleFilter(s);
                        move(0);
                      }}
                    >
                      {s || t('All styles', 'सभी शैली')}
                    </button>
                  ))}
                </nav>
              </div>
            )}
            {colourList.length > 0 && (
              <div>
                <small>{t('Finish & colour', 'रंग और फ़िनिश')}</small>
                <nav>
                  <button
                    type="button"
                    aria-pressed={colourFilter === ''}
                    onClick={() => {
                      setColourFilter('');
                      move(0);
                    }}
                  >
                    {t('All colours', 'सभी रंग')}
                  </button>
                  {colourList.map((col) => (
                    <button
                      type="button"
                      key={col}
                      aria-pressed={col === colourFilter}
                      onClick={() => {
                        setColourFilter(col === colourFilter ? '' : col);
                        move(0);
                      }}
                    >
                      <span
                        className="tone-dot"
                        style={{ background: swatchTone(col) }}
                        aria-hidden="true"
                      />
                      {col}
                    </button>
                  ))}
                </nav>
              </div>
            )}
            <div>
              <small>{t('Price band', 'कीमत सीमा')}</small>
              <nav>
                {PRICE_BANDS.map((band) => (
                  <button
                    type="button"
                    key={band.id}
                    aria-pressed={priceBand === band.id}
                    onClick={() => {
                      setPriceBand(band.id);
                      move(0);
                    }}
                  >
                    {hi ? band.labelHi : band.label}
                  </button>
                ))}
                <button
                  type="button"
                  aria-pressed={offersOnly}
                  onClick={() => {
                    setOffersOnly((v) => !v);
                    move(0);
                  }}
                >
                  {t('Special offers', 'विशेष ऑफ़र')}
                </button>
              </nav>
            </div>
          </div>
        )}
      </>
    );
  }
  function renderTile(
    raw: SiteCard,
    opts?: {
      selectable?: boolean;
      lineMode?: boolean;
      hideShopActions?: boolean;
    },
  ) {
    const p = resolveCard(raw);
    const picked = opts?.selectable && pickedSkus.includes(p.sku);
    const hideUnselected = opts?.selectable && pickedSkus.length > 0 && !picked;
    const savedOn = isSaved(p);
    const showQuickAdd =
      !share && !p.hidePrice && !opts?.hideShopActions && !trade;
    const onCardClick = () => {
      if (opts?.selectable && picking) togglePick(p);
      else openDetail(p);
    };
    return (
      <article
        key={p.variant}
        className={
          'piece' +
          (picked ? ' picked' : '') +
          (hideUnselected ? ' unselected-print' : '')
        }
      >
        <div className="piece-media">
          <button
            type="button"
            className="piece-thumb"
            onClick={onCardClick}
            aria-label={p.name}
          >
            <Photo item={p} />
          </button>
          {p.hasOffer && p.offerPct > 0 && !p.hidePrice && (
            <span className="tile-badge offer">{p.offerPct}% OFF</span>
          )}
          {p.lowStock && (
            <span className="tile-badge stock">{t('Few left', 'कम स्टॉक')}</span>
          )}
          {opts?.selectable && picking ? (
            <button
              type="button"
              className="tile-action no-print"
              aria-pressed={picked}
              aria-label={(picked ? 'Unselect ' : 'Select ') + p.name}
              onClick={() => togglePick(p)}
            >
              {picked ? '✓' : '+'}
            </button>
          ) : (
            !opts?.hideShopActions && (
              <button
                type="button"
                className="tile-action no-print"
                aria-pressed={savedOn}
                aria-label={(savedOn ? 'Remove saved ' : 'Save ') + p.name}
                onClick={() => toggleSave(p)}
              >
                {savedOn ? '♥' : '♡'}
              </button>
            )
          )}
        </div>
        <button type="button" className="piece-meta" onClick={onCardClick}>
          <span className="caption">{p.name}</span>
          <small>
            {p.subcategory ? `${p.subcategory} · ` : ''}
            {p.colour} · {p.sku}
          </small>
          <span>
            {p.hidePrice ? (
              <b className="muted-price">
                {t('Price on request', 'भाव के लिए संपर्क करें')}
              </b>
            ) : (
              <>
                <b>{amount(p.price)}</b>{' '}
                {p.hasOffer && p.mrp && <s>{amount(p.mrp)}</s>}
              </>
            )}
          </span>
          {opts?.lineMode && p.colours && p.colours.length > 1 && (
            <small>
              {p.colours
                .map((c) =>
                  p.hidePrice ? c.colour : `${c.colour} (${amount(c.price)})`,
                )
                .join(' · ')}
            </small>
          )}
        </button>
        {!opts?.lineMode && p.colours && p.colours.length > 1 && (
          <div className="swatches no-print" aria-label={t('Colours', 'रंग')}>
            {p.colours.slice(0, 5).map((c) => (
              <button
                key={c.variant}
                type="button"
                className="swatch"
                title={c.colour}
                aria-label={c.colour}
                aria-pressed={p.sku === c.sku}
                style={{ background: swatchTone(c.colour) }}
                onClick={() =>
                  setCardVariants((prev) => ({ ...prev, [p.product]: c.sku }))
                }
              />
            ))}
          </div>
        )}
        {!opts?.lineMode && !opts?.hideShopActions && (
          <div className="piece-actions no-print">
            <button
              type="button"
              onClick={() => {
                setQuickView(p);
                setQuickVariant(p.sku);
              }}
            >
              {t('Quick view', 'झलक')}
            </button>
            {showQuickAdd && (
              <button
                type="button"
                onClick={() => {
                  change(p, 1);
                  navigate('bag');
                }}
              >
                + {t('Bag', 'बैग')}
              </button>
            )}
          </div>
        )}
      </article>
    );
  }
  const labels: Record<string, string> = {
    paid: t(
      'Paid · waiting for the shop to accept',
      'भुगतान मिला · दुकान की पुष्टि बाकी है',
    ),
    accepted: t('Accepted by the shop', 'दुकान ने स्वीकार किया'),
    shortage: t('Stock check in progress', 'स्टॉक की जाँच जारी है'),
    refund_due: t('Refund pending', 'रिफ़ंड बाकी है'),
    refunded: t('Refund processed', 'रिफ़ंड हो गया'),
    review: t('Payment under review', 'भुगतान की जाँच जारी है'),
    unpaid: t('Awaiting payment confirmation', 'भुगतान की पुष्टि बाकी है'),
    STOCK_SHORT: t(
      'A design just sold out. Please update your bag.',
      'एक डिज़ाइन बिक गया। बैग बदलें।',
    ),
    PRICE_CHANGED: t(
      'Prices changed. Review the new total.',
      'दाम बदल गए हैं। नया कुल देखें।',
    ),
    MERCHANT_UNAVAILABLE: t(
      'Online payments are unavailable. Please contact the shop.',
      'ऑनलाइन भुगतान उपलब्ध नहीं है। दुकान से संपर्क करें।',
    ),
    WEBSITE_BUILD_REQUIRED: t(
      'This storefront is in preview mode. Complete website setup to accept live payments.',
      'यह स्टोर अभी प्रीव्यू मोड में है। ऑनलाइन भुगतान चालू करने के लिए सेटअप पूरा करें।',
    ),
    MINIMUM_ORDER: t(
      'Add designs to reach the trade minimum.',
      'न्यूनतम राशि तक डिज़ाइन जोड़ें।',
    ),
    NOT_FOUND: t('This link is no longer available.', 'यह लिंक उपलब्ध नहीं है।'),
  };
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    wait(true);
    warn('');
    const buyer = Object.fromEntries(new FormData(event.currentTarget));
    try {
      if (!quote) {
        const result = await send<NonNullable<typeof quote>>({
          action: 'price',
          lines,
          buyer,
        });
        price(result);
        return;
      }
      requestKey.current ||= crypto.randomUUID();
      if (!trade && brand.retail) {
        void send({
          action: 'trackEvent',
          event: 'checkout',
          attribution,
        }).catch(() => undefined);
      }
      const intent = await send<Intent>({
        action: 'checkout',
        lines,
        buyer,
        key: requestKey.current,
        amount: quote.grand,
        attribution,
      });
      localStorage.setItem('track-' + intent.order, intent.token);
      localStorage.setItem('latest', intent.order);
      const sdk = () => (window as Window & { Razorpay?: Razorpay }).Razorpay;
      if (!sdk())
        await new Promise<void>((resolve, reject) => {
          const script = document.createElement('script');
          script.src = 'https://checkout.razorpay.com/v1/checkout.js';
          script.onload = () => resolve();
          script.onerror = () => reject(new Error('UNAVAILABLE'));
          document.head.append(script);
        });
      const Checkout = sdk();
      if (!Checkout) throw new Error('UNAVAILABLE');
      const handle = async (p: Payment) => {
        try {
          await send({
            action: 'confirm',
            payment: p.razorpay_payment_id,
            signature: p.razorpay_signature,
            order: intent.order,
            token: intent.token,
          });
        } finally {
          update([]);
          location.assign('/order/' + intent.order);
        }
      };
      new Checkout({
        key: intent.keyId,
        order_id: intent.provider,
        currency: 'INR',
        amount: intent.amount,
        name: brand.name,
        handler: (p: Payment) =>
          void handle(p).catch(() => warn('UNAVAILABLE')),
      }).open();
    } catch (e) {
      warn(e instanceof Error ? e.message : 'UNAVAILABLE');
      price(undefined);
    } finally {
      wait(false);
    }
  }
  const gated = trade && error === 'DEALER_REQUIRED';
  const [latest, last] = useState('');
  useEffect(() => {
    last(localStorage.getItem('latest') ?? '');
  }, [view]);
  return (
    <main
      className={'shop ' + (large ? 'large' : '')}
      data-theme={dark ? 'dark' : 'light'}
      style={{ '--jewel': brand.accent } as React.CSSProperties}
    >
      <header>
        <div className="wrap bar">
          <a className="wordmark" href={trade ? '/trade' : '/'}>
            {brand.logo && (
              <img width="38" height="38" alt="" src={brand.logo} />
            )}{' '}
            {brand.name}
          </a>
          <div className="actions">
            {brand.trade && brand.retail && (
              <a href={trade ? '/' : '/trade'}>
                {trade ? t('Retail', 'खुदरा') : t('Trade', 'थोक')}
              </a>
            )}
            <button
              onClick={() => {
                language(!hi);
                localStorage.setItem('locale', hi ? 'en' : 'hi');
              }}
            >
              {hi ? 'EN' : 'हिंदी'}
            </button>
            <button
              aria-label={'A+ ' + t('Large text', 'बड़े अक्षर')}
              aria-pressed={large}
              onClick={() => {
                scale(!large);
                localStorage.setItem('large', large ? 'no' : 'yes');
              }}
            >
              A+
            </button>
            <button
              aria-label={t('Dark mode', 'डार्क मोड')}
              aria-pressed={dark}
              onClick={() => {
                night(!dark);
                localStorage.setItem('mode', dark ? 'light' : 'dark');
              }}
            >
              {dark ? '☀' : '☾'}
            </button>
            {!share && !gated && !order && (!trade || !!data) && (
              <button className="solid" onClick={() => navigate('bag')}>
                {t('Bag', 'बैग')} ({count})
              </button>
            )}
          </div>
        </div>
      </header>
      {brand.preview && !order && (
        <div className="preview-bar no-print" role="status">
          <div className="wrap">
            {t(
              'Preview mode: live Razorpay checkout & custom domains unlock once store setup is completed.',
              'प्रीव्यू मोड: सेटअप पूरा होने के बाद ऑनलाइन भुगतान और कस्टम डोमेन चालू होंगे।',
            )}
          </div>
        </div>
      )}
      <section className="wrap body">
        {latest && !order && !trade && (
          <a className="track" href={'/order/' + latest}>
            {t('Track latest order', 'पिछला ऑर्डर देखें')} ↗
          </a>
        )}
        {view !== 'home' && !order && (
          <a
            className="back"
            href={trade ? '/trade' : '/'}
            onClick={(e) => {
              if (view === 'checkout' || view === 'bag' || view === 'item') {
                e.preventDefault();
                navigate(view === 'checkout' ? 'bag' : 'home');
              }
            }}
          >
            ← {view === 'checkout' ? t('Bag', 'बैग') : t('Collection', 'संग्रह')}
          </a>
        )}
        {error && !gated && (
          <p role="alert">
            {labels[error] ??
              t(
                'Could not complete the request. Please try again.',
                'अनुरोध पूरा नहीं हुआ। फिर कोशिश करें।',
              )}{' '}
            <button
              onClick={() => {
                if (order) location.reload();
                else refresh(retry + 1);
              }}
            >
              {t('Retry', 'फिर कोशिश करें')}
            </button>
          </p>
        )}
        {view === 'track' ? (
          <section className="panel">
            <h1>{t('Your order', 'आपका ऑर्डर')}</h1>
            <p>{labels[status] ?? status}</p>
            <small>{order}</small>
            <br />
            <button onClick={() => location.reload()}>
              {t('Check again', 'फिर जाँचें')}
            </button>
          </section>
        ) : gated ? (
          <section className="panel">
            <h1>{t('Dealer access', 'डीलर प्रवेश')}</h1>
            <p>
              {t(
                'Sign in to apply or view your approved wholesale rates.',
                'आवेदन या स्वीकृत थोक भाव देखने के लिए साइन इन करें।',
              )}
            </p>
            <a className="solid" href={dealerUrl}>
              {t('Continue', 'आगे बढ़ें')} →
            </a>
          </section>
        ) : view === 'campaign' && campaignData ? (
          <section className="campaign">
            <div className="hero-card">
              <div className="hero-copy">
                <span className="eyebrow">
                  {campaignData.page.eyebrow ||
                    t('Curated collection', 'विशेष संग्रह')}
                </span>
                <h1 ref={heading} tabIndex={-1}>
                  {hi && campaignData.page.headlineHi
                    ? campaignData.page.headlineHi
                    : campaignData.page.headline}
                </h1>
                {(campaignData.page.subheadline ||
                  campaignData.page.subheadlineHi) && (
                  <p>
                    {hi && campaignData.page.subheadlineHi
                      ? campaignData.page.subheadlineHi
                      : campaignData.page.subheadline}
                  </p>
                )}
                {campaignData.page.badge && (
                  <p className="pill">{campaignData.page.badge}</p>
                )}
                <div className="actions">
                  {campaignData.page.bundleCta &&
                  campaignData.items.length > 0 ? (
                    <button
                      className="solid"
                      onClick={() => addLook(campaignData.items)}
                    >
                      {t('Shop the look · Add all', 'पूरा सेट बैग में जोड़ें')} (
                      {campaignData.items.length})
                    </button>
                  ) : (
                    <a className="solid" href="#campaign-grid">
                      {hi && campaignData.page.ctaLabelHi
                        ? campaignData.page.ctaLabelHi
                        : campaignData.page.ctaLabel}
                    </a>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      if (navigator.share) {
                        void navigator
                          .share({ title: brand.name, url: location.href })
                          .catch(() => undefined);
                      } else {
                        void navigator.clipboard
                          ?.writeText(location.href)
                          .then(() => setCopied(true))
                          .catch(() => undefined);
                      }
                    }}
                  >
                    {copied
                      ? t('Link copied', 'लिंक कॉपी हुआ')
                      : t('Share', 'शेयर करें')}
                  </button>
                </div>
              </div>
              <div className="hero-media">
                {campaignData.page.videoId ? (
                  <iframe
                    className="video"
                    src={`https://www.youtube-nocookie.com/embed/${campaignData.page.videoId}`}
                    title={campaignData.page.headline}
                    allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                    allowFullScreen
                  />
                ) : campaignData.heroImage ? (
                  <img
                    className="photo"
                    src={campaignData.heroImage}
                    alt={campaignData.page.headline}
                  />
                ) : null}
              </div>
            </div>
            {campaignData.page.showTrust && (
              <div className="trust">
                <span>
                  {t('Flat shipping', 'डिलीवरी शुल्क')} {amount(brand.shipping)}
                </span>
                <span>{t('Live rack stock check', 'लाइव स्टॉक पुष्टि')}</span>
                <span>
                  {t('Encrypted Razorpay checkout', 'सुरक्षित Razorpay भुगतान')}
                </span>
                <a href="/size-guide">{t('Size guide', 'साइज़ गाइड')}</a>
              </div>
            )}
            <div id="campaign-grid" className="grid">
              {campaignData.items.map((p) => (
                <div className="piece" key={p.variant}>
                  <a
                    href={`/shop/${encodeURIComponent(p.category || 'all')}/${encodeURIComponent(p.sku)}`}
                  >
                    <Photo item={p} />
                    <span className="caption">{p.name}</span>
                    <small>
                      {p.colour} · {p.sku}
                    </small>
                    <span>
                      <b>{amount(p.price)}</b>{' '}
                      {p.hasOffer && p.mrp && <s>{amount(p.mrp)}</s>}
                    </span>
                  </a>
                  <button
                    className="solid"
                    onClick={() => {
                      change(p, 1);
                      navigate('bag');
                    }}
                  >
                    {t('Add to bag', 'बैग में जोड़ें')}
                  </button>
                </div>
              ))}
            </div>
            <nav>
              <a href="/shop">{t('All designs', 'सभी डिज़ाइन')}</a>
              <a href="/shop/new">{t('New arrivals', 'नए डिज़ाइन')}</a>
              <a href="/shop/bestsellers">{t('Best offers', 'बेस्ट ऑफ़र')}</a>
              <a href="/links">{t('Social links', 'सोशल लिंक')}</a>
              {campaignData.page.links.map((l) => (
                <a key={l.href + l.label} href={l.href}>
                  {l.label}
                </a>
              ))}
            </nav>
          </section>
        ) : view === 'links' && linksHub ? (
          <section className="panel bio">
            <span className="eyebrow">
              {t('Official links', 'आधिकारिक लिंक')}
            </span>
            <h1 ref={heading} tabIndex={-1}>
              {brand.name}
            </h1>
            {brand.social?.story && <p>{brand.social.story}</p>}
            {socialLinks(linksHub.social).length > 0 && (
              <div className="actions">
                {socialLinks(linksHub.social).map((s) => (
                  <a
                    key={s.label}
                    href={s.href}
                    target="_blank"
                    rel="noreferrer"
                  >
                    {s.label} ↗
                  </a>
                ))}
              </div>
            )}
            <div className="bio-links">
              <a className="solid" href="/shop">
                {t('Shop full collection', 'पूरा संग्रह देखें')} →
              </a>
              <a className="bio-link" href="/shop/new">
                {t('New arrivals', 'नए डिज़ाइन')} →
              </a>
              <a className="bio-link" href="/shop/bestsellers">
                {t('Best offers', 'बेस्ट ऑफ़र')} →
              </a>
              {linksHub.pages.map((p) => (
                <a className="bio-link" key={p.slug} href={'/p/' + p.slug}>
                  <span>
                    <small>{p.eyebrow || p.platform}</small>
                    <strong>
                      {hi && p.headlineHi ? p.headlineHi : p.headline}
                    </strong>
                  </span>
                  <span>→</span>
                </a>
              ))}
              {brand.trade && (
                <a className="bio-link" href="/trade">
                  {t('Wholesale trade portal', 'थोक व्यापार पोर्टल')} →
                </a>
              )}
              <a className="bio-link" href="/size-guide">
                {t('Size & length guide', 'साइज़ गाइड')} →
              </a>
            </div>
            {linksHub.categories.length > 0 && (
              <nav>
                {linksHub.categories.map((c) => (
                  <a key={c} href={'/shop/c/' + encodeURIComponent(c)}>
                    {c}
                  </a>
                ))}
              </nav>
            )}
            {linksHub.items.length > 0 && (
              <div className="grid">
                {linksHub.items.map((p) => (
                  <a
                    className="piece"
                    key={p.variant}
                    href={`/shop/${encodeURIComponent(p.category || 'all')}/${encodeURIComponent(p.sku)}`}
                  >
                    <Photo item={p} />
                    <span className="caption">{p.name}</span>
                    <span>
                      <b>{amount(p.price)}</b>
                    </span>
                  </a>
                ))}
              </div>
            )}
          </section>
        ) : view === 'info' && infoSlug && isInfoSlug(infoSlug) ? (
          (() => {
            const doc = infoPageContent(infoSlug, brand);
            return (
              <article className="panel">
                <h1 ref={heading} tabIndex={-1}>
                  {hi ? doc.titleHi : doc.title}
                </h1>
                <p>{hi ? doc.introHi : doc.intro}</p>
                {doc.sections.map((sec) => (
                  <section key={sec.h}>
                    <h2>{hi ? sec.hHi : sec.h}</h2>
                    <p>{hi ? sec.pHi : sec.p}</p>
                  </section>
                ))}
                <a className="solid" href="/shop">
                  {t('Browse collection', 'संग्रह देखें')} →
                </a>
              </article>
            );
          })()
        ) : view === 'home' ? (
          <>
            <div className="intro">
              <div>
                <span className="eyebrow">
                  {trade
                    ? t('Trade catalogue', 'थोक कैटलॉग')
                    : t('Jewellery', 'आभूषण')}
                </span>
                <h1 ref={heading} tabIndex={-1}>
                  {sheet
                    ? t('Line sheet', 'रेट सूची')
                    : category || t('The collection', 'संग्रह')}
                </h1>
              </div>
              {!sheet && (
                <input
                  type="search"
                  placeholder={t(
                    'Search designs, colours or codes',
                    'डिज़ाइन, रंग या कोड खोजें',
                  )}
                  aria-label={t('Search', 'खोजें')}
                  value={query}
                  onChange={(e) => {
                    search(e.target.value);
                    move(0);
                  }}
                />
              )}
            </div>
            {trade && !share && data && (
              <div className="bar no-print">
                <span>
                  {t('Minimum order', 'न्यूनतम ऑर्डर')} {amount(brand.minimum)}
                </span>
                <button
                  onClick={() => {
                    printSheet(!sheet);
                    set(undefined);
                  }}
                >
                  {sheet ? t('Collection', 'संग्रह') : t('Line sheet', 'रेट सूची')}
                </button>
                {sheet && (
                  <button onClick={() => window.print()}>
                    {t('Print / Save PDF', 'प्रिंट / PDF सेव करें')}
                  </button>
                )}
              </div>
            )}
            {!data && !error && (
              <p role="status">
                {t('Loading designs…', 'डिज़ाइन लोड हो रहे हैं…')}
              </p>
            )}
            {data && (
              <>
                {!sheet && !trade && (
                  <nav className="no-print">
                    <a href="/shop/new">{t('New arrivals', 'नए डिज़ाइन')}</a>
                    <a href="/shop/bestsellers">
                      {t('Best offers', 'बेस्ट ऑफ़र')}
                    </a>
                    <a href="/catalog">
                      {t('Catalogue & PDF', 'कैटलॉग और PDF')}
                    </a>
                    <a href="/links">{t('Social links', 'सोशल लिंक')}</a>
                  </nav>
                )}
                {!sheet && (
                  <nav className="no-print">
                    {['', ...data.categories].map((c) => (
                      <button
                        key={c}
                        aria-pressed={c === category}
                        onClick={() => {
                          filter(c);
                          setSubcategory('');
                          setStyleFilter('');
                          setSort(undefined);
                          move(0);
                        }}
                      >
                        {c || t('All designs', 'सभी डिज़ाइन')}
                      </button>
                    ))}
                  </nav>
                )}
                {!sheet && renderFacetToolbar(false)}
                {!data.items.length && (
                  <div className="empty-state">
                    <p>
                      {subcategory && category
                        ? t(
                            `No in-stock designs tagged under ${subcategory} yet.`,
                            `${subcategory} में अभी कोई स्टॉक डिज़ाइन उपलब्ध नहीं है।`,
                          )
                        : t(
                            'No designs found. Try another search or filter.',
                            'डिज़ाइन नहीं मिला। फ़िल्टर या खोज बदलें।',
                          )}
                    </p>
                    {(subcategory || activeFilterCount > 0) && (
                      <button
                        type="button"
                        onClick={() => {
                          if (subcategory) {
                            setSubcategory('');
                            move(0);
                          } else {
                            clearAllFilters();
                          }
                        }}
                      >
                        {subcategory && category
                          ? t(`See all ${category}`, `${category} के सभी देखें`)
                          : t('Reset filters', 'फ़िल्टर साफ़ करें')}
                      </button>
                    )}
                  </div>
                )}
                <div className={sheet ? 'grid sheet' : gridClass(layout)}>
                  {data.items.map((p) => renderTile(p, { lineMode: sheet }))}
                </div>
                {!sheet && data.total > 24 && (
                  <div className="bar no-print">
                    <button disabled={!page} onClick={() => move(page - 1)}>
                      ← {t('Previous', 'पिछला')}
                    </button>
                    {page + 1} / {Math.ceil(data.total / 24)}
                    <button
                      disabled={(page + 1) * 24 >= data.total}
                      onClick={() => move(page + 1)}
                    >
                      {t('Next', 'अगला')} →
                    </button>
                  </div>
                )}
              </>
            )}
          </>
        ) : view === 'catalog' ? (
          <section className="catalogue-view">
            <div className="catalogue-cover">
              <div>
                <span className="eyebrow">
                  {brand.name} · {t('Curated Catalogue', 'विशेष कैटलॉग')}
                </span>
                <h1 ref={heading} tabIndex={-1}>
                  {pickedSkus.length
                    ? `${pickedSkus.length} ${t('Selected Designs', 'चुने हुए डिज़ाइन')}`
                    : subcategory ||
                      category ||
                      t('Full Collection', 'पूरा संग्रह')}
                </h1>
                <p>
                  {data
                    ? `${pickedSkus.length || data.total} ${t('designs', 'डिज़ाइन')}`
                    : ''}
                  {brand.social?.city ? ` · ${brand.social.city}` : ''}
                  {brand.social?.phone ? ` · +91 ${brand.social.phone}` : ''}
                </p>
              </div>
              <div className="no-print cover-search">
                <input
                  type="search"
                  placeholder={t(
                    'Search designs, colours or codes',
                    'डिज़ाइन, रंग या कोड खोजें',
                  )}
                  aria-label={t('Search', 'खोजें')}
                  value={query}
                  onChange={(e) => {
                    search(e.target.value);
                    move(0);
                  }}
                />
              </div>
            </div>
            <div className="share-bar no-print">
              <button
                type="button"
                className={picking ? 'solid' : ''}
                aria-pressed={picking}
                onClick={() => {
                  setPicking((v) => !v);
                  if (picking) setPicks([]);
                }}
              >
                {picking
                  ? t('✓ Selecting — tap pieces', '✓ चुनें — डिज़ाइन टैप करें')
                  : t('Select pieces to share', 'शेयर करने के लिए डिज़ाइन चुनें')}
              </button>
              {picking && data && (
                <>
                  <button
                    type="button"
                    disabled={!allOnPage && merged.length > 250}
                    onClick={() =>
                      setPicks(
                        allOnPage
                          ? picks.filter(
                              (p) => !pageItems.some((i) => i.sku === p.sku),
                            )
                          : merged,
                      )
                    }
                  >
                    {allOnPage
                      ? t('Clear page', 'पेज हटाएँ')
                      : t('Select page', 'सभी चुनें') + ` (${data.items.length})`}
                  </button>
                  <small>
                    {pickedSkus.length} / 250 {t('selected', 'चुने')}
                  </small>
                </>
              )}
              {!trade && !share && (
                <button
                  type="button"
                  onClick={() =>
                    window.open(
                      'https://wa.me/?text=' +
                        encodeURIComponent(
                          brand.name +
                            ' · ' +
                            t('Catalogue', 'कैटलॉग') +
                            '\n' +
                            buildCatalogHref(pickedSkus),
                        ),
                      '_blank',
                      'noopener,noreferrer',
                    )
                  }
                >
                  WhatsApp ↗
                </button>
              )}
              <button
                type="button"
                onClick={() => copyText(buildCatalogHref(pickedSkus))}
              >
                {copied
                  ? t('Link copied ✓', 'लिंक कॉपी हुआ ✓')
                  : pickedSkus.length
                    ? t(
                        `Copy link (${pickedSkus.length})`,
                        `लिंक कॉपी (${pickedSkus.length})`,
                      )
                    : t('Copy link', 'लिंक कॉपी करें')}
              </button>
              <button
                type="button"
                onClick={() =>
                  shareLink(
                    buildCatalogHref(pickedSkus),
                    `${brand.name} · ${t('Catalogue', 'कैटलॉग')}`,
                  )
                }
              >
                {t('Share', 'शेयर करें')}
              </button>
              <button
                type="button"
                className="solid"
                disabled={!data?.items.length && !picks.length}
                onClick={() => window.print()}
              >
                {pickedSkus.length
                  ? t('Print / Save PDF', 'प्रिंट / PDF सेव करें') +
                    ' (' +
                    pickedSkus.length +
                    ')'
                  : t('Print this page / PDF', 'यह पेज प्रिंट / PDF')}
              </button>
            </div>
            {!!picks.length && (
              <div className={gridClass(layout) + ' print-shortlist'}>
                {picks.map((p) => (
                  <article className="piece" key={p.sku}>
                    <Photo item={p} />
                    <strong>{p.name}</strong>
                    <div>
                      {p.sku} · {p.colour}
                    </div>
                    {!p.hidePrice && <b>{amount(p.price)}</b>}
                  </article>
                ))}
              </div>
            )}
            {!data && !error && (
              <p role="status">
                {t('Loading catalogue…', 'कैटलॉग लोड हो रहा है…')}
              </p>
            )}
            {data && (
              <>
                {renderFacetToolbar(true)}
                {!!picks.length && (
                  <div
                    className="picked-rail no-print"
                    aria-label={t('Selected designs', 'चुने डिज़ाइन')}
                  >
                    {picks.map((p) => (
                      <button
                        type="button"
                        key={p.sku}
                        onClick={() => togglePick(p)}
                        aria-label={t('Remove', 'हटाएँ') + ' ' + p.sku}
                      >
                        <Photo item={p} />
                        {p.sku} ×
                      </button>
                    ))}
                  </div>
                )}
                <div
                  className={
                    gridClass(layout) + (picks.length ? ' no-print' : '')
                  }
                >
                  {data.items.map((p) =>
                    renderTile(p, {
                      selectable: true,
                      lineMode: layout === 'linesheet',
                    }),
                  )}
                </div>
                {data.total > 24 && (
                  <div className="bar no-print">
                    <button disabled={!page} onClick={() => move(page - 1)}>
                      ← {t('Previous', 'पिछला')}
                    </button>
                    {page + 1} / {Math.ceil(data.total / 24)}
                    <button
                      disabled={(page + 1) * 24 >= data.total}
                      onClick={() => move(page + 1)}
                    >
                      {t('Next', 'अगला')} →
                    </button>
                  </div>
                )}
              </>
            )}
          </section>
        ) : view === 'shared' && sharedCatalog ? (
          (() => {
            const visibleShared = sharedCatalog.items.filter(
              (i) =>
                (!sharedCategory || i.category === sharedCategory) &&
                [i.name, i.sku, i.category, i.colour, i.style]
                  .join(' ')
                  .toLowerCase()
                  .includes(sharedSearch.trim().toLowerCase()),
            );
            const shareTitle =
              hi && sharedCatalog.share.titleHi
                ? sharedCatalog.share.titleHi
                : sharedCatalog.share.title;
            return (
              <section className="catalogue-view">
                <div className="catalogue-cover">
                  <div>
                    <span className="eyebrow">
                      {brand.name} ·{' '}
                      {!sharedCatalog.share.showPrices
                        ? t('VIP Lookbook', 'वीआईपी लुकबुक')
                        : sharedCatalog.share.channel === 'trade'
                          ? t('Wholesale Catalogue', 'थोक कैटलॉग')
                          : t('Retail Catalogue', 'खुदरा कैटलॉग')}
                    </span>
                    <h1 ref={heading} tabIndex={-1}>
                      {shareTitle}
                    </h1>
                    {sharedCatalog.share.note && (
                      <p>{sharedCatalog.share.note}</p>
                    )}
                    <small>
                      {visibleShared.length} {t('designs', 'डिज़ाइन')} ·{' '}
                      {t('Valid until', 'मान्य')}{' '}
                      {new Date(
                        sharedCatalog.share.expiresAt,
                      ).toLocaleDateString(hi ? 'hi-IN' : 'en-IN')}
                    </small>
                  </div>
                </div>
                <div className="share-bar no-print">
                  <button type="button" onClick={() => copyText(location.href)}>
                    {copied
                      ? t('Link copied ✓', 'लिंक कॉपी हुआ ✓')
                      : t('Copy link', 'लिंक कॉपी करें')}
                  </button>
                  <button
                    type="button"
                    onClick={() => shareLink(location.href, shareTitle)}
                  >
                    {t('Share', 'शेयर करें')}
                  </button>
                  <button
                    type="button"
                    aria-pressed={showQr}
                    onClick={() => setShowQr((q) => !q)}
                  >
                    {showQr ? t('Hide QR', 'QR छुपाएँ') : t('QR Code', 'QR कोड')}
                  </button>
                  <button
                    type="button"
                    className="solid"
                    onClick={() => window.print()}
                  >
                    {t('Print / Save PDF', 'प्रिंट / PDF सेव करें')}
                  </button>
                  <div className="layout-switch">
                    {(['lookbook', 'grid', 'linesheet'] as const).map((m) => (
                      <button
                        key={m}
                        type="button"
                        aria-pressed={layout === m}
                        onClick={() => setLayout(m)}
                      >
                        {m === 'lookbook'
                          ? t('Lookbook', 'लुकबुक')
                          : m === 'linesheet'
                            ? t('Sheet', 'शीट')
                            : t('Grid', 'ग्रिड')}
                      </button>
                    ))}
                  </div>
                </div>
                {showQr && (
                  <div className="qr-card no-print">
                    <img
                      src={sharedCatalog.qr}
                      width={160}
                      height={160}
                      alt={t('Catalogue QR code', 'कैटलॉग QR कोड')}
                    />
                    <div>
                      <strong>{shareTitle}</strong>
                      <p>
                        {t(
                          'Scan on any phone camera to open this catalogue.',
                          'फ़ोन कैमरे से स्कैन करके यह कैटलॉग खोलें।',
                        )}
                      </p>
                      <a
                        className="solid"
                        href={sharedCatalog.qr}
                        download={`${brand.name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-catalogue-qr.svg`}
                      >
                        {t('Download QR SVG', 'QR डाउनलोड करें')}
                      </a>
                    </div>
                  </div>
                )}
                <div className="bar no-print">
                  <input
                    type="search"
                    aria-label={t('Search this collection', 'इस संग्रह में खोजें')}
                    placeholder={t(
                      'Design, colour or SKU',
                      'डिज़ाइन, रंग या SKU',
                    )}
                    value={sharedSearch}
                    onChange={(e) => searchShared(e.target.value)}
                  />
                  <small role="status">
                    {visibleShared.length} / {sharedCatalog.items.length}{' '}
                    {t('designs', 'डिज़ाइन')}
                  </small>
                  {(sharedSearch || sharedCategory) && (
                    <button
                      onClick={() => {
                        searchShared('');
                        setSharedCategory('');
                      }}
                    >
                      {t('Show all', 'सभी दिखाएँ')}
                    </button>
                  )}
                </div>
                {sharedCatalog.categories.length > 1 && (
                  <nav className="no-print">
                    {['', ...sharedCatalog.categories].map((c) => (
                      <button
                        type="button"
                        key={c}
                        aria-pressed={c === sharedCategory}
                        onClick={() => setSharedCategory(c)}
                      >
                        {c || t('All', 'सभी')}
                      </button>
                    ))}
                  </nav>
                )}
                <div className={gridClass(layout)}>
                  {visibleShared.map((p) =>
                    renderTile(p, {
                      lineMode: layout === 'linesheet',
                      hideShopActions: !sharedCatalog.share.showPrices,
                    }),
                  )}
                </div>
              </section>
            );
          })()
        ) : view === 'item' && item ? (
          <section className="detail">
            <Photo item={item} />
            <div>
              <span className="eyebrow">
                {item.category}
                {item.subcategory ? ` › ${item.subcategory}` : ''} · {item.sku}
              </span>
              <h1 ref={heading} tabIndex={-1}>
                {item.name}
              </h1>
              <p>
                {[item.description, item.colour, item.polish, item.size]
                  .filter(Boolean)
                  .join(' · ')}
              </p>
              <h2>
                {item.hidePrice ? (
                  t('Price on request', 'भाव के लिए संपर्क करें')
                ) : (
                  <>
                    {amount(item.price)}{' '}
                    {item.hasOffer && item.mrp && <s>{amount(item.mrp)}</s>}
                  </>
                )}
              </h2>
              {item.colours && item.colours.length > 1 && (
                <div className="no-print">
                  <small>{t('Finish options', 'अन्य रंग')}</small>
                  <nav>
                    {item.colours.map((c) => (
                      <button
                        key={c.variant}
                        type="button"
                        aria-pressed={item.sku === c.sku}
                        onClick={() =>
                          open({
                            ...item,
                            variant: c.variant,
                            sku: c.sku,
                            colour: c.colour,
                            price: item.hidePrice ? 0 : c.price,
                            image: c.image ?? item.image,
                          })
                        }
                      >
                        <span
                          className="tone-dot"
                          style={{ background: swatchTone(c.colour) }}
                          aria-hidden="true"
                        />
                        {c.colour}
                      </button>
                    ))}
                  </nav>
                </div>
              )}
              <div className="actions no-print">
                {!share && !item.hidePrice && (
                  <button
                    className="solid"
                    onClick={() => {
                      change(item, 1);
                      navigate('bag');
                    }}
                  >
                    {t('Add to bag', 'बैग में जोड़ें')}
                  </button>
                )}
                <button type="button" onClick={() => toggleSave(item)}>
                  {isSaved(item)
                    ? t('Saved ♥', 'पसंदीदा ♥')
                    : t('Save ♡', 'सहेजें ♡')}
                </button>
                <button
                  type="button"
                  onClick={() =>
                    shareLink(
                      `${location.origin}/shop/${encodeURIComponent(item.category || 'all')}/${encodeURIComponent(item.sku)}`,
                      item.name,
                    )
                  }
                >
                  {copied
                    ? t('Copied ✓', 'कॉपी हुआ ✓')
                    : t('Share design', 'डिज़ाइन शेयर करें')}
                </button>
              </div>
            </div>
          </section>
        ) : view === 'bag' ? (
          <section className="panel">
            <h1 ref={heading} tabIndex={-1}>
              {t('Your bag', 'आपका बैग')}
            </h1>
            {status && <p role="status">{status}</p>}
            {!bag.length && !status && (
              <p>{t('Your bag is empty.', 'बैग खाली है।')}</p>
            )}
            {bag.map((p) => (
              <div className="row" key={p.variant}>
                <div>
                  <b>{p.name}</b>
                  <small>
                    {p.colour} · {p.sku}
                  </small>
                </div>
                <div className="actions">
                  <button
                    aria-label={'− ' + p.name}
                    onClick={() => change(p, -1)}
                  >
                    −
                  </button>
                  {p.pieces}
                  <button
                    aria-label={'+ ' + p.name}
                    onClick={() => change(p, 1)}
                  >
                    +
                  </button>
                </div>
                <b>{amount(p.price * p.pieces)}</b>
              </div>
            ))}
            {!!count && (
              <>
                <div className="bar">
                  <h2>{t('Subtotal', 'उप-कुल')}</h2>
                  <b>{amount(subtotal)}</b>
                </div>
                <p>
                  {trade
                    ? t('Minimum order', 'न्यूनतम ऑर्डर') +
                      ' ' +
                      amount(brand.minimum)
                    : t('Shipping', 'डिलीवरी') + ' ' + amount(brand.shipping)}
                </p>
                <button
                  className="solid"
                  disabled={busy || (trade && subtotal < brand.minimum)}
                  onClick={async () => {
                    if (!trade) {
                      navigate('checkout');
                      return;
                    }
                    wait(true);
                    requestKey.current ||= crypto.randomUUID();
                    try {
                      await send({
                        action: 'quote',
                        lines,
                        key: requestKey.current,
                      });
                      report(t('Quote requested', 'भाव का अनुरोध भेजा'));
                      update([]);
                    } catch (e) {
                      warn(e instanceof Error ? e.message : 'UNAVAILABLE');
                    } finally {
                      wait(false);
                    }
                  }}
                >
                  {trade
                    ? t('Request quote', 'भाव माँगें')
                    : t('Checkout', 'चेकआउट')}
                </button>
              </>
            )}
          </section>
        ) : (
          <form
            className="panel"
            onSubmit={submit}
            onChange={() => {
              price(undefined);
              requestKey.current = '';
            }}
          >
            <h1 ref={heading} tabIndex={-1}>
              {t('Delivery', 'डिलीवरी')}
            </h1>
            <label>
              {t('Full name', 'पूरा नाम')}
              <input required name="name" maxLength={100} autoComplete="name" />
            </label>
            <label>
              {t('Mobile number', 'मोबाइल नंबर')}
              <input
                name="phone"
                inputMode="numeric"
                pattern="[6-9][0-9]{9}"
                autoComplete="tel-national"
                required
              />
            </label>
            <label>
              {t('Address and PIN code', 'पता और पिन कोड')}
              <input name="address" minLength={6} maxLength={100} required />
            </label>
            <label>
              {t('State or union territory', 'राज्य या केंद्रशासित प्रदेश')}
              <select name="state" required defaultValue="">
                <option disabled value="">
                  {t('Choose state', 'राज्य चुनें')}
                </option>
                {states.map(
                  (s, i) =>
                    s && (
                      <option value={String(i + 1).padStart(2, '0')} key={i}>
                        {s.split('|')[hi ? 1 : 0]}
                      </option>
                    ),
                )}
              </select>
            </label>
            {quote && (
              <div>
                <p>
                  {t('Items', 'सामान')} {amount(quote.goods)} ·{' '}
                  {t('Shipping', 'डिलीवरी')} {amount(brand.shipping)}
                </p>
                <p>
                  {t('Included GST', 'शामिल GST')}{' '}
                  {amount(quote.igst + quote.sgst + quote.cgst)} ·{' '}
                  {t('Round-off', 'राउंडिंग')} {amount(quote.round)}
                </p>
                <b>
                  {t('Total', 'कुल')} {amount(quote.grand)}
                </b>
                <p>
                  {t(
                    'The shop confirms stock after payment. If declined, the shop will issue a refund.',
                    'भुगतान के बाद दुकान स्टॉक की पुष्टि करेगी। अस्वीकार होने पर दुकान रिफ़ंड करेगी।',
                  )}
                </p>
              </div>
            )}
            <button className="solid" disabled={busy}>
              {quote
                ? t('Pay', 'भुगतान') + ' ' + amount(quote.grand)
                : t('Review total', 'कुल देखें')}
            </button>
          </form>
        )}
      </section>
      <footer className="site-footer">
        <div className="wrap footer-grid">
          <div>
            <strong>{brand.name}</strong>
            <p>
              {brand.social?.story ||
                t(
                  'Verified jewellery storefront powered by Newvora.',
                  'न्यू एरा ज्वेल्स द्वारा संचालित सत्यापित आभूषण स्टोर।',
                )}
            </p>
            {socialLinks(brand.social).length > 0 && (
              <div className="actions">
                {socialLinks(brand.social).map((s) => (
                  <a
                    key={s.label}
                    href={s.href}
                    target="_blank"
                    rel="noreferrer"
                  >
                    {s.label}
                  </a>
                ))}
              </div>
            )}
          </div>
          <div>
            <small>{t('Shop', 'खरीदारी')}</small>
            <a href="/shop">{t('All designs', 'सभी डिज़ाइन')}</a>
            <a href="/shop/new">{t('New arrivals', 'नए डिज़ाइन')}</a>
            <a href="/shop/bestsellers">{t('Best offers', 'बेस्ट ऑफ़र')}</a>
            <a href="/catalog">{t('Share catalogue', 'कैटलॉग शेयर करें')}</a>
            <a href="/links">{t('Social links', 'सोशल लिंक')}</a>
            {brand.trade && (
              <a href="/trade">{t('Wholesale trade', 'थोक व्यापार')}</a>
            )}
          </div>
          <div>
            <small>{t('Information', 'जानकारी')}</small>
            <a href="/about">{t('About us', 'हमारे बारे में')}</a>
            <a href="/shipping">{t('Shipping policy', 'डिलीवरी नीति')}</a>
            <a href="/returns">{t('Returns & refunds', 'रिटर्न और रिफ़ंड')}</a>
            <a href="/size-guide">{t('Size guide', 'साइज़ गाइड')}</a>
            <a href="/faq">{t('FAQ', 'सवाल-जवाब')}</a>
            <a href="/contact">{t('Contact', 'संपर्क')}</a>
            <a href="/privacy">{t('Privacy', 'गोपनीयता')}</a>
            <a href="/terms">{t('Terms', 'नियम')}</a>
          </div>
        </div>
      </footer>
      {quickView && (
        <div
          className="drawer-backdrop no-print"
          onClick={() => setQuickView(undefined)}
        >
          <aside
            className="drawer"
            role="dialog"
            aria-modal="true"
            aria-label={quickView.name}
            onClick={(e) => e.stopPropagation()}
          >
            {(() => {
              const selectedColour = quickVariant
                ? quickView.colours?.find((c) => c.sku === quickVariant)
                : undefined;
              const activeQuick: SiteCard = selectedColour
                ? {
                    ...quickView,
                    variant: selectedColour.variant,
                    sku: selectedColour.sku,
                    colour: selectedColour.colour,
                    price: quickView.hidePrice ? 0 : selectedColour.price,
                    image: selectedColour.image ?? quickView.image,
                    polish: selectedColour.polish ?? quickView.polish,
                    size: selectedColour.size ?? quickView.size,
                  }
                : quickView;
              return (
                <>
                  <div className="bar">
                    <span className="eyebrow">
                      {activeQuick.category} · {activeQuick.sku}
                    </span>
                    <button
                      type="button"
                      onClick={() => setQuickView(undefined)}
                    >
                      ✕ {t('Close', 'बंद करें')}
                    </button>
                  </div>
                  <Photo item={activeQuick} />
                  <h2>{activeQuick.name}</h2>
                  <p>
                    {[
                      activeQuick.subcategory,
                      activeQuick.style,
                      activeQuick.colour,
                      activeQuick.polish,
                      activeQuick.size,
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </p>
                  {activeQuick.hidePrice ? (
                    <p>
                      <b>{t('Price on request', 'भाव के लिए संपर्क करें')}</b>
                    </p>
                  ) : (
                    <p>
                      <b>{amount(activeQuick.price)}</b>{' '}
                      {activeQuick.hasOffer && activeQuick.mrp && (
                        <>
                          <s>{amount(activeQuick.mrp)}</s>{' '}
                          <small>
                            {t('Save', 'बचत')} {amount(activeQuick.savings)} (
                            {activeQuick.offerPct}%)
                          </small>
                        </>
                      )}
                    </p>
                  )}
                  {quickView.colours && quickView.colours.length > 1 && (
                    <nav aria-label={t('Colours', 'रंग')}>
                      {quickView.colours.map((c) => (
                        <button
                          key={c.variant}
                          type="button"
                          aria-pressed={activeQuick.sku === c.sku}
                          onClick={() => setQuickVariant(c.sku)}
                        >
                          <span
                            className="tone-dot"
                            style={{ background: swatchTone(c.colour) }}
                            aria-hidden="true"
                          />
                          {c.colour}
                        </button>
                      ))}
                    </nav>
                  )}
                  <div className="actions">
                    {!share && !activeQuick.hidePrice && (
                      <button
                        type="button"
                        className="solid"
                        onClick={() => {
                          change(activeQuick, 1);
                          setQuickView(undefined);
                          navigate('bag');
                        }}
                      >
                        {t('Add to bag', 'बैग में जोड़ें')}
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => toggleSave(activeQuick)}
                    >
                      {isSaved(activeQuick)
                        ? t('Saved ♥', 'पसंदीदा ♥')
                        : t('Save ♡', 'सहेजें ♡')}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setQuickView(undefined);
                        openDetail(activeQuick);
                      }}
                    >
                      {t('Full details', 'पूरी जानकारी')} →
                    </button>
                  </div>
                </>
              );
            })()}
          </aside>
        </div>
      )}
      {savedOpen && (
        <div
          className="drawer-backdrop no-print"
          onClick={() => setSavedOpen(false)}
        >
          <aside
            className="drawer"
            role="dialog"
            aria-modal="true"
            aria-label={t('Saved designs', 'पसंदीदा डिज़ाइन')}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="bar">
              <h2>
                {t('Saved designs', 'पसंदीदा डिज़ाइन')} ({saved.length})
              </h2>
              <button type="button" onClick={() => setSavedOpen(false)}>
                ✕ {t('Close', 'बंद करें')}
              </button>
            </div>
            {!saved.length ? (
              <p>
                {t(
                  'Tap ♡ on any design to shortlist pieces and build a custom shareable catalogue.',
                  'किसी भी डिज़ाइन पर ♡ दबाएँ और अपनी पसंद की सूची बनाएँ।',
                )}
              </p>
            ) : (
              <>
                {saved.map((p) => (
                  <div className="row" key={p.variant}>
                    <div>
                      <b>{p.name}</b>
                      <small>
                        {p.colour} · {p.sku} ·{' '}
                        {p.hidePrice ? t('On request', 'पूछें') : amount(p.price)}
                      </small>
                    </div>
                    <div className="actions">
                      {!share && !p.hidePrice && (
                        <button
                          type="button"
                          onClick={() => {
                            change(p, 1);
                            setSavedOpen(false);
                            navigate('bag');
                          }}
                        >
                          + {t('Bag', 'बैग')}
                        </button>
                      )}
                      <button
                        type="button"
                        aria-label={'Remove ' + p.name}
                        onClick={() => toggleSave(p)}
                      >
                        ✕
                      </button>
                    </div>
                  </div>
                ))}
                <div className="actions">
                  {!share && !trade && (
                    <button
                      type="button"
                      className="solid"
                      onClick={() => addLook(saved.filter((s) => !s.hidePrice))}
                    >
                      {t('Add all to bag', 'सभी बैग में जोड़ें')}
                    </button>
                  )}
                  {!trade && (
                    <a
                      href={
                        '/catalog?skus=' +
                        encodeURIComponent(saved.map((s) => s.sku).join(','))
                      }
                      onClick={() => setSavedOpen(false)}
                    >
                      {t('Open as catalogue', 'कैटलॉग के रूप में खोलें')} →
                    </a>
                  )}
                </div>
              </>
            )}
          </aside>
        </div>
      )}
    </main>
  );
}

const states =
  'Jammu and Kashmir|जम्मू और कश्मीर,Himachal Pradesh|हिमाचल प्रदेश,Punjab|पंजाब,Chandigarh|चंडीगढ़,Uttarakhand|उत्तराखंड,Haryana|हरियाणा,Delhi|दिल्ली,Rajasthan|राजस्थान,Uttar Pradesh|उत्तर प्रदेश,Bihar|बिहार,Sikkim|सिक्किम,Arunachal Pradesh|अरुणाचल प्रदेश,Nagaland|नागालैंड,Manipur|मणिपुर,Mizoram|मिजोरम,Tripura|त्रिपुरा,Meghalaya|मेघालय,Assam|असम,West Bengal|पश्चिम बंगाल,Jharkhand|झारखंड,Odisha|ओडिशा,Chhattisgarh|छत्तीसगढ़,Madhya Pradesh|मध्य प्रदेश,Gujarat|गुजरात,,Dadra and Nagar Haveli and Daman and Diu|दादरा नगर हवेली और दमन दीव,Maharashtra|महाराष्ट्र,,Karnataka|कर्नाटक,Goa|गोवा,Lakshadweep|लक्षद्वीप,Kerala|केरल,Tamil Nadu|तमिलनाडु,Puducherry|पुदुचेरी,Andaman and Nicobar Islands|अंडमान और निकोबार,Telangana|तेलंगाना,Andhra Pradesh|आंध्र प्रदेश,Ladakh|लद्दाख'.split(
    ',',
  );
