'use client';

import './landing.css';

import { listPrices } from '@mba/contracts';
import Image from 'next/image';
import { type ReactNode, useState } from 'react';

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
                'No card required. Choose a paid plan only if it works for your shop.',
                'कार्ड की ज़रूरत नहीं। दुकान को फ़ायदा हो तो ही भुगतान वाला प्लान लें।',
              )}
            </small>
          </div>
          <div className="nv-photo">
            {heroMedia}
            <div className="nv-tag">
              <span>{t('Sample stock', 'नमूना स्टॉक')} · A12</span>
              <strong>{t('Kundan set', 'कुंदन सेट')}</strong>
              <small>{t('12 received · 2 sold', '12 आए · 2 बिके')}</small>
              <b>{t('10 left', '10 शेष')}</b>
            </div>
          </div>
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
            <PlanFit hi={hi} rates={listPrices} />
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
              'Online payments and WhatsApp need approved accounts and may have usage fees. Photo reading requires permission. Check all rows before posting purchases.',
              'ऑनलाइन भुगतान और WhatsApp के लिए मंज़ूर खाते चाहिए। उपयोग शुल्क लग सकता है। फ़ोटो पढ़ने से पहले अनुमति दें। खरीद सेव करने से पहले सभी पंक्तियाँ जाँचें।',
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
