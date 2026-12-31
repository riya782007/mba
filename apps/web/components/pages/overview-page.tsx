'use client';

import '../landing.css';
import '../demo/demo.css';
import './pages.css';

import { type ReactNode, useEffect, useRef, useState } from 'react';

import { SymbolIcon } from '../billing/symbol';
import {
  BillToLabels,
  CountUp,
  DiscountGuard,
  Drift,
  OneSave,
  Reveal,
  ScanCounter,
  type T,
  TwoWebsites,
  WhatsAppSend,
} from '../demo/demo-page';
import { Icon } from '../icon';
import { SiteFooter } from './site-footer';

type Chapter = {
  id: string;
  icon: Parameters<typeof SymbolIcon>[0]['name'];
  kicker: string;
  title: string;
  lines: string[];
  plans: string;
  demo: string;
  stage: ReactNode;
};

/** Watch which chapter's text is in the middle of the screen. */
function useActive(count: number) {
  const refs = useRef<(HTMLElement | null)[]>([]);
  const [active, setActive] = useState(0);
  useEffect(() => {
    if (typeof IntersectionObserver === 'undefined') return;
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries)
          if (e.isIntersecting)
            setActive(Number((e.target as HTMLElement).dataset.i));
      },
      { rootMargin: '-45% 0px -45% 0px' },
    );
    refs.current.slice(0, count).forEach((el) => el && io.observe(el));
    return () => io.disconnect();
  }, [count]);
  return [refs, active] as const;
}

export function OverviewPage({ locale }: { locale: string }) {
  const hi = locale === 'hi';
  const t: T = (en, h) => (hi ? h : en);
  const p = hi ? '/hi' : '/en';
  const trial =
    '/auth/login?' +
    new URLSearchParams({ signup: '1', returnTo: hi ? '/hi/orgs' : '/orgs' });

  const chapters: Chapter[] = [
    {
      id: 'bill',
      icon: 'movein',
      kicker: t('01 · Purchase', '01 · खरीद'),
      title: t('A supplier bill becomes labels', 'सप्लायर बिल से लेबल'),
      lines: [
        t(
          'Photograph the bill; AI reads every row.',
          'बिल की फ़ोटो लें; AI हर पंक्ति पढ़ता है।',
        ),
        t(
          'You check rows before anything is saved.',
          'सेव से पहले आप पंक्तियाँ जाँचते हैं।',
        ),
        t(
          'QR or barcode labels print on your printer.',
          'QR या बारकोड लेबल आपके प्रिंटर पर।',
        ),
      ],
      plans: t(
        'Label Studio · Sales Counter · Stock & Counter · Suite',
        'लेबल स्टूडियो · बिक्री काउंटर · स्टॉक और काउंटर · सुइट',
      ),
      demo: 'bill',
      stage: <BillToLabels t={t} />,
    },
    {
      id: 'save',
      icon: 'orders',
      kicker: t('02 · Stock', '02 · स्टॉक'),
      title: t('One save puts it on the rack', 'एक सेव, माल रैक पर'),
      lines: [
        t('Items and SKUs made from the bill.', 'बिल से आइटम और SKU बनते हैं।'),
        t('Pieces land on the rack you choose.', 'पीस आपके चुने रैक पर।'),
        t('Labels queue for printing at once.', 'लेबल तुरंत प्रिंट कतार में।'),
      ],
      plans: t(
        'Label Studio · Sales Counter · Stock & Counter · Suite',
        'लेबल स्टूडियो · बिक्री काउंटर · स्टॉक और काउंटर · सुइट',
      ),
      demo: 'save',
      stage: <OneSave t={t} />,
    },
    {
      id: 'scan',
      icon: 'scanner',
      kicker: t('03 · Counter', '03 · काउंटर'),
      title: t('Scan, bill, done', 'स्कैन, बिल, हो गया'),
      lines: [
        t(
          'Our labels and your linked old stickers scan.',
          'हमारे लेबल और जोड़े गए पुराने स्टिकर स्कैन होते हैं।',
        ),
        t(
          'Estimates, GST bills, returns and khata.',
          'एस्टिमेट, GST बिल, वापसी और खाता।',
        ),
        t(
          'Bills keep going offline and before stock is in.',
          'ऑफ़लाइन और स्टॉक से पहले भी बिल चलते हैं।',
        ),
      ],
      plans: t(
        'Sales Counter · Stock & Counter · Suite',
        'बिक्री काउंटर · स्टॉक और काउंटर · सुइट',
      ),
      demo: 'scan',
      stage: <ScanCounter t={t} />,
    },
    {
      id: 'guard',
      icon: 'khata',
      kicker: t('04 · Control', '04 · नियंत्रण'),
      title: t('The owner sees every leak', 'मालिक को हर लीक दिखे'),
      lines: [
        t(
          'Discounts of 10% or more, per staff member.',
          'हर स्टाफ की 10% या ज़्यादा छूट।',
        ),
        t(
          'Voids and returns counted in one report.',
          'रद्द और वापसी एक रिपोर्ट में।',
        ),
        t(
          'Only the owner settles short stock.',
          'कम स्टॉक का हिसाब सिर्फ़ मालिक।',
        ),
      ],
      plans: t(
        'Sales Counter · Stock & Counter · Suite',
        'बिक्री काउंटर · स्टॉक और काउंटर · सुइट',
      ),
      demo: 'guard',
      stage: <DiscountGuard t={t} />,
    },
    {
      id: 'whatsapp',
      icon: 'next',
      kicker: t('05 · Customers', '05 · ग्राहक'),
      title: t('Bills and chats on WhatsApp', 'WhatsApp पर बिल और चैट'),
      lines: [
        t(
          'Bills and GST invoices from your number.',
          'आपके नंबर से बिल और GST इनवॉइस।',
        ),
        t(
          'Every customer chat in one shared inbox.',
          'हर ग्राहक चैट एक इनबॉक्स में।',
        ),
        t(
          'Ask Newvora to connect your number and confirm messaging fees.',
          'नंबर जोड़ने और संदेश शुल्क जानने के लिए Newvora से बात करें।',
        ),
      ],
      plans: t(
        'Add-on with ERP or Jewellery Suite',
        'ERP या ज्वेलरी सुइट के साथ ऐड-ऑन',
      ),
      demo: 'whatsapp',
      stage: <WhatsAppSend t={t} />,
    },
    {
      id: 'sites',
      icon: 'cart',
      kicker: t('06 · Online', '06 · ऑनलाइन'),
      title: t('Two websites from one stock', 'एक स्टॉक से दो वेबसाइट'),
      lines: [
        t('A retail store with online orders.', 'ऑनलाइन ऑर्डर वाला रिटेल स्टोर।'),
        t(
          'A trade catalogue for approved dealers.',
          'मंज़ूर डीलरों के लिए ट्रेड कैटलॉग।',
        ),
        t(
          'Instagram link pages that show which post sold.',
          'Instagram लिंक पेज, कौन-सी पोस्ट बिकी।',
        ),
      ],
      plans: t('Website plan', 'वेबसाइट प्लान'),
      demo: 'sites',
      stage: <TwoWebsites t={t} />,
    },
  ];
  const [refs, active] = useActive(chapters.length);
  const current = chapters[Math.min(active, chapters.length - 1)] as Chapter;

  const hub = [
    [t('Labels', 'लेबल'), 'movein'],
    [t('Counter', 'काउंटर'), 'scanner'],
    [t('Stock', 'स्टॉक'), 'orders'],
    [t('Books & GST', 'खाते व GST'), 'tax'],
    [t('Websites', 'वेबसाइट'), 'cart'],
    [t('WhatsApp', 'WhatsApp'), 'next'],
  ] as const;

  return (
    <main id="main" className="nv-home dm pg">
      <section className="dm-hero pg-hero">
        <div className="container-shell dm-hero-in">
          <div>
            <p className="nv-kicker">{t('Overview', 'ओवरव्यू')}</p>
            <h1>
              {t('One book for', 'पूरी ज्वेलरी दुकान की')}{' '}
              <em>{t('the whole shop.', 'एक बही।')}</em>
            </h1>
            <p>
              {t(
                'Labels, counter, racks, books, websites and WhatsApp share one record. Enter a thing once; every screen knows.',
                'लेबल, काउंटर, रैक, खाते, वेबसाइट और WhatsApp एक ही रिकॉर्ड पर। एक बार दर्ज करें; हर स्क्रीन जानती है।',
              )}
            </p>
            <div className="nv-actions">
              <a className="nv-primary" href={p + '/demo'}>
                {t('Try the live demo', 'लाइव डेमो देखें')}
                <Icon name="arrow" size={18} />
              </a>
              <a className="nv-more" href={p + '/pricing'}>
                {t('See pricing', 'कीमतें देखें')}
              </a>
            </div>
          </div>
          <div className="pg-hub" aria-hidden="true">
            <svg viewBox="0 0 400 400" className="pg-hub-lines">
              {hub.map((_, i) => {
                const a = (i / hub.length) * Math.PI * 2 - Math.PI / 2;
                return (
                  <line
                    key={i}
                    x1="200"
                    y1="200"
                    x2={200 + Math.cos(a) * 150}
                    y2={200 + Math.sin(a) * 150}
                    style={{ animationDelay: i * 0.4 + 's' }}
                  />
                );
              })}
            </svg>
            <div className="pg-hub-core">
              <b>{t('One book', 'एक बही')}</b>
              <span>{t('your shop', 'आपकी दुकान')}</span>
            </div>
            {hub.map(([label, icon], i) => {
              const a = (i / hub.length) * Math.PI * 2 - Math.PI / 2;
              return (
                <span
                  key={label}
                  className="pg-hub-node"
                  style={{
                    left: 50 + Math.cos(a) * 37.5 + '%',
                    top: 50 + Math.sin(a) * 37.5 + '%',
                    animationDelay: i * 0.25 + 's',
                  }}
                >
                  <SymbolIcon name={icon} size={22} />
                  {label}
                </span>
              );
            })}
          </div>
        </div>
      </section>

      <section className="dm-works" aria-label={t('At a glance', 'एक नज़र में')}>
        <Drift className="dm-marquee">
          {[
            t('Hindi + English', 'हिंदी + English'),
            t('Works offline', 'ऑफ़लाइन चले'),
            t('Each shop kept separate', 'हर दुकान अलग'),
            t('Owner-only controls', 'मालिक के नियंत्रण'),
            t('Staff permissions', 'स्टाफ अनुमति'),
            'GST',
            'QR · Code 128 · EAN-13',
            'TSPL · ZPL',
            t('14-day free trial', '14 दिन मुफ़्त'),
          ].map((w) => (
            <span key={w}>{w}</span>
          ))}
        </Drift>
      </section>

      <section className="container-shell nv-section pg-story">
        <p className="nv-kicker">{t('What it does', 'यह क्या करता है')}</p>
        <h2>
          {t(
            'Six jobs, one flow. Scroll to watch.',
            'छह काम, एक प्रवाह। स्क्रॉल कर देखें।',
          )}
        </h2>
        <div className="pg-story-grid">
          <div className="pg-story-text">
            {chapters.map((c, i) => (
              <article
                key={c.id}
                data-i={i}
                ref={(el) => {
                  refs.current[i] = el;
                }}
                className={'pg-chapter' + (i === active ? ' on' : '')}
              >
                <span className="pg-chapter-icon">
                  <SymbolIcon name={c.icon} size={24} />
                </span>
                <small>{c.kicker}</small>
                <h3>{c.title}</h3>
                <ul>
                  {c.lines.map((l) => (
                    <li key={l}>
                      <SymbolIcon name="check" size={16} />
                      {l}
                    </li>
                  ))}
                </ul>
                <p className="pg-plan-tag">{c.plans}</p>
                <a className="pg-try" href={p + '/demo#' + c.demo}>
                  {t('Try it yourself', 'खुद आज़माएँ')} →
                </a>
                <div className="pg-chapter-stage">{c.stage}</div>
              </article>
            ))}
          </div>
          <div className="pg-story-stage" aria-live="polite">
            <div className="dm-stage" key={current.id}>
              <h3>{current.title}</h3>
              {current.stage}
            </div>
            <div className="pg-dots" aria-hidden="true">
              {chapters.map((c, i) => (
                <i key={c.id} className={i === active ? 'on' : ''} />
              ))}
            </div>
          </div>
        </div>
      </section>

      <Reveal className="dm-roi">
        {(shown) => (
          <div className="container-shell nv-section">
            <p className="nv-kicker">{t('By the numbers', 'आँकड़ों में')}</p>
            <h2>
              {t('What a working day looks like', 'एक कामकाजी दिन कैसा दिखता है')}
            </h2>
            <div className="dm-big pg-four">
              <div>
                <b>
                  <CountUp
                    run={shown}
                    value={35}
                    format={(n) => '~' + Math.round(n) + ' min'}
                  />
                </b>
                <span>
                  {t(
                    'typed by hand per purchase bill, now about a minute',
                    'हर खरीद बिल पर हाथ से, अब करीब एक मिनट',
                  )}
                </span>
              </div>
              <div>
                <b>
                  <CountUp
                    run={shown}
                    value={2.5}
                    format={(n) => '~' + n.toFixed(1) + ' min'}
                  />
                </b>
                <span>
                  {t(
                    'saved on each counter bill by scanning',
                    'स्कैन से हर काउंटर बिल पर बचत',
                  )}
                </span>
              </div>
              <div>
                <b>
                  <CountUp
                    run={shown}
                    value={14}
                    format={(n) => Math.round(n) + ' ' + t('days', 'दिन')}
                  />
                </b>
                <span>
                  {t(
                    'free trial with free help, no card',
                    'मुफ़्त ट्रायल और मदद, कार्ड नहीं',
                  )}
                </span>
              </div>
              <div>
                <b>
                  <CountUp run={shown} value={1} format={() => '1'} />
                </b>
                <span>
                  {t(
                    'book for labels, counter, stock and accounts',
                    'बही: लेबल, काउंटर, स्टॉक और खाते',
                  )}
                </span>
              </div>
            </div>
            <p className="dm-fine">
              {t(
                'Time figures are the estimates used in our ROI helper; your shop may differ.',
                'समय के आँकड़े हमारे ROI हेल्पर के अनुमान हैं; आपकी दुकान अलग हो सकती है।',
              )}
            </p>
          </div>
        )}
      </Reveal>

      <Reveal className="container-shell nv-section pg-trust">
        {() => (
          <>
            <p className="nv-kicker">
              {t('Built to be trusted', 'भरोसे के लिए बना')}
            </p>
            <h2>
              {t(
                'Your shop, your data, your rules',
                'आपकी दुकान, आपका डेटा, आपके नियम',
              )}
            </h2>
            <div className="pg-cards">
              {[
                [
                  'grants',
                  t('Each shop kept apart', 'हर दुकान अलग'),
                  t(
                    'One shop can never read another shop’s bills or stock.',
                    'एक दुकान दूसरी दुकान के बिल या स्टॉक नहीं देख सकती।',
                  ),
                ],
                [
                  'settings',
                  t('Staff see what you allow', 'स्टाफ वही देखे जो आप दें'),
                  t(
                    'Give each person only the screens and actions they need.',
                    'हर व्यक्ति को सिर्फ़ ज़रूरी स्क्रीन और काम दें।',
                  ),
                ],
                [
                  'counter',
                  t('Keeps billing offline', 'ऑफ़लाइन भी बिलिंग'),
                  t(
                    'Bills made offline post once when the internet is back.',
                    'ऑफ़लाइन बने बिल इंटरनेट आने पर एक बार पोस्ट होते हैं।',
                  ),
                ],
                [
                  'history',
                  t('Every change recorded', 'हर बदलाव दर्ज'),
                  t(
                    'Sales, returns and stock moves stay in the history.',
                    'बिक्री, वापसी और स्टॉक बदलाव इतिहास में रहते हैं।',
                  ),
                ],
              ].map(([icon, title, body]) => (
                <article key={title} className="nv-addon">
                  <span className="nv-feature-icon">
                    <SymbolIcon name={icon as Chapter['icon']} size={24} />
                  </span>
                  <h3>{title}</h3>
                  <p>{body}</p>
                </article>
              ))}
            </div>
          </>
        )}
      </Reveal>

      <section className="dm-cta">
        <div className="container-shell nv-section">
          <h2>
            {t(
              'See how the pieces fit, step by step',
              'टुकड़े कैसे जुड़ते हैं, कदम दर कदम',
            )}
          </h2>
          <div className="nv-actions">
            <a className="nv-primary" href={p + '/how-it-works'}>
              {t('How it works', 'काम का तरीका')}
              <Icon name="arrow" size={18} />
            </a>
            <a className="nv-more" href={trial}>
              {t('14-day free trial', '14 दिन मुफ़्त')}
            </a>
          </div>
        </div>
      </section>
      <SiteFooter locale={locale} />
    </main>
  );
}
