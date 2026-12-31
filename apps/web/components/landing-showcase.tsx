'use client';

import './landing.css';

import { listPrices, SETUP_ITEMS } from '@mba/contracts';
import Image from 'next/image';
import { type ReactNode, useState } from 'react';

import { SymbolIcon } from './billing/symbol';
import { Icon } from './icon';
import { PlanFit } from './plan-fit';
import { CORE_PLANS, NEWVORA_CONTACT } from './trader-model';

type ShowcaseProps = {
  locale: string;
  eyebrow: string;
  heading: string;
  accentHeading: string;
  intro: string;
  exploreLabel: string;
  signInLabel: string;
  heroMedia: ReactNode;
  overviewTitle: string;
  overviewCards: readonly {
    key: string;
    icon: ReactNode;
    title: string;
    detail: string;
  }[];
};
export function LandingShowcase({
  locale,
  eyebrow,
  heading,
  accentHeading,
  intro,
  exploreLabel,
  heroMedia,
  overviewTitle,
  overviewCards,
}: ShowcaseProps) {
  const hi = locale === 'hi',
    i = hi ? 1 : 0;
  const t = (en: string, h: string) => (hi ? h : en);
  const [sold, setSold] = useState(2);
  const [selected, select] = useState(0);
  const trial =
    '/auth/login?' +
    new URLSearchParams({ signup: '1', returnTo: hi ? '/hi/orgs' : '/orgs' });
  const start = t('Start 14-day free trial', '14 दिन मुफ़्त आज़माएँ');
  const prefix = hi ? '/hi' : '/en';
  const photos = ['labels', 'pos', 'storefront'];
  return (
    <main id="main" className="nv-home">
      <section className="nv-intro" aria-labelledby="intro">
        <div className="container-shell nv-stage">
          <div className="nv-pitch">
            <p className="nv-kicker">{eyebrow}</p>
            <h1 id="intro">
              {heading} <em>{accentHeading}</em>
            </h1>
            <p>{intro}</p>
            <div className="nv-actions">
              <a className="nv-primary" href={trial}>
                {start}
                <Icon name="arrow" size={18} />
              </a>
              <a className="nv-more" href="#overview">
                {exploreLabel}
              </a>
            </div>
            <small>
              {t(
                'No card required. No automatic charge.',
                'कार्ड की ज़रूरत नहीं। पैसे अपने आप नहीं कटेंगे।',
              )}
            </small>
            <a className="nv-taster" href={prefix + '/demo#bill'}>
              <SymbolIcon name="movein" size={18} />
              {t('Try a sample purchase bill', 'नमूना खरीद बिल आज़माएँ')}
              <Icon name="arrow" size={16} />
            </a>
          </div>
          <div className="nv-photo">
            {heroMedia}
            <div className="nv-tag">
              <div>
                <span>{t('Sample stock', 'नमूना स्टॉक')} · A12</span>
                <strong>{t('Kundan set', 'कुंदन सेट')}</strong>
                <small>
                  {t('12 received', '12 आए')} · {sold} {t('sold', 'बिके')}
                </small>
              </div>
              <b role="status" aria-atomic="true">
                {12 - sold} {t('left', 'शेष')}
              </b>
              <button
                type="button"
                onClick={() => setSold((n) => (n >= 12 ? 2 : n + 1))}
              >
                <SymbolIcon name="scanner" size={19} />
                {sold === 12 ? t('Reset', 'फिर से') : t('Scan 1', '1 स्कैन करें')}
              </button>
            </div>
          </div>
        </div>
      </section>
      <section
        id="highlights"
        className="nv-highlights"
        aria-labelledby="highlights-title"
      >
        <div className="container-shell nv-section">
          <p className="nv-kicker">{t('What you get', 'आपको क्या मिलता है')}</p>
          <h2 id="highlights-title">
            {t(
              'One system from supplier bill to WhatsApp',
              'सप्लायर बिल से WhatsApp तक, एक ही सिस्टम',
            )}
          </h2>
          <div className="nv-feature-grid">
            {[
              {
                demo: 'bill',
                action: t('Read a sample bill', 'नमूना बिल पढ़ें'),
                icon: <SymbolIcon name="movein" size={26} />,
                title: t(
                  'AI labels from a purchase photo',
                  'खरीद बिल की फ़ोटो से AI लेबल',
                ),
                body: t(
                  'Check the quantities and prices, then print a test label.',
                  'मात्रा और भाव जाँचकर एक टेस्ट लेबल छापें।',
                ),
                plan: t(
                  'Label Studio · Sales Counter · Stock & Counter · Jewellery Suite',
                  'लेबल स्टूडियो · बिक्री काउंटर · स्टॉक और काउंटर · ज्वेलरी सुइट',
                ),
                big: true,
              },
              {
                demo: 'save',
                action: t('See a rack update', 'रैक स्टॉक देखें'),
                icon: <SymbolIcon name="check" size={26} />,
                title: t('List everything in one save', 'एक सेव में पूरी लिस्टिंग'),
                body: t(
                  'Items, SKUs, rack stock and labels from one save.',
                  'एक सेव में आइटम, SKU, रैक स्टॉक और लेबल।',
                ),
                plan: t(
                  'Label Studio · Sales Counter · Stock & Counter · Jewellery Suite',
                  'लेबल स्टूडियो · बिक्री काउंटर · स्टॉक और काउंटर · ज्वेलरी सुइट',
                ),
                big: true,
              },
              {
                demo: 'scan',
                action: t('Try the counter', 'काउंटर आज़माएँ'),
                icon: <SymbolIcon name="scanner" size={26} />,
                title: t('High-speed billing counter', 'तेज़ बिलिंग काउंटर'),
                body: t(
                  'Scan a new label or link an old sticker. Check the pack and price before payment.',
                  'नया लेबल स्कैन करें या पुराना स्टिकर जोड़ें। पैसे लेने से पहले पैक और भाव जाँचें।',
                ),
                plan: t(
                  'Sales Counter · Stock & Counter · Jewellery Suite',
                  'बिक्री काउंटर · स्टॉक और काउंटर · ज्वेलरी सुइट',
                ),
              },
              {
                demo: 'sites',
                action: t('View both stores', 'दोनों स्टोर देखें'),
                icon: <SymbolIcon name="cart" size={26} />,
                title: t(
                  'Two websites: retail and dealer',
                  'दो वेबसाइट: रिटेल और डीलर',
                ),
                body: t(
                  'A store for customers. A trade catalogue for approved dealers.',
                  'ग्राहकों के लिए स्टोर। मंज़ूर डीलरों के लिए ट्रेड कैटलॉग।',
                ),
                plan: t(
                  'Website · ₹3,000/month + ₹15,000 setup',
                  'वेबसाइट · ₹3,000/माह + ₹15,000 सेटअप',
                ),
              },
              {
                demo: 'whatsapp',
                action: t('Preview the inbox', 'इनबॉक्स देखें'),
                icon: (
                  <svg
                    width="26"
                    height="26"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.8"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                  >
                    <path d="M20 11.5a8 8 0 0 1-11.8 7L4 20l1.5-4.1A8 8 0 1 1 20 11.5Z" />
                    <path d="M9 9.5c0 3 2.5 5.5 5.5 5.5l1-1.3-1.8-.9-.8.8a3.5 3.5 0 0 1-1.9-1.9l.8-.8-.9-1.8L9.6 9" />
                  </svg>
                ),
                title: t('WhatsApp and social', 'WhatsApp और सोशल'),
                body: t(
                  'Bills on WhatsApp, one chat inbox, Instagram links that show orders.',
                  'WhatsApp पर बिल, एक चैट इनबॉक्स, ऑर्डर दिखाने वाले Instagram लिंक।',
                ),
                plan: t(
                  'WhatsApp: ERP plans · Social pages: Website',
                  'WhatsApp: ERP प्लान · सोशल पेज: वेबसाइट',
                ),
              },
            ].map((f) => (
              <article
                key={f.title}
                className={f.big ? 'nv-feature big' : 'nv-feature'}
              >
                <span className="nv-feature-icon">{f.icon}</span>
                <h3>{f.title}</h3>
                <p>{f.body}</p>
                <small>{f.plan}</small>
                <a className="nv-tool" href={prefix + '/demo#' + f.demo}>
                  {f.action}
                  <Icon name="arrow" size={16} />
                </a>
              </article>
            ))}
          </div>
          <p className="nv-feature-note">
            {t(
              'Newvora helps connect your WhatsApp number. Confirm setup and messaging costs before activation.',
              'Newvora आपका WhatsApp नंबर जोड़ने में मदद करता है। चालू करने से पहले सेटअप और संदेश का शुल्क जाँचें।',
            )}
          </p>
          <a className="nv-primary" href={trial}>
            {start}
            <Icon name="arrow" size={18} />
          </a>
        </div>
      </section>
      <section id="overview" className="container-shell nv-section">
        <p id="workflow" className="nv-kicker">
          {t('At the counter', 'काउंटर पर')}
        </p>
        <h2>{overviewTitle}</h2>
        <div className="nv-walk">
          {overviewCards.map((card, k) => (
            <article key={card.key}>
              <Image
                src={'/media/card-' + photos[k] + '.jpg'}
                width={560}
                height={300}
                alt=""
                sizes="(max-width:720px) 96vw, 32vw"
              />
              <div>
                <span>0{k + 1}</span>
                <h3>{card.title}</h3>
                <p>{card.detail}</p>
              </div>
            </article>
          ))}
        </div>
      </section>
      <section className="nv-plans" id="pricing">
        <div className="container-shell nv-section">
          <p className="nv-kicker">{t('Monthly plans', 'मासिक प्लान')}</p>
          <h2>
            {t(
              'Pick the tools your shop uses',
              'अपनी दुकान के लिए सही सुविधाएँ चुनें',
            )}
          </h2>
          <div className="nv-prices">
            <div
              className="nv-menu"
              role="group"
              aria-label={t('Compare monthly plans', 'मासिक प्लान मिलाएँ')}
            >
              {CORE_PLANS.map((plan, k) => (
                <button
                  type="button"
                  key={plan.code}
                  onClick={() => select(k)}
                  aria-pressed={k === selected}
                >
                  <span>{plan.title[i]}</span>
                  <b>₹{plan.priceNetInr.toLocaleString('en-IN')}</b>
                </button>
              ))}
            </div>
            <div className="nv-plan" aria-live="polite">
              {CORE_PLANS.map(
                (plan, k) =>
                  selected === k && (
                    <div key={plan.code}>
                      <h3>{plan.task[i]}</h3>
                      <ul>
                        {plan.features.map((feature) => (
                          <li key={feature[0]}>{feature[i]}</li>
                        ))}
                      </ul>
                    </div>
                  ),
              )}
              <a className="nv-primary" href={trial}>
                {start}
                <Icon name="arrow" size={18} />
              </a>
            </div>
          </div>
          <p className="nv-fine">
            {t(
              'Prices before applicable GST. A website is a separate ₹3,000/month subscription with ₹15,000 one-time setup. Confirm your shop’s quote before payment.',
              'लागू GST से पहले के दाम। वेबसाइट अलग से ₹3,000 प्रति माह और एक बार ₹15,000 सेटअप है। भुगतान से पहले अपनी दुकान का दाम जाँचें।',
            )}
          </p>
          <div id="segments">
            <a className="nv-compare" href={prefix + '/pricing'}>
              {t('Compare plans and setup fees', 'प्लान और सेटअप शुल्क मिलाएँ')}{' '}
              <Icon name="arrow" size={17} />
            </a>
            <PlanFit hi={hi} rates={listPrices} />
          </div>
        </div>
      </section>
      <section className="nv-addons" id="addons" aria-labelledby="addons-title">
        <div className="container-shell nv-section">
          <p className="nv-kicker">{t('Add-ons', 'ऐड-ऑन')}</p>
          <h2 id="addons-title">
            {t('Sell more on WhatsApp', 'WhatsApp पर ज़्यादा बेचें')}
          </h2>
          <div className="nv-addon-grid">
            <article className="nv-wa">
              <div className="nv-wa-copy">
                <span className="nv-wa-badge">
                  <WaGlyph /> WhatsApp Business
                </span>
                <ul>
                  {[
                    t(
                      'Bills & GST invoices sent in one tap',
                      'एक टैप में बिल और GST इनवॉइस',
                    ),
                    t('Every chat in one shared inbox', 'सारी चैट एक इनबॉक्स में'),
                    t(
                      'Your own number, connected in minutes',
                      'आपका अपना नंबर, मिनटों में जुड़ा',
                    ),
                  ].map((x) => (
                    <li key={x}>
                      <SymbolIcon name="check" size={18} />
                      {x}
                    </li>
                  ))}
                </ul>
                <p className="nv-addon-price">
                  <b>₹{price('whatsapp')}</b>{' '}
                  {t('one-time setup', 'एक बार सेटअप')}
                  <small>
                    {t(
                      'ERP or Jewellery Suite · Assisted setup. Messaging fees may apply.',
                      'ERP या ज्वेलरी सुइट · सेटअप में मदद। संदेश शुल्क लागू हो सकता है।',
                    )}
                  </small>
                </p>
              </div>
              <div className="nv-phone" aria-hidden="true">
                <div className="nv-phone-top">
                  <span className="nv-avatar">K</span>
                  <b>{t('Kesar Jewels', 'केसर ज्वेलर्स')}</b>
                </div>
                <div className="nv-bubble in">
                  {t('Is the kundan set still there?', 'कुंदन सेट अभी है?')}
                </div>
                <div className="nv-bubble out">
                  {t('Yes, 10 left. Bill sent ✓', 'हाँ, 10 बचे हैं। बिल भेजा ✓')}
                </div>
                <div className="nv-bill">
                  <span>{t('Bill', 'बिल')} A-1023</span>
                  <b>₹36,000</b>
                </div>
              </div>
            </article>
            {[
              {
                icon: (
                  <svg
                    width="24"
                    height="24"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.9"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                  >
                    <path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1" />
                    <path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1" />
                  </svg>
                ),
                title: t('Social link pages', 'सोशल लिंक पेज'),
                line: t(
                  'See which Instagram post brings orders',
                  'कौन-सी Instagram पोस्ट ऑर्डर लाती है',
                ),
                tag: t('In the Website plan', 'वेबसाइट प्लान में'),
              },
              {
                icon: <SymbolIcon name="seller" size={24} />,
                title: t(
                  'Instagram & Facebook catalogue',
                  'Instagram व Facebook कैटलॉग',
                ),
                line: t(
                  'Your items kept in your Meta shop',
                  'आपके आइटम Meta शॉप में',
                ),
                tag:
                  '₹' +
                  price('meta_catalogue') +
                  ' · ' +
                  t('set up on request', 'माँगने पर सेटअप'),
              },
              {
                icon: <SymbolIcon name="pricing" size={24} />,
                title: t('Ad-to-sale tracking', 'विज्ञापन से बिक्री'),
                line: t(
                  'Bills matched to click-to-WhatsApp ads',
                  'बिल उन WhatsApp विज्ञापनों से जुड़ें',
                ),
                tag:
                  '₹' +
                  price('ad_tracking') +
                  ' · ' +
                  t('set up on request', 'माँगने पर सेटअप'),
              },
            ].map((a) => (
              <article key={a.title} className="nv-addon">
                <span className="nv-feature-icon">{a.icon}</span>
                <h3>{a.title}</h3>
                <p>{a.line}</p>
                <small>{a.tag}</small>
              </article>
            ))}
          </div>
        </div>
      </section>
      <section className="container-shell nv-section" id="compare">
        <h2>{t('Before you start', 'शुरू करने से पहले')}</h2>
        {[
          [
            t('What happens after 14 days?', '14 दिन के बाद क्या होगा?'),
            t(
              'The trial starts when you create your shop. There is no automatic charge. Choose the plan you want to continue using. Existing accounts can sign in as usual.',
              'दुकान बनाते ही ट्रायल शुरू होता है। अपने आप पैसे नहीं कटेंगे। आगे इस्तेमाल के लिए प्लान चुनें। मौजूदा खाते से भी साइन इन कर सकते हैं।',
            ),
          ],
          [
            t('Can I keep my barcode printer?', 'क्या मेरा बारकोड प्रिंटर चलेगा?'),
            t(
              'Try your current stock and scanner first. In Labels settings, match paper size and spacing, then test one row before printing a batch.',
              'पहले अपना स्टॉक और स्कैनर जाँचें। लेबल सेटिंग में पेपर आकार और गैप मिलाएँ। बैच से पहले एक पंक्ति छापें।',
            ),
          ],
          [
            t('Can staff see every report?', 'क्या स्टाफ सभी रिपोर्ट देख सकता है?'),
            t(
              'The owner assigns staff roles. Check permissions for discounts, returns and reports with a staff login before the first sale.',
              'मालिक स्टाफ को भूमिका देते हैं। पहली बिक्री से पहले स्टाफ लॉगिन से छूट, वापसी और रिपोर्ट की अनुमति जाँचें।',
            ),
          ],
          [
            t('What needs a separate connection?', 'क्या अलग से जोड़ना होगा?'),
            t(
              'Online payments need an approved account. Ask Newvora to connect your shop’s WhatsApp number. Photo reading needs permission. Check the extracted rows before saving.',
              'ऑनलाइन भुगतान के लिए स्वीकृत खाता चाहिए। WhatsApp नंबर जुड़वाने के लिए Newvora से बात करें। फ़ोटो पढ़ने की अनुमति दें और सेव करने से पहले हर पंक्ति जाँचें।',
            ),
          ],
        ].map(([q, a]) => (
          <details key={q}>
            <summary>{q}</summary>
            <p>{a}</p>
          </details>
        ))}
        <footer>
          <b>Newvora</b>
          <a href={NEWVORA_CONTACT.bookingHref}>
            {t('Book a free setup call', 'मुफ़्त सेटअप कॉल बुक करें')}
          </a>
          <a href={NEWVORA_CONTACT.phoneHref}>{NEWVORA_CONTACT.phoneDisplay}</a>
          <a href={prefix + '/terms'}>{t('Terms', 'शर्तें')}</a>
          <a href={prefix + '/privacy'}>{t('Privacy', 'गोपनीयता')}</a>
          <a href={prefix + '/refunds'}>{t('Refunds', 'रिफंड')}</a>
        </footer>
      </section>
    </main>
  );
}

/** One-time setup price of an add-on, from the same list the setup estimator uses. */
function price(id: string) {
  return (SETUP_ITEMS.find((i) => i.id === id)?.unitInr ?? 0).toLocaleString(
    'en-IN',
  );
}

function WaGlyph() {
  return (
    <svg
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.9"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M20 11.5a8 8 0 0 1-11.8 7L4 20l1.5-4.1A8 8 0 1 1 20 11.5Z" />
    </svg>
  );
}
