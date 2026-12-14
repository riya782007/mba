'use client';
import type { SiteCard } from '@mba/contracts';
import { type FormEvent, useEffect, useRef, useState } from 'react';
export type Brand = {
  name: string;
  accent: string;
  retail: boolean;
  trade: boolean;
  minimum: number;
  shipping: number;
  logo?: string;
};
type Page = { items: SiteCard[]; categories: string[]; total: number };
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
}: {
  brand: Brand;
  path: string[];
  dealerUrl: string;
  initialItem?: SiteCard;
}) {
  const trade = path[0] === 'trade' || (!brand.retail && brand.trade);
  const channel = trade ? 'trade' : 'retail';
  const storage = 'bag-' + channel;
  const initialCategory =
    path[0] === 'shop' && path[1] === 'c' && path[2]
      ? decodeURIComponent(path[2])
      : '';
  const [hi, language] = useState(false),
    [dark, night] = useState(false),
    [large, scale] = useState(false);
  const t = (a: string, b: string) => (hi ? b : a);
  const [data, set] = useState<Page>(),
    [bag, cart] = useState<Line[]>([]),
    [query, search] = useState(''),
    [category, filter] = useState(initialCategory),
    [page, move] = useState(0);
  const [view, go] = useState(
      initialItem ? 'item' : path[0] === 'checkout' ? 'checkout' : 'home',
    ),
    [item, open] = useState<SiteCard | undefined>(initialItem),
    [error, warn] = useState(''),
    [busy, wait] = useState(false),
    [status, report] = useState(''),
    [retry, refresh] = useState(0);
  const [ready, start] = useState(false),
    [share, shareKey] = useState(''),
    [sheet, printSheet] = useState(
      path[0] === 'trade' && path[1] === 'line-sheet',
    );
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
    if (!ready) return;
    let active = true;
    const timer = setTimeout(
      () => {
        warn('');
        const cmd = sheet
          ? { action: 'sheet' }
          : {
              action: 'catalogue',
              channel,
              query,
              category: category || undefined,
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
  }, [ready, page, channel, query, category, retry, share, sheet]);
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
      const intent = await send<Intent>({
        action: 'checkout',
        lines,
        buyer,
        key: requestKey.current,
        amount: quote.grand,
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
              aria-label={t('Large text', 'बड़े अक्षर')}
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
      <section className="wrap body">
        {latest && !order && !trade && (
          <a className="track" href={'/order/' + latest}>
            {t('Track latest order', 'पिछला ऑर्डर देखें')} ↗
          </a>
        )}
        {view !== 'home' && !order && (
          <button
            className="back"
            onClick={() => navigate(view === 'checkout' ? 'bag' : 'home')}
          >
            ← {view === 'checkout' ? t('Bag', 'बैग') : t('Collection', 'संग्रह')}
          </button>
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
              <div className="bar">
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
                {!sheet && (
                  <nav>
                    {['', ...data.categories].map((c) => (
                      <button
                        key={c}
                        aria-pressed={c === category}
                        onClick={() => {
                          filter(c);
                          move(0);
                        }}
                      >
                        {c || t('All designs', 'सभी डिज़ाइन')}
                      </button>
                    ))}
                  </nav>
                )}
                {!data.items.length && (
                  <p>
                    {t(
                      'No designs found. Try another search.',
                      'डिज़ाइन नहीं मिला। फिर खोजें।',
                    )}
                  </p>
                )}
                <div className={sheet ? 'grid sheet' : 'grid'}>
                  {data.items.map((p) => (
                    <button
                      className="piece"
                      key={p.variant}
                      onClick={() => {
                        open(p);
                        navigate('item');
                      }}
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
                      {sheet && p.colours && p.colours.length > 1 && (
                        <small>
                          {p.colours
                            .map((c) => `${c.colour} (${amount(c.price)})`)
                            .join(' · ')}
                        </small>
                      )}
                    </button>
                  ))}
                </div>
                {!sheet && data.total > 24 && (
                  <div className="bar">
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
        ) : view === 'item' && item ? (
          <section className="detail">
            <Photo item={item} />
            <div>
              <span className="eyebrow">
                {item.category} · {item.sku}
              </span>
              <h1 ref={heading} tabIndex={-1}>
                {item.name}
              </h1>
              <p>
                {item.description} · {item.colour}
              </p>
              <h2>
                {amount(item.price)}{' '}
                {item.hasOffer && item.mrp && <s>{amount(item.mrp)}</s>}
              </h2>
              {!share && (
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
    </main>
  );
}

const states =
  'Jammu and Kashmir|जम्मू और कश्मीर,Himachal Pradesh|हिमाचल प्रदेश,Punjab|पंजाब,Chandigarh|चंडीगढ़,Uttarakhand|उत्तराखंड,Haryana|हरियाणा,Delhi|दिल्ली,Rajasthan|राजस्थान,Uttar Pradesh|उत्तर प्रदेश,Bihar|बिहार,Sikkim|सिक्किम,Arunachal Pradesh|अरुणाचल प्रदेश,Nagaland|नागालैंड,Manipur|मणिपुर,Mizoram|मिजोरम,Tripura|त्रिपुरा,Meghalaya|मेघालय,Assam|असम,West Bengal|पश्चिम बंगाल,Jharkhand|झारखंड,Odisha|ओडिशा,Chhattisgarh|छत्तीसगढ़,Madhya Pradesh|मध्य प्रदेश,Gujarat|गुजरात,,Dadra and Nagar Haveli and Daman and Diu|दादरा नगर हवेली और दमन दीव,Maharashtra|महाराष्ट्र,,Karnataka|कर्नाटक,Goa|गोवा,Lakshadweep|लक्षद्वीप,Kerala|केरल,Tamil Nadu|तमिलनाडु,Puducherry|पुदुचेरी,Andaman and Nicobar Islands|अंडमान और निकोबार,Telangana|तेलंगाना,Andhra Pradesh|आंध्र प्रदेश,Ladakh|लद्दाख'.split(
    ',',
  );
