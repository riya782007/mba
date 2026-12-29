'use client';

import { type Checkout, type membership, TERMS_VERSION } from '@mba/contracts';
import { format } from '@mba/money';
import { useLocale, useTranslations } from 'next-intl';
import { useEffect, useRef, useState } from 'react';
import type { z } from 'zod';

import { isSfxEnabled, playSfx, setSfxEnabled } from '../lib/sfx';
import { ArrowSwap, OdometerNumber, Reveal, RollLabel } from './motion';
import {
  computeTraderRoi,
  CUSTOM_AUTOMATIONS,
  NEWVORA_CONTACT,
  PACKAGE_TIERS,
  WORKFLOW_CHAIN,
} from './trader-model';

type MembershipData = z.infer<typeof membership>;
type ShopView = MembershipData['shops'][number];
type SendCheckout = (x: Checkout) => Promise<void>;

const inr = (rupees: number) =>
  format({ currency: 'INR', amountMinor: BigInt(rupees * 100) });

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
  const [weeklyBills, setWeeklyBills] = useState(8);
  const [dailyCounter, setDailyCounter] = useState(18);
  const [dailySales, setDailySales] = useState(42000);
  const [agreed, setAgreed] = useState(false);
  const [needsAgree, setNeedsAgree] = useState(false);
  const agreeBox = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setSfx(isSfxEnabled());
  }, []);

  const shop: ShopView | undefined = data.shops.find((s) => s.id === shopId);
  const roi = computeTraderRoi({
    weeklyPurchaseBills: weeklyBills,
    dailyCounterBills: dailyCounter,
    dailyCounterSalesInr: dailySales,
  });

  const livePrice = (code: string) => data.prices.find((p) => p.code === code);
  const buildPrice = livePrice('build');
  const websitePrice = livePrice('website');
  const erpPrice = livePrice('erp');
  const suitePrice = livePrice('erp_suite');

  function toggleSfx() {
    const next = !sfx;
    setSfx(next);
    setSfxEnabled(next);
    if (next) playSfx('tap');
  }

  function startPlan(code: Checkout['code']) {
    if (!shop?.owner || busy) return;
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
                disabled={busy}
                value={shop?.id ?? ''}
                onChange={(e) => {
                  playSfx('tap');
                  setAgreed(false);
                  setNeedsAgree(false);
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
            {sfx
              ? bi('Sound: On', 'साउंड: चालू')
              : bi('Sound: Muted', 'साउंड: बंद')}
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

      <section className="plansHero">
        <div>
          <p className="plansEyebrow">
            {shop ? `${shop.name} · ` : ''}
            {bi(
              'Connaught Place & All-India Jewellery Operating System',
              'ज्वेलरी व्यापार के लिए संपूर्ण AI व बिलिंग सिस्टम',
            )}
          </p>
          <h1>{t('plans')}</h1>
          <p className="plansLead">
            {bi(
              'Zero build cost on core modules. Start with ₹2,000 AI Labels, scale into ₹5,000 Counter Billing + Staff Guard, or unlock the full ₹8,000 Inventory Chain.',
              'मुख्य मॉड्यूल पर कोई बिल्डिंग चार्ज नहीं। ₹2,000 AI लेबल से शुरू करें, ₹5,000 बिलिंग POS जोड़ें, या ₹8,000 संपूर्ण कॉम्बो अनलॉक करें।',
            )}
          </p>
        </div>
        {shop && (
          <div className="plansStatusCard">
            <strong>{shop.name}</strong>
            <div className="nejChips">
              {shop.features.length ? (
                shop.features.map((f) => <span key={f}>{t(f)}</span>)
              ) : (
                <span>{bi('Ready for activation', 'शुरू करने के लिए तैयार')}</span>
              )}
            </div>
            {shop.days >= 1 && shop.days <= 3 && shop.status === 'trial' && (
              <p>{t('reminder', { days: shop.days })}</p>
            )}
          </div>
        )}
      </section>

      {notice}

      {/* Interconnected System Flow */}
      <Reveal as="section" className="chainBand">
        <div className="sectionHead">
          <h2>
            {bi(
              'One Connected Chain — No Re-Entry Anywhere',
              'एक जुड़ा हुआ सिस्टम — दुबारा एंट्री बिल्कुल नहीं',
            )}
          </h2>
          <p>
            {bi(
              'Every stage feeds the next automatically: bill photos create stickers, stickers drive 1-scan bills, bills update stock, and stock fills your online catalogue.',
              'हर चरण अगले से जुड़ा है: बिल फोटो से स्टिकर, स्टिकर से 1-स्कैन बिल, बिल से स्टॉक और स्टॉक से ऑनलाइन कैटलॉग।',
            )}
          </p>
        </div>
        <div className="chainGrid">
          {WORKFLOW_CHAIN.map((node) => {
            const unlocked = shop?.features.includes(node.feature) ?? false;
            return (
              <a
                key={node.step}
                href={
                  shop
                    ? `${node.href}?shop=${encodeURIComponent(shop.id)}`
                    : '/orgs'
                }
                className={'chainNode' + (unlocked ? ' unlocked' : '')}
                onClick={() => playSfx('tap')}
              >
                <span className="chainStep">{node.step}</span>
                <strong>{bi(node.titleEn, node.titleHi)}</strong>
                <small>{bi(node.detailEn, node.detailHi)}</small>
                <em className="chainState">
                  {unlocked
                    ? bi('Active ✓', 'सक्रिय ✓')
                    : bi('Unlock below', 'नीचे अनलॉक करें')}
                </em>
              </a>
            );
          })}
        </div>
      </Reveal>

      {/* Interactive ROI Estimator */}
      <Reveal as="section" className="roiCard" delayMs={60}>
        <div className="roiInputs">
          <h2 id="roi-heading">
            {bi(
              'Your Shop ROI Before You Pay ₹1',
              '₹1 देने से पहले अपनी दुकान की बचत देखें',
            )}
          </h2>
          <p>
            {bi(
              'Adjust your real shop volume to calculate hours saved and discount/stock leakage protected every month.',
              'अपनी दुकान के रोज़ाना बिल और बिक्री के अनुसार मासिक बचत की गणना करें।',
            )}
          </p>
          <div className="roiSliders">
            <label>
              <span>
                {bi('Purchase bills / week', 'खरीद बिल / सप्ताह')}:{' '}
                <b>{weeklyBills}</b>
              </span>
              <input
                type="range"
                min={1}
                max={40}
                value={weeklyBills}
                onChange={(e) => setWeeklyBills(Number(e.target.value))}
              />
            </label>
            <label>
              <span>
                {bi('Counter bills / day', 'काउंटर बिल / दिन')}:{' '}
                <b>{dailyCounter}</b>
              </span>
              <input
                type="range"
                min={2}
                max={120}
                value={dailyCounter}
                onChange={(e) => setDailyCounter(Number(e.target.value))}
              />
            </label>
            <label>
              <span>
                {bi('Avg daily sales (₹)', 'दैनिक बिक्री (₹)')}:{' '}
                <b>{inr(dailySales)}</b>
              </span>
              <input
                type="range"
                min={5000}
                max={300000}
                step={5000}
                value={dailySales}
                onChange={(e) => setDailySales(Number(e.target.value))}
              />
            </label>
          </div>
        </div>
        <div className="roiMetrics">
          <div className="roiPrimaryMetric">
            <span>{bi('Estimated Monthly Return', 'अनुमानित मासिक लाभ')}</span>
            <strong>
              <OdometerNumber
                value={inr(roi.totalMonthlyValueInr)}
                label={bi('Estimated Monthly Return', 'अनुमानित मासिक लाभ')}
              />
            </strong>
            <small>
              {bi(
                `${roi.paybackMultiple5k}x return on ₹5k plan · ${roi.paybackMultiple8k}x on ₹8k combo`,
                `₹5k प्लान पर ${roi.paybackMultiple5k}x व ₹8k कॉम्बो पर ${roi.paybackMultiple8k}x रिटर्न`,
              )}
            </small>
          </div>
          <div className="roiSubGrid">
            <div>
              <span>{bi('Staff Hours Saved', 'बचे हुए घंटे / माह')}</span>
              <strong>
                <OdometerNumber
                  value={`${roi.hoursSavedPerMonth} hrs`}
                  delayMs={120}
                />
              </strong>
            </div>
            <div>
              <span>{bi('Discount & Stock Guard', 'छूट व स्टॉक सुरक्षा')}</span>
              <strong>
                <OdometerNumber
                  value={inr(roi.leakageSavedInr)}
                  delayMs={240}
                />
              </strong>
            </div>
          </div>
        </div>
      </Reveal>

      {/* 3 Core Monthly Packages: 2k / 5k / 8k */}
      <fieldset disabled={busy} className="plansFieldset">
        {shop?.owner && (
          <div
            className={'plansAgree' + (needsAgree && !agreed ? ' needed' : '')}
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
        <div className="tierGrid">
          {PACKAGE_TIERS.map((tier) => {
            const p = livePrice(tier.code);
            const recommended = roi.recommendedTier === tier.code;
            const net = p ? paise(p.net) : inr(tier.priceNetInr);
            const gross = p ? paise(p.amount) : inr(tier.priceNetInr);
            // GST is added only when Newvora is registered; the API decides.
            const taxed = !!p && p.amount !== p.net;
            return (
              <section
                key={tier.code}
                className={
                  'nejCard tierCard' +
                  (tier.featured ? ' tierFeatured' : '') +
                  (recommended ? ' tierRecommended' : '')
                }
              >
                <div className="tierTop">
                  <span className="tierBadge">
                    {bi(tier.badgeEn, tier.badgeHi)}
                  </span>
                  {recommended && (
                    <span className="tierMatch">
                      {bi('Best ROI for you', 'आपके लिए सर्वोत्तम')}
                    </span>
                  )}
                </div>
                <h2>{bi(tier.titleEn, tier.titleHi)}</h2>
                <div className="tierPriceBlock">
                  <strong>{net}</strong>
                  <span>
                    /{bi('month', 'माह')}
                    {taxed
                      ? ' · ' +
                        gross +
                        ' ' +
                        bi('incl. 18% GST', '18% GST सहित')
                      : ' · ' +
                        bi(
                          'final price, no GST added',
                          'अंतिम कीमत, कोई GST नहीं',
                        )}
                  </span>
                </div>
                <p>{bi(tier.summaryEn, tier.summaryHi)}</p>
                <p className="tierChainNote">
                  {bi(tier.chainNoteEn, tier.chainNoteHi)}
                </p>
                <p className="tierRatio">{bi(tier.ratioEn, tier.ratioHi)}</p>
                <ul className="tierList">
                  {tier.features.map((f, i) => (
                    <li key={i}>✓ {bi(f.en, f.hi)}</li>
                  ))}
                </ul>
                {shop?.owner && p ? (
                  <div className="tierActions">
                    <button
                      type="button"
                      className="primary"
                      onClick={() => startPlan(tier.code)}
                    >
                      {t('checkout')} · {gross}
                    </button>
                    <a
                      href={NEWVORA_CONTACT.phoneHref}
                      className="zeroMdrLink"
                      onClick={() => playSfx('tap')}
                    >
                      {bi(
                        `Save 2%+ gateway fee: Direct UPI/Bank (${NEWVORA_CONTACT.phoneDisplay})`,
                        `2%+ गेटवे शुल्क बचाएं: डायरेक्ट UPI/बैंक (${NEWVORA_CONTACT.phoneDisplay})`,
                      )}
                    </a>
                  </div>
                ) : !shop ? (
                  <div className="tierActions">
                    <a
                      href="/orgs"
                      className="primaryCallBtn"
                      onClick={() => playSfx('tap')}
                    >
                      {bi(
                        'Open Workspace to Activate →',
                        'सक्रिय करने के लिए वर्कस्पेस खोलें →',
                      )}
                    </a>
                  </div>
                ) : (
                  <p className="tierReadonly">
                    {bi(
                      'Shop owner activates billing from this counter.',
                      'दुकान मालिक यहाँ से प्लान सक्रिय कर सकते हैं।',
                    )}
                  </p>
                )}
              </section>
            );
          })}
        </div>

        {/* Website Upsell Band */}
        <section className="nejCard websiteUpsell">
          <div className="upsellMediaWrap">
            <img
              src="/media/card-storefront.jpg"
              alt=""
              className="upsellThumb"
              loading="lazy"
              decoding="async"
            />
            <div>
              <span className="tierBadge">{t('website')}</span>
              <h2>
                {bi(
                  'Launch Retail + B2B Wholesale Website on Your Domain',
                  'अपने डोमेन पर रिटेल + होलसेल वेबसाइट लॉन्च करें',
                )}
              </h2>
              <p>
                {bi(
                  'Preview live on <shop>.newvora.in free during our store visit. Ready-to-share curated jewellery lookbooks, inquiry capture, VIP margin hiding, and custom domain checkout.',
                  'स्टोर विज़िट पर <shop>.newvora.in पर लाइव प्रीव्यू देखें। कस्टम डोमेन, VIP होलसेल कीमतें और शेयर करने योग्य कैटलॉग लिंक शामिल।',
                )}
              </p>
              <div className="upsellNums">
                <span>
                  <b>
                    {buildPrice
                      ? paise(buildPrice.net)
                      : bi('Ask for price', 'कीमत पूछें')}
                  </b>{' '}
                  {buildPrice && buildPrice.amount !== buildPrice.net
                    ? bi(
                        'one-time custom setup (+18% GST)',
                        'एक बार सेटअप शुल्क (+18% GST)',
                      )
                    : bi('one-time custom setup', 'एक बार सेटअप शुल्क')}
                </span>
                <span>
                  <b>
                    {websitePrice
                      ? paise(websitePrice.net)
                      : bi('Ask for price', 'कीमत पूछें')}
                  </b>
                  /
                  {bi(
                    'month hosting & live catalogue sync',
                    'माह होस्टिंग व लाइव सिंक',
                  )}
                </span>
              </div>
            </div>
          </div>
          {shop?.owner && (
            <div className="upsellButtons">
              {buildPrice && (
                <button
                  type="button"
                  className="primary"
                  onClick={() => startPlan('build')}
                >
                  {t('build')} · {paise(buildPrice.amount)}
                </button>
              )}
              {websitePrice && (
                <button type="button" onClick={() => startPlan('website')}>
                  {t('website')} · {paise(websitePrice.amount)}/mo
                </button>
              )}
            </div>
          )}
        </section>

        {/* ERP plans: stock, purchase, sales, GST and accounts for the whole business */}
        {(erpPrice || suitePrice) && (
          <section className="nejCard erpPlans">
            <span className="tierBadge">{bi('Full ERP', 'पूरा ERP')}</span>
            <h2>
              {bi(
                'Run purchase, stock, sales, GST and accounts in one place',
                'खरीद, स्टॉक, बिक्री, GST और हिसाब एक जगह',
              )}
            </h2>
            <div className="erpPlanRow">
              {erpPrice && (
                <div>
                  <h3>{t('erp')}</h3>
                  <p>
                    {bi(
                      'The ERP books: items, sites, purchase, stock, sales, GST and accounts.',
                      'ERP बही: आइटम, साइट, खरीद, स्टॉक, बिक्री, GST और हिसाब।',
                    )}
                  </p>
                  <strong>{paise(erpPrice.amount)}</strong>
                  <span>/{bi('month', 'माह')}</span>
                  {shop?.owner && (
                    <button type="button" onClick={() => startPlan('erp')}>
                      {t('checkout')} · {paise(erpPrice.amount)}
                    </button>
                  )}
                </div>
              )}
              {suitePrice && (
                <div>
                  <h3>{t('erp_suite')}</h3>
                  <p>
                    {bi(
                      'Includes AI labels, counter billing and catalogue stock. Website access is sold separately.',
                      'ERP के साथ AI लेबल, काउंटर बिलिंग और कैटलॉग स्टॉक। वेबसाइट अलग से लें।',
                    )}
                  </p>
                  <strong>{paise(suitePrice.amount)}</strong>
                  <span>/{bi('month', 'माह')}</span>
                  {shop?.owner && (
                    <button
                      type="button"
                      className="primary"
                      onClick={() => startPlan('erp_suite')}
                    >
                      {t('checkout')} · {paise(suitePrice.amount)}
                    </button>
                  )}
                </div>
              )}
            </div>
          </section>
        )}
      </fieldset>

      {/* Bespoke AI, Automation & Customizations Concierge (from newvora.in) */}
      <section className="conciergeCard" aria-labelledby="concierge-title">
        <div className="conciergeHead">
          <div>
            <span className="tierBadge">
              {bi(
                'Newvora Custom AI Studio · Delhi',
                'Newvora कस्टम AI स्टूडियो · दिल्ली',
              )}
            </span>
            <h2 id="concierge-title">
              {bi(
                'Want Custom AI Workflows, Automations, or Custom Reports?',
                'कस्टम AI ऑटोमेशन, खास वर्कफ़्लो या रिपोर्ट चाहिए?',
              )}
            </h2>
            <p>
              {bi(
                'Every jewellery house operates differently. Call Riya directly for custom Tally/Busy bridges, AI lead follow-ups, daily owner digests, or custom ERP rules built around your counter.',
                'हर ज्वेलरी व्यापार अलग होता है। कस्टम Tally/Busy सिंक, AI लीड रिप्लाई, या सुबह की मालिक रिपोर्ट के लिए सीधे रिया से बात करें।',
              )}
            </p>
          </div>
          <div className="conciergeCtas">
            <a
              className="primaryCallBtn roll-btn"
              href={NEWVORA_CONTACT.phoneHref}
              onClick={() => playSfx('tap')}
            >
              <RollLabel
                text={`${bi('Call', 'कॉल करें')} ${NEWVORA_CONTACT.phoneDisplay}`}
              />
            </a>
            <a
              className="secondaryBtn"
              href={NEWVORA_CONTACT.bookingHref}
              target="_blank"
              rel="noreferrer"
              onClick={() => playSfx('tap')}
            >
              <span>{bi('Book 30-min call', '30-मिनट कॉल बुक करें')}</span>
              <ArrowSwap />
            </a>
            <a
              className="secondaryBtn"
              href={NEWVORA_CONTACT.emailHref}
              onClick={() => playSfx('tap')}
            >
              {NEWVORA_CONTACT.email}
            </a>
          </div>
        </div>
        <div className="automationGrid">
          {CUSTOM_AUTOMATIONS.map((item) => (
            <article key={item.titleEn} className="automationItem">
              <h3>{bi(item.titleEn, item.titleHi)}</h3>
              <p>{bi(item.detailEn, item.detailHi)}</p>
            </article>
          ))}
        </div>
      </section>
      <footer className="plansFooter">
        {shop && (
          <a href={'/account/plan?shop=' + encodeURIComponent(shop.id)}>
            {bi('Plan, payments and usage', 'प्लान, भुगतान और उपयोग')}
          </a>
        )}
        <a href="/terms">{bi('Terms', 'शर्तें')}</a>
        <a href="/privacy">{bi('Privacy', 'गोपनीयता')}</a>
        <a href="/refunds">{bi('Refunds', 'रिफंड')}</a>
      </footer>
    </main>
  );
}
