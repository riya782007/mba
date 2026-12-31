'use client';

import '../landing.css';
import '../demo/demo.css';
import '../shop-plans.css';
import './pages.css';

import {
  type Feature,
  listPrices,
  PAUSE_DAYS_PER_YEAR,
  planAccess,
  SETUP_ITEMS,
} from '@mba/contracts';
import { useState } from 'react';

import { SymbolIcon } from '../billing/symbol';
import { CountUp, Reveal, type T } from '../demo/demo-page';
import { Icon } from '../icon';
import { PlanFit } from '../plan-fit';
import { SetupEstimator } from '../setup-estimator';
import { CORE_PLANS } from '../trader-model';
import { SiteFooter } from './site-footer';

const inr = (n: number) => '₹' + Math.round(n).toLocaleString('en-IN');
const setupPrice = (id: string) =>
  SETUP_ITEMS.find((i) => i.id === id)?.unitInr ?? 0;

export function PricingPage({ locale }: { locale: string }) {
  const hi = locale === 'hi';
  const i = hi ? 1 : 0;
  const t: T = (en, h) => (hi ? h : en);
  const p = hi ? '/hi' : '/en';
  const trial =
    '/auth/login?' +
    new URLSearchParams({ signup: '1', returnTo: hi ? '/hi/orgs' : '/orgs' });
  const [web, setWeb] = useState(false);
  const webMonthly = listPrices.website / 100;

  // Rows of the comparison: what each feature group covers, and which
  // plans include it, read from the same access list the product uses.
  const rows: Array<[Feature | 'whatsapp', string, string]> = [
    [
      'ai_labels',
      t('AI purchase labels', 'AI खरीद लेबल'),
      t(
        'Bill photo to rows, QR/barcode labels, one-save listing',
        'बिल फ़ोटो से पंक्तियाँ, QR/बारकोड लेबल, एक सेव में लिस्टिंग',
      ),
    ],
    [
      'billing',
      t('Counter billing', 'काउंटर बिलिंग'),
      t(
        'Scan billing, GST bills, estimates, returns, khata, discount guard',
        'स्कैन बिलिंग, GST बिल, एस्टिमेट, वापसी, खाता, छूट निगरानी',
      ),
    ],
    [
      'catalogue_stock',
      t('Catalogue & rack stock', 'कैटलॉग व रैक स्टॉक'),
      t(
        'Rack balances, movements, scan-to-list, owner-settled shortfalls',
        'रैक बैलेंस, मूवमेंट, स्कैन से लिस्ट, मालिक का हिसाब',
      ),
    ],
    [
      'erp',
      t('ERP', 'ERP'),
      t(
        'Purchases, transfers, branches, GST returns, books, staff reports',
        'खरीद, ट्रांसफ़र, शाखाएँ, GST रिटर्न, खाते, स्टाफ रिपोर्ट',
      ),
    ],
    [
      'whatsapp',
      t('WhatsApp Business add-on', 'WhatsApp बिज़नेस ऐड-ऑन'),
      t(
        `Bills on WhatsApp and one inbox · ${inr(setupPrice('whatsapp'))} setup`,
        `WhatsApp पर बिल और एक इनबॉक्स · ${inr(setupPrice('whatsapp'))} सेटअप`,
      ),
    ],
  ];
  const has = (
    code: (typeof CORE_PLANS)[number]['code'],
    f: Feature | 'whatsapp',
  ) =>
    f === 'whatsapp'
      ? (planAccess[code] as readonly Feature[]).includes('erp')
      : (planAccess[code] as readonly Feature[]).includes(f);

  const addons = [
    {
      icon: 'next' as const,
      title: t('WhatsApp Business', 'WhatsApp बिज़नेस'),
      price: inr(setupPrice('whatsapp')) + ' ' + t('one-time', 'एक बार'),
      note: t(
        'ERP or Jewellery Suite · Assisted setup. Messaging fees may apply.',
        'ERP या ज्वेलरी सुइट · सेटअप में मदद। संदेश शुल्क लागू हो सकता है।',
      ),
      hot: true,
    },
    {
      icon: 'cart' as const,
      title: t('Websites', 'वेबसाइट'),
      price:
        inr(webMonthly) +
        t('/month', '/माह') +
        ' + ' +
        inr(listPrices.build / 100) +
        ' ' +
        t('setup', 'सेटअप'),
      note: t(
        'Retail store, dealer catalogue and social link pages',
        'रिटेल स्टोर, डीलर कैटलॉग और सोशल लिंक पेज',
      ),
    },
    {
      icon: 'seller' as const,
      title: t('Instagram & Facebook catalogue', 'Instagram व Facebook कैटलॉग'),
      price: inr(setupPrice('meta_catalogue')) + ' ' + t('one-time', 'एक बार'),
      note: t(
        'Set up on request with your Meta business account',
        'आपके Meta बिज़नेस अकाउंट से, माँगने पर सेटअप',
      ),
    },
    {
      icon: 'pricing' as const,
      title: t('Ad-to-sale tracking', 'विज्ञापन से बिक्री'),
      price: inr(setupPrice('ad_tracking')) + ' ' + t('one-time', 'एक बार'),
      note: t(
        'Set up on request with your Meta ad account',
        'आपके Meta विज्ञापन अकाउंट से, माँगने पर सेटअप',
      ),
    },
  ];

  const promises: Array<
    [Parameters<typeof SymbolIcon>[0]['name'], string, string]
  > = [
    [
      'check',
      t('14 days free', '14 दिन मुफ़्त'),
      t(
        'Every plan, with free help. No card to start.',
        'हर प्लान, मुफ़्त मदद के साथ। शुरू करने को कार्ड नहीं।',
      ),
    ],
    [
      'history',
      t(
        `Pause up to ${Math.round(PAUSE_DAYS_PER_YEAR / 30)} months a year`,
        `साल में ${Math.round(PAUSE_DAYS_PER_YEAR / 30)} महीने तक रोकें`,
      ),
      t(
        'Going away? Pause yourself from Plan & billing.',
        'बाहर जा रहे हैं? प्लान और बिलिंग से खुद रोकें।',
      ),
    ],
    [
      'methods',
      t('Move up any time', 'कभी भी ऊपर जाएँ'),
      t(
        'A bigger plan starts now; a smaller one at the end of the month.',
        'बड़ा प्लान अभी शुरू; छोटा प्लान महीने के अंत में।',
      ),
    ],
    [
      'tax',
      t('A receipt for every payment', 'हर भुगतान की रसीद'),
      t(
        'Printable receipts and your agreement in Plan & billing.',
        'प्लान और बिलिंग में छापने लायक रसीद और अनुबंध।',
      ),
    ],
  ];

  return (
    <main id="main" className="nv-home dm pg">
      <section className="dm-hero pg-hero pg-hero-pricing">
        <div className="container-shell pg-hero-center">
          <p className="nv-kicker">{t('Pricing', 'कीमतें')}</p>
          <h1>
            {t('Pay for the tools', 'उन्हीं टूल के पैसे')}{' '}
            <em>{t('your shop uses.', 'जो दुकान चलाए।')}</em>
          </h1>
          <p>
            {t(
              'Monthly plans from ₹3,000. Every plan starts with 14 days free.',
              '₹3,000 से मासिक प्लान। हर प्लान 14 दिन मुफ़्त से शुरू।',
            )}
          </p>
          <label className="pg-switch">
            <input
              type="checkbox"
              checked={web}
              onChange={(e) => setWeb(e.target.checked)}
            />
            <span />
            {t(
              `Add a website (+${inr(webMonthly)}/month)`,
              `वेबसाइट जोड़ें (+${inr(webMonthly)}/माह)`,
            )}
          </label>
        </div>
      </section>

      <section className="container-shell nv-section">
        <div className="pg-plans">
          {CORE_PLANS.map((plan, k) => {
            const suite = plan.code === 'erp_suite';
            return (
              <article
                key={plan.code}
                className={'pg-plan' + (suite ? ' best' : '')}
                style={{ animationDelay: k * 80 + 'ms' }}
              >
                {suite && (
                  <span className="pg-ribbon">{t('Everything', 'सब कुछ')}</span>
                )}
                <h3>{plan.title[i]}</h3>
                <p className="pg-task">{plan.task[i]}</p>
                <p className="pg-price">
                  <b>
                    <CountUp
                      value={plan.priceNetInr + (web ? webMonthly : 0)}
                      start={plan.priceNetInr}
                      format={inr}
                    />
                  </b>
                  <span>{t('/month', '/माह')}</span>
                </p>
                <p className="pg-who">{plan.who[i]}</p>
                <ul>
                  {plan.features.map((f) => (
                    <li key={f[0]}>
                      <SymbolIcon name="check" size={16} />
                      {f[i]}
                    </li>
                  ))}
                  {web && (
                    <li className="pg-web">
                      <SymbolIcon name="cart" size={16} />
                      {t('Retail + dealer websites', 'रिटेल + डीलर वेबसाइट')}
                    </li>
                  )}
                </ul>
                <a
                  className={suite ? 'nv-primary' : 'dm-btn ghost'}
                  href={trial}
                >
                  {t('Start free', 'मुफ़्त शुरू करें')}
                </a>
              </article>
            );
          })}
        </div>
        <p className="dm-fine center">
          {t(
            `Prices before applicable GST. A website is a separate ${inr(webMonthly)}/month subscription with a ${inr(listPrices.build / 100)} one-time build.`,
            `लागू GST से पहले के दाम। वेबसाइट अलग से ${inr(webMonthly)}/माह और ${inr(listPrices.build / 100)} एक बार का निर्माण।`,
          )}
        </p>
      </section>

      <section className="dm-try">
        <div className="container-shell nv-section">
          <p className="nv-kicker">{t('Not sure?', 'पक्का नहीं?')}</p>
          <h2>
            {t(
              'Tick what you do, see the cheapest fit',
              'जो काम करते हैं चुनें, सबसे सस्ता प्लान देखें',
            )}
          </h2>
          <PlanFit hi={hi} rates={listPrices} />
        </div>
      </section>

      <Reveal className="container-shell nv-section dm-compare">
        {() => (
          <>
            <p className="nv-kicker">{t('Compare plans', 'प्लान मिलाएँ')}</p>
            <h2>{t('What each plan includes', 'हर प्लान में क्या है')}</h2>
            <div className="pg-matrix-wrap">
              <table className="pg-matrix">
                <thead>
                  <tr>
                    <th scope="col">{t('Tools', 'टूल')}</th>
                    {CORE_PLANS.map((plan) => (
                      <th key={plan.code} scope="col">
                        {plan.title[i]}
                        <small>{inr(plan.priceNetInr)}</small>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {rows.map(([f, name, detail], r) => (
                    <tr key={f} style={{ transitionDelay: r * 70 + 'ms' }}>
                      <th scope="row">
                        {name}
                        <small>{detail}</small>
                      </th>
                      {CORE_PLANS.map((plan) => {
                        const yes = has(plan.code, f);
                        return (
                          <td key={plan.code}>
                            <span
                              className={yes ? 'yes' : 'no'}
                              aria-label={
                                yes
                                  ? t('Included', 'शामिल')
                                  : t('Not included', 'शामिल नहीं')
                              }
                            >
                              {yes ? (f === 'whatsapp' ? '+' : '✓') : '—'}
                            </span>
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="dm-fine">
              {t(
                '+ means available as a paid add-on.',
                '+ का मतलब शुल्क वाला ऐड-ऑन।',
              )}
            </p>
          </>
        )}
      </Reveal>

      <section className="nv-addons">
        <div className="container-shell nv-section">
          <p className="nv-kicker">{t('Add-ons', 'ऐड-ऑन')}</p>
          <h2>{t('Grow when you are ready', 'जब तैयार हों, तब बढ़ें')}</h2>
          <div className="pg-cards">
            {addons.map((a) => (
              <article
                key={a.title}
                className={'nv-addon' + (a.hot ? ' pg-hot' : '')}
              >
                <span className="nv-feature-icon">
                  <SymbolIcon name={a.icon} size={24} />
                </span>
                <h3>{a.title}</h3>
                <b className="pg-addon-price">{a.price}</b>
                <p>{a.note}</p>
              </article>
            ))}
          </div>
          <a className="pg-try" href={p + '/demo#whatsapp'}>
            {t('See WhatsApp working in the demo', 'डेमो में WhatsApp चलता देखें')} →
          </a>
        </div>
      </section>

      <section id="setup" className="container-shell nv-section pg-setup-quote">
        <SetupEstimator />
      </section>

      <Reveal className="dm-flow">
        {() => (
          <div className="container-shell nv-section">
            <p className="nv-kicker">{t('Fair billing', 'साफ़ बिलिंग')}</p>
            <h2>
              {t('No surprises on the bill', 'बिल में कोई चौंकाने वाली बात नहीं')}
            </h2>
            <div className="pg-cards">
              {promises.map(([icon, title, body]) => (
                <article key={title} className="nv-addon">
                  <span className="nv-feature-icon">
                    <SymbolIcon name={icon} size={24} />
                  </span>
                  <h3>{title}</h3>
                  <p>{body}</p>
                </article>
              ))}
            </div>
          </div>
        )}
      </Reveal>

      <section className="container-shell nv-section dm-faq">
        <h2>{t('Pricing questions', 'कीमत के सवाल')}</h2>
        {[
          [
            t('What happens after 14 days?', '14 दिन बाद क्या होता है?'),
            t(
              'Choose a plan to keep going. If you do not, nothing is charged.',
              'जारी रखने को प्लान चुनें। न चुनें तो कोई शुल्क नहीं।',
            ),
          ],
          [
            t('Is GST added?', 'क्या GST जुड़ता है?'),
            t(
              'Prices are before applicable GST. Your receipt shows exactly what was charged.',
              'दाम लागू GST से पहले के हैं। रसीद में ठीक वही दिखता है जो लिया गया।',
            ),
          ],
          [
            t('Can I change plans later?', 'क्या बाद में प्लान बदल सकते हैं?'),
            t(
              'Yes. Moving to a plan with more tools starts now; moving down starts at the end of your month.',
              'हाँ। ज़्यादा टूल वाला प्लान अभी शुरू; छोटा प्लान महीने के अंत में।',
            ),
          ],
          [
            t('Why does WhatsApp need ERP?', 'WhatsApp के लिए ERP क्यों?'),
            t(
              'Sending bills and the shared inbox live in the ERP today, so the add-on goes with ERP or Jewellery Suite.',
              'बिल भेजना और साझा इनबॉक्स अभी ERP में हैं, इसलिए ऐड-ऑन ERP या ज्वेलरी सुइट के साथ है।',
            ),
          ],
        ].map(([q, a]) => (
          <details key={q}>
            <summary>{q}</summary>
            <p>{a}</p>
          </details>
        ))}
      </section>

      <section className="dm-cta">
        <div className="container-shell nv-section">
          <h2>
            {t('Start free. Decide on day 14.', 'मुफ़्त शुरू करें। 14वें दिन तय करें।')}
          </h2>
          <div className="nv-actions">
            <a className="nv-primary" href={trial}>
              {t('Start 14-day free trial', '14 दिन मुफ़्त आज़माएँ')}
              <Icon name="arrow" size={18} />
            </a>
            <a className="nv-more" href={p + '/demo'}>
              {t('Try the live demo', 'लाइव डेमो देखें')}
            </a>
          </div>
        </div>
      </section>
      <SiteFooter locale={locale} />
    </main>
  );
}
