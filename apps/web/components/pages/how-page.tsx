'use client';

import '../landing.css';
import '../demo/demo.css';
import './pages.css';

import { SETUP_BASE } from '@mba/contracts';
import { type ReactNode, useEffect, useRef, useState } from 'react';

import { SymbolIcon } from '../billing/symbol';
import {
  BillToLabels,
  OneSave,
  OwnerSettles,
  ReceiptPaper,
  Reveal,
  ScanCounter,
  type T,
  WhatsAppSend,
} from '../demo/demo-page';
import { Icon } from '../icon';
import { NEWVORA_CONTACT } from '../trader-model';
import { SiteFooter } from './site-footer';

/** How far the reader has scrolled through an element, 0 to 1. */
function useProgress<E extends HTMLElement>() {
  const ref = useRef<E>(null);
  const [k, setK] = useState(0);
  useEffect(() => {
    let frame = 0;
    const read = () => {
      frame = 0;
      const el = ref.current;
      if (!el) return;
      const r = el.getBoundingClientRect(),
        mid = innerHeight * 0.5;
      setK(Math.max(0, Math.min(1, (mid - r.top) / r.height)));
    };
    const on = () => {
      if (!frame) frame = requestAnimationFrame(read);
    };
    read();
    addEventListener('scroll', on, { passive: true });
    addEventListener('resize', on);
    return () => {
      removeEventListener('scroll', on);
      removeEventListener('resize', on);
      cancelAnimationFrame(frame);
    };
  }, []);
  return [ref, k] as const;
}

export function HowPage({ locale }: { locale: string }) {
  const hi = locale === 'hi';
  const t: T = (en, h) => (hi ? h : en);
  const p = hi ? '/hi' : '/en';
  const trial =
    '/auth/login?' +
    new URLSearchParams({ signup: '1', returnTo: hi ? '/hi/orgs' : '/orgs' });

  const steps: Array<{
    title: string;
    line: string;
    stage: ReactNode;
    time: string;
  }> = [
    {
      title: t('Snap the supplier bill', 'सप्लायर बिल की फ़ोटो लें'),
      line: t(
        'AI reads item, pieces and rate. You check each row.',
        'AI आइटम, पीस और भाव पढ़ता है। आप हर पंक्ति जाँचते हैं।',
      ),
      time: t('about a minute', 'करीब एक मिनट'),
      stage: <BillToLabels t={t} />,
    },
    {
      title: t('Save once', 'एक बार सेव करें'),
      line: t(
        'Items, SKUs, rack stock and labels, together.',
        'आइटम, SKU, रैक स्टॉक और लेबल, एक साथ।',
      ),
      time: t('one tap', 'एक टैप'),
      stage: <OneSave t={t} />,
    },
    {
      title: t('Scan at the counter', 'काउंटर पर स्कैन करें'),
      line: t(
        'Each scan adds the line; stock moves off the rack.',
        'हर स्कैन लाइन जोड़ता है; स्टॉक रैक से घटता है।',
      ),
      time: t('seconds a bill', 'हर बिल सेकंडों में'),
      stage: <ScanCounter t={t} />,
    },
    {
      title: t('Print the receipt', 'रसीद छापें'),
      line: t(
        '58 mm, 80 mm or A4, the header always readable.',
        '58 mm, 80 mm या A4, हेडर हमेशा साफ़।',
      ),
      time: t('instant', 'तुरंत'),
      stage: <ReceiptPaper t={t} />,
    },
    {
      title: t('Send it on WhatsApp', 'WhatsApp पर भेजें'),
      line: t(
        'From your own number. Replies come to one inbox.',
        'आपके अपने नंबर से। जवाब एक इनबॉक्स में।',
      ),
      time: t('add-on', 'ऐड-ऑन'),
      stage: <WhatsAppSend t={t} />,
    },
    {
      title: t('Owner closes the day', 'मालिक दिन बंद करे'),
      line: t(
        'Short stock settled by the owner only, every move recorded.',
        'कम स्टॉक का हिसाब सिर्फ़ मालिक, हर बदलाव दर्ज।',
      ),
      time: t('end of day', 'दिन के अंत में'),
      stage: <OwnerSettles t={t} />,
    },
  ];
  const [railRef, k] = useProgress<HTMLOListElement>();
  const reached = Math.min(steps.length - 1, Math.floor(k * steps.length));

  const days = [
    [
      t('Day 0', 'दिन 0'),
      t(
        'Sign up with your email, shop name and mobile. No card.',
        'ईमेल, दुकान का नाम और मोबाइल से साइन अप। कार्ड नहीं।',
      ),
    ],
    [
      t('Day 1', 'दिन 1'),
      t(
        'Setup call: billing details, printer aligned, first labels.',
        'सेटअप कॉल: बिल की जानकारी, प्रिंटर सेट, पहले लेबल।',
      ),
    ],
    [
      t('Days 2–5', 'दिन 2–5'),
      t(
        'First purchase bills turned into labels; old stickers linked.',
        'पहले खरीद बिल से लेबल; पुराने स्टिकर जुड़े।',
      ),
    ],
    [
      t('Week 2', 'हफ़्ता 2'),
      t(
        'Counter billing every day; owner settles short stock.',
        'रोज़ काउंटर बिलिंग; मालिक कम स्टॉक का हिसाब करे।',
      ),
    ],
    [
      t('Day 14', 'दिन 14'),
      t(
        'Pick the plan that fits, or stop. Nothing is charged.',
        'सही प्लान चुनें, या रुकें। कोई शुल्क नहीं।',
      ),
    ],
  ];

  const kit: Array<[Parameters<typeof SymbolIcon>[0]['name'], string, string]> =
    [
      [
        'counter',
        t('A phone or computer', 'फ़ोन या कंप्यूटर'),
        t(
          'Any modern browser. Install it as an app if you like.',
          'कोई भी नया ब्राउज़र। चाहें तो ऐप की तरह इंस्टॉल करें।',
        ),
      ],
      [
        'printer',
        t('A label printer', 'लेबल प्रिंटर'),
        t(
          'TSPL or ZPL printers, or any printer your browser can use.',
          'TSPL या ZPL प्रिंटर, या जो भी ब्राउज़र से चले।',
        ),
      ],
      [
        'scanner',
        t('A barcode scanner', 'बारकोड स्कैनर'),
        t(
          'Any USB scanner that types the code and presses Enter.',
          'कोई भी USB स्कैनर जो कोड लिखकर Enter दबाए।',
        ),
      ],
      [
        'tax',
        t('A receipt printer', 'रसीद प्रिंटर'),
        t(
          '58 mm or 80 mm thermal rolls, or A4 paper.',
          '58 mm या 80 mm थर्मल रोल, या A4 पेपर।',
        ),
      ],
    ];

  return (
    <main id="main" className="nv-home dm pg">
      <section className="dm-hero pg-hero">
        <div className="container-shell pg-hero-center">
          <p className="nv-kicker">{t('How it works', 'काम का तरीका')}</p>
          <h1>
            {t('Bill in. Labels out.', 'बिल आया। लेबल छपे।')}{' '}
            <em>{t('Sale done.', 'बिक्री हुई।')}</em>
          </h1>
          <p>
            {t(
              'Six steps, each one live below. Scroll and press the buttons.',
              'छह कदम, हर एक नीचे चालू। स्क्रॉल करें और बटन दबाएँ।',
            )}
          </p>
          <ol className="pg-chips" aria-hidden="true">
            {steps.map((s, i) => (
              <li key={s.title}>
                <span>{i + 1}</span>
                {s.title}
              </li>
            ))}
          </ol>
        </div>
      </section>

      <section className="container-shell nv-section">
        <ol
          className="pg-rail"
          ref={railRef}
          style={{ ['--k' as string]: String(k) }}
        >
          {steps.map((s, i) => (
            <li
              key={s.title}
              className={'pg-rail-step' + (i <= reached ? ' on' : '')}
            >
              <div className="pg-rail-head">
                <span className="pg-rail-num">{i + 1}</span>
                <div>
                  <h2>{s.title}</h2>
                  <p>{s.line}</p>
                </div>
                <em>{s.time}</em>
              </div>
              <div className="dm-stage">{s.stage}</div>
            </li>
          ))}
        </ol>
      </section>

      <Reveal className="dm-flow">
        {() => (
          <div className="container-shell nv-section">
            <p className="nv-kicker">
              {t('Your first 14 days', 'आपके पहले 14 दिन')}
            </p>
            <h2>
              {t('From sign-up to a working counter', 'साइन-अप से चलते काउंटर तक')}
            </h2>
            <ol className="dm-steps">
              {days.map(([when, what], i) => (
                <li key={when} style={{ transitionDelay: i * 120 + 'ms' }}>
                  <b>{when}</b>
                  <span>{what}</span>
                </li>
              ))}
            </ol>
          </div>
        )}
      </Reveal>

      <Reveal className="container-shell nv-section">
        {() => (
          <>
            <p className="nv-kicker">{t('What you need', 'क्या चाहिए')}</p>
            <h2>
              {t('Probably what you already have', 'शायद जो आपके पास पहले से है')}
            </h2>
            <div className="pg-cards">
              {kit.map(([icon, title, body]) => (
                <article key={title} className="nv-addon">
                  <span className="nv-feature-icon">
                    <SymbolIcon name={icon} size={24} />
                  </span>
                  <h3>{title}</h3>
                  <p>{body}</p>
                </article>
              ))}
            </div>
          </>
        )}
      </Reveal>

      <section className="dm-roi">
        <div className="container-shell nv-section pg-setup">
          <div>
            <p className="nv-kicker">{t('The setup call', 'सेटअप कॉल')}</p>
            <h2>{t('We set it up with you', 'हम आपके साथ सेट करते हैं')}</h2>
            <p>{hi ? SETUP_BASE.detailHi : SETUP_BASE.detailEn}</p>
            <p className="dm-fine">
              {t(
                `Onboarding from ₹${SETUP_BASE.inr.toLocaleString('en-IN')}, quoted from what you pick on the pricing page.`,
                `ऑनबोर्डिंग ₹${SETUP_BASE.inr.toLocaleString('en-IN')} से, कीमत पेज पर आपकी पसंद के हिसाब से।`,
              )}
            </p>
          </div>
          <div className="nv-actions">
            <a
              className="nv-primary"
              href={NEWVORA_CONTACT.bookingHref}
              target="_blank"
              rel="noreferrer"
            >
              {t('Book the setup call', 'सेटअप कॉल बुक करें')}
              <Icon name="arrow" size={18} />
            </a>
            <a className="nv-more" href={p + '/pricing#setup'}>
              {t('Estimate the setup fee', 'सेटअप शुल्क जानें')}
            </a>
          </div>
        </div>
      </section>

      <section className="dm-cta">
        <div className="container-shell nv-section">
          <h2>{t('Try it on your own shop', 'अपनी दुकान पर आज़माएँ')}</h2>
          <p>
            {t('14 days, free help, no card.', '14 दिन, मुफ़्त मदद, कार्ड नहीं।')}
          </p>
          <div className="nv-actions">
            <a className="nv-primary" href={trial}>
              {t('Start 14-day free trial', '14 दिन मुफ़्त आज़माएँ')}
              <Icon name="arrow" size={18} />
            </a>
            <a className="nv-more" href={p + '/pricing'}>
              {t('See pricing', 'कीमतें देखें')}
            </a>
          </div>
        </div>
      </section>
      <SiteFooter locale={locale} />
    </main>
  );
}
