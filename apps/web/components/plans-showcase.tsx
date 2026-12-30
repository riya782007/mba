'use client';

import './shop-plans.css';

import { type Checkout, type membership, TERMS_VERSION } from '@mba/contracts';
import { format } from '@mba/money';
import { useLocale, useTranslations } from 'next-intl';
import { useEffect, useRef, useState } from 'react';
import type { z } from 'zod';

import { isSfxEnabled, playSfx, setSfxEnabled } from '../lib/sfx';
import { PlanFit } from './plan-fit';
import { SetupEstimator } from './setup-estimator';
import { CORE_PLANS, NEWVORA_CONTACT } from './trader-model';

type MembershipData = z.infer<typeof membership>;
type ShopView = MembershipData['shops'][number];
type SendCheckout = (x: Checkout) => Promise<void>;

const paise = (amountMinor: number) =>
  format({ currency: 'INR', amountMinor: BigInt(amountMinor) });

export function PlansShowcase({
  wanted = '',
  data,
  busy,
  notice,
  send,
}: {
  wanted?: string;
  data: MembershipData;
  busy: boolean;
  notice: React.ReactNode;
  send: SendCheckout;
}) {
  const t = useTranslations('nej');
  const locale = useLocale();
  const bi = (en: string, hi: string) => (locale === 'hi' ? hi : en);

  const [large, setLarge] = useState(false);
  const [sfx, setSfx] = useState(true);
  const [shopId, setShopId] = useState(wanted || data.shops[0]?.id || '');
  const [selected, choose] =
    useState<(typeof CORE_PLANS)[number]['code']>('labels');
  const [setupBusy, setSetupBusy] = useState(false);
  const [agreed, setAgreed] = useState(false);
  const [needsAgree, setNeedsAgree] = useState(false);
  const agreeBox = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setSfx(isSfxEnabled());
  }, []);

  const shop: ShopView | undefined = data.shops.find((s) => s.id === shopId);
  const livePrice = (code: string) => data.prices.find((p) => p.code === code);
  const current = CORE_PLANS.find((t) => t.code === selected) ?? CORE_PLANS[2];
  const order = shop?.orders?.find(
    (code) => code !== 'website' && code !== 'build',
  );
  const site = livePrice('website'),
    build = livePrice('build'),
    price = livePrice(current.code);
  const quote = (code: string) => {
    const p = livePrice(code);
    return p ? paise(p.amount) : '—';
  };
  const rate = (code: string) => {
    const p = livePrice(code);
    return p ? paise(p.net) : '—';
  };
  const websiteOrder = shop?.orders?.includes('website');
  const building = shop?.orders?.includes('build');
  const siteStep = shop?.built ? 'website' : 'build';
  const disabled = !shop?.owner || shop.suspended || busy || setupBusy;
  const perMonth = bi('/month', '/माह');
  const account = '/' + locale + '/account/plan?shop=' + shopId;
  function toggleSfx() {
    const next = !sfx;
    setSfx(next);
    setSfxEnabled(next);
    if (next) playSfx('tap');
  }

  function startPlan(code: Checkout['code']) {
    if (!shop?.owner || disabled) return;
    const price = livePrice(code);
    if (!price) return;
    if (!agreed) {
      setNeedsAgree(true);
      agreeBox.current?.focus();
      agreeBox.current?.scrollIntoView({ block: 'center', behavior: 'smooth' });
      return;
    }
    playSfx('tap');
    void send({
      shop: shop.id,
      code: price.code,
      version: price.version,
      terms: TERMS_VERSION,
    });
  }

  if (wanted && !shop)
    return (
      <main className="nej standalone plansHub">
        <p role="alert">
          {bi(
            'This shop is unavailable. Open your shop to choose a plan.',
            'यह दुकान उपलब्ध नहीं है। प्लान चुनने के लिए अपनी दुकान खोलें।',
          )}
        </p>
        <a href="/orgs">{bi('My shop', 'मेरी दुकान')}</a>
      </main>
    );
  return (
    <main className={'nej standalone plansHub' + (large ? ' large' : '')}>
      <header className="plansTopBar">
        <div className="nejLogo">
          <svg
            aria-hidden="true"
            width="35"
            height="35"
            viewBox="0 0 40 40"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.6"
          >
            <path d="M20 2 37 16 20 38 3 16Z M3 16H37 M20 2 12 16 20 38 28 16Z" />
          </svg>
          Newvora
        </div>
        <div className="plansUtilities">
          {data.shops.length > 1 && (
            <label className="plansShopPick">
              <span className="srOnly">{bi('Shop', 'दुकान')}</span>
              <select
                disabled={busy || setupBusy}
                value={shop?.id ?? ''}
                onChange={(e) => {
                  playSfx('tap');
                  setAgreed(false);
                  setNeedsAgree(false);
                  choose('labels');
                  setShopId(e.target.value);
                  const url = new URL(window.location.href);
                  url.searchParams.set('shop', e.target.value);
                  window.history.replaceState(window.history.state, '', url);
                }}
              >
                {data.shops.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </label>
          )}
          <button type="button" aria-pressed={sfx} onClick={toggleSfx}>
            {sfx ? bi('Sound on', 'ध्वनि चालू') : bi('Sound off', 'ध्वनि बंद')}
          </button>
          <button
            type="button"
            aria-pressed={large}
            onClick={() => {
              playSfx('tap');
              setLarge(!large);
            }}
          >
            {t('large')}
          </button>
          <a href="/orgs" onClick={() => playSfx('tap')}>
            {bi('Workspace', 'वर्कस्पेस')} →
          </a>
        </div>
      </header>

      <section className="fit-heading">
        <div>
          <span>
            {shop?.name}{' '}
            {shop?.status === 'trial'
              ? ' · ' +
                bi(
                  `Trial · ${shop.days} days left`,
                  `ट्रायल · ${shop.days} दिन बाकी`,
                )
              : ''}
          </span>
          <h1>{bi('Choose a shop plan', 'दुकान का प्लान चुनें')}</h1>
        </div>
        {shop && (
          <a href={account}>
            {bi('Billing, usage & terms', 'बिलिंग, उपयोग और शर्तें')} ↗
          </a>
        )}
      </section>
      {notice}
      {!shop ? (
        <a className="primary" href="/orgs">
          {bi(
            'Create a shop to see current prices',
            'मौजूदा दाम देखने के लिए दुकान बनाएँ',
          )}
        </a>
      ) : (
        <>
          <details className="choice-helper">
            <summary>
              {bi(
                'Find a plan by task and check the payback',
                'काम के हिसाब से प्लान और फ़ायदा देखें',
              )}
            </summary>
            <PlanFit
              key={shop.id}
              hi={locale === 'hi'}
              rates={Object.fromEntries(
                data.prices.map((p) => [p.code, p.amount]),
              )}
              built={shop.built ?? false}
              disabled={busy || setupBusy}
              choose={(code) => {
                choose(code);
                setNeedsAgree(false);
                setAgreed(false);
                document.getElementById('chosen-tier')?.focus();
              }}
            />
          </details>
          <fieldset disabled={busy || setupBusy} className="fit-grid">
            <div
              className="fit-list"
              role="group"
              aria-label={bi('Monthly plans', 'मासिक प्लान')}
            >
              {CORE_PLANS.map((tier) => (
                <button
                  key={tier.code}
                  type="button"
                  aria-pressed={selected === tier.code}
                  onClick={() => {
                    choose(tier.code);
                    setNeedsAgree(false);
                    setAgreed(false);
                    playSfx('tap');
                  }}
                >
                  <span>
                    <b>{bi(tier.title[0], tier.title[1])}</b>
                    <small>{bi(tier.task[0], tier.task[1])}</small>
                  </span>
                  <span>
                    {rate(tier.code)}
                    <small>{perMonth}</small>
                  </span>
                </button>
              ))}
              <small>
                {bi(
                  'Prices before any applicable GST. Select a plan to see the total.',
                  'लागू GST से पहले के दाम। कुल राशि देखने के लिए प्लान चुनें।',
                )}
              </small>
            </div>
            <section className="fit-detail" aria-live="polite">
              <div className="fit-heading">
                <h2 id="chosen-tier" tabIndex={-1}>
                  {bi(current.title[0], current.title[1])}
                </h2>
                <strong>
                  {quote(current.code)}
                  <small>{perMonth}</small>
                </strong>
              </div>
              {price && price.net !== price.amount && (
                <small>
                  {rate(current.code)} + {paise(price.amount - price.net)} GST
                </small>
              )}
              <p className="fit-who">{bi(current.who[0], current.who[1])}</p>
              {price && (
                <p className="fit-payback">
                  {bi(
                    'To cover the monthly fee over 26 workdays, aim to save ',
                    '26 कार्यदिवस में मासिक शुल्क निकालने के लिए रोज़ ',
                  )}
                  <b>{paise(Math.ceil(price.amount / 26))}</b>
                  {bi(' per day.', ' बचाने का लक्ष्य रखें।')}
                </p>
              )}
              <ul>
                {current.features.map((f) => (
                  <li key={f[0]}>{bi(f[0], f[1])}</li>
                ))}
              </ul>
              {current.code === 'erp' && (
                <p>
                  {bi(
                    'The ERP counter is included. Choose Jewellery Suite for the separate shop POS and labels.',
                    'ERP काउंटर शामिल है। दुकान POS और लेबल के लिए ज्वेलरी सुइट चुनें।',
                  )}
                </p>
              )}
              {!shop.owner ? (
                <p>
                  {bi(
                    'Only the owner can subscribe.',
                    'सिर्फ़ मालिक सदस्यता ले सकते हैं।',
                  )}
                </p>
              ) : shop.suspended ? (
                <p>{bi('Shop suspended', 'दुकान निलंबित है')}</p>
              ) : order ? (
                <div>
                  <p>
                    {bi('Existing order', 'मौजूदा ऑर्डर')} · {t(order)}
                  </p>
                  <a href={account}>{bi('Review subscription', 'सदस्यता देखें')}</a>
                  <a href={NEWVORA_CONTACT.bookingHref}>
                    {bi('Discuss a change', 'बदलाव के लिए बात करें')}
                  </a>
                </div>
              ) : (
                <>
                  <button
                    className="primary"
                    type="button"
                    disabled={!price || disabled}
                    onClick={() => startPlan(current.code)}
                  >
                    {t('checkout')} · {quote(current.code)}
                    {perMonth}
                  </button>
                </>
              )}
              <p>
                {bi(
                  'Website access is sold separately.',
                  'वेबसाइट की सदस्यता अलग है।',
                )}
              </p>
            </section>
            <div className="fit-terms">
              {shop?.owner && (
                <div
                  className={
                    'plansAgree' + (needsAgree && !agreed ? ' needed' : '')
                  }
                >
                  <label>
                    <input
                      ref={agreeBox}
                      type="checkbox"
                      checked={agreed}
                      aria-describedby={
                        needsAgree && !agreed ? 'agree-hint' : undefined
                      }
                      onChange={(e) => {
                        setAgreed(e.target.checked);
                        if (e.target.checked) setNeedsAgree(false);
                      }}
                    />
                    <span>
                      {bi('I agree to the ', 'मैं ')}
                      <a href="/terms" target="_blank" rel="noreferrer">
                        {bi('Terms of service', 'सेवा की शर्तों')}
                      </a>
                      {', '}
                      <a href="/privacy" target="_blank" rel="noreferrer">
                        {bi('Privacy policy', 'गोपनीयता नीति')}
                      </a>
                      {bi(' and ', ' और ')}
                      <a href="/refunds" target="_blank" rel="noreferrer">
                        {bi('Refund policy', 'रिफंड नीति')}
                      </a>
                      {bi('.', ' से सहमत हूँ।')}
                    </span>
                  </label>
                  {needsAgree && !agreed && (
                    <p id="agree-hint" role="alert">
                      {bi(
                        'Tick this box to continue to payment.',
                        'भुगतान पर जाने के लिए यह बॉक्स चुनें।',
                      )}
                    </p>
                  )}
                </div>
              )}
            </div>
          </fieldset>
          {site && build && (
            <section className="fit-online">
              <div>
                <span>{bi('Optional website', 'वैकल्पिक वेबसाइट')}</span>
                <h2>
                  {bi(
                    'Share a collection and take orders',
                    'कैटलॉग शेयर करें और ऑर्डर लें',
                  )}
                </h2>
                <p>
                  {bi(
                    'Retail and wholesale storefront with share links and PDFs.',
                    'रिटेल और थोक वेबसाइट, शेयर लिंक और PDF।',
                  )}
                </p>
                <p>
                  {shop.built ? (
                    bi('Setup paid', 'सेटअप का भुगतान हुआ')
                  ) : building ? (
                    bi('Setup pending', 'सेटअप लंबित')
                  ) : (
                    <>
                      {bi('One-time setup', 'एक बार सेटअप')}{' '}
                      <b>{quote('build')}</b>
                    </>
                  )}
                  {' · '}
                  {bi('Then', 'फिर')}{' '}
                  <b>
                    {quote('website')}
                    {perMonth}
                  </b>
                </p>
                {price && (
                  <small>
                    {bi(
                      current.title[0] + ' + website, two subscriptions',
                      current.title[1] + ' और वेबसाइट, दो सदस्यताएँ',
                    )}{' '}
                    · {paise(price.amount + site.amount)}
                    {perMonth} {bi('after setup', 'सेटअप के बाद')}
                  </small>
                )}
              </div>
              <div>
                {shop.owner && !websiteOrder && (!building || shop.built) && (
                  <button
                    type="button"
                    disabled={disabled}
                    onClick={() => startPlan(siteStep)}
                  >
                    {shop.built
                      ? bi('Start website plan', 'वेबसाइट प्लान शुरू करें')
                      : bi('Website setup', 'वेबसाइट सेटअप')}{' '}
                    · {quote(siteStep)}
                  </button>
                )}
                {websiteOrder || (building && !shop.built) ? (
                  <a href={account}>
                    {bi('Check website order', 'वेबसाइट ऑर्डर देखें')}
                  </a>
                ) : null}
                <a href={NEWVORA_CONTACT.bookingHref}>
                  {bi('Book a free setup call', 'मुफ़्त सेटअप कॉल बुक करें')} ↗
                </a>
              </div>
            </section>
          )}
          <SetupEstimator
            key={JSON.stringify([shop.id, shop.built, building, build?.amount])}
            shopId={shop.id}
            owner={shop.owner && !shop.suspended}
            blocked={busy}
            chargeGst={data.prices.some((p) => p.amount > p.net)}
            onBusy={setSetupBusy}
            websiteOrdered={!!(building || shop.built)}
            shopName={shop.name}
            websiteInr={build ? Math.round(build.net / 100) : undefined}
          />
        </>
      )}
    </main>
  );
}
