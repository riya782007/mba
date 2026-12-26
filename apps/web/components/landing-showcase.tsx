'use client';

import './landing.css';

import { type ReactNode, useEffect, useRef, useState } from 'react';

import { InstallApp } from './install-app';
import {
  ArrowSwap,
  OdometerNumber,
  Reveal,
  RollLabel,
  RotatingWord,
  VelocityMarquee,
} from './motion';
import { NEWVORA_CONTACT } from './trader-model';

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

const ROW_ONE = [
  {
    tag: 'P1 · AI Labels',
    image: '/media/card-labels.jpg',
    titleEn: 'Handwritten Bill -> 40 Stickers',
    titleHi: 'हाथ का बिल -> 40 स्टिकर',
    descEn:
      'Snap supplier invoice, convert packets to pieces, and print ciphered cost tags in 60s.',
    descHi:
      'सप्लायर बिल की फोटो लें, पैकेट से पीस बदलें और 60 सेकंड में गुप्त कोड स्टिकर छापें।',
  },
  {
    tag: 'P2 · Counter POS',
    image: '/media/card-pos.jpg',
    titleEn: '1-Scan GST Tax Invoice',
    titleHi: '1-स्कैन GST टैक्स बिल',
    descEn:
      'Scan barcode tags for Kacha Estimates or CGST/SGST bills — zero re-entry at checkout.',
    descHi: 'बारकोड स्कैन से कच्चा एस्टीमेट या पक्का CGST/SGST बिल तुरंत बनाएं।',
  },
  {
    tag: 'Staff Guard',
    image: '/media/card-karigar.jpg',
    titleEn: 'Stop Silent Discount Leaks',
    titleHi: 'स्टाफ छूट रिसाव रोकें',
    descEn:
      'Automatic owner audit flags >=10% counter discounts, voids, and returns by staff.',
    descHi: '10% से अधिक छूट, वॉइड और रिटर्न पर मालिक को तुरंत स्पष्ट ऑडिट रिपोर्ट।',
  },
  {
    tag: 'Thermal Stack',
    image: '/media/jewels-hero.jpg',
    titleEn: 'Browser PDF + USB + QZ Tray',
    titleHi: 'PDF + USB + QZ Tray प्रिंट',
    descEn:
      'Test any counter immediately on Browser/PDF, then switch to 1-click TSPL thermal.',
    descHi: 'बिना ड्राइवर के तुरंत PDF टेस्ट करें, या सीधे थर्मल प्रिंटर चलाएं।',
  },
] as const;

const ROW_TWO = [
  {
    tag: 'P3 · Live Stock',
    image: '/media/card-wholesale.jpg',
    titleEn: 'Rack MAIN Real-Time Movement',
    titleHi: 'रैक MAIN लाइव स्टॉक',
    descEn:
      'Purchase adds pieces, POS deducts pieces, returns restock — one tamper-evident trail.',
    descHi: 'खरीद से स्टॉक जुड़े और बिल से घटे — हर पीस का पूरा हिसाब सुरक्षित।',
  },
  {
    tag: 'Day-1 Migration',
    image: '/media/card-karigar.jpg',
    titleEn: '5-Min Vyapar & Excel Import',
    titleHi: '5 मिनट में Vyapar/Excel इम्पोर्ट',
    descEn:
      'Onboard top 50–100 fast movers during the store visit with opening CSV upload.',
    descHi: 'स्टोर विज़िट में ही दुकान के टॉप आइटम CSV/Excel से 5 मिनट में अपलोड करें।',
  },
  {
    tag: 'P4 · Online Preview',
    image: '/media/card-storefront.jpg',
    titleEn: 'Shareable Retail Lookbook',
    titleHi: 'शेयर करने योग्य रिटेल कैटलॉग',
    descEn:
      'Publish curated showroom drops on <shop>.newvora.in with 7-day free live preview.',
    descHi: '7 दिन के मुफ्त प्रीव्यू के साथ <shop>.newvora.in पर अपनी वेबसाइट दिखाएं।',
  },
  {
    tag: 'B2B Trade',
    image: '/media/card-pos.jpg',
    titleEn: 'VIP Wholesale Dealer Portal',
    titleHi: 'VIP होलसेल डीलर पोर्टल',
    descEn:
      'Keep wholesale margins hidden behind dealer login while retail shoppers pay full rate.',
    descHi: 'होलसेल कीमतें केवल लॉगिन किए गए डीलर्स को ही दिखें, आम ग्राहक को रिटेल दर।',
  },
] as const;

const HARDWARE_CHIPS = [
  'TSC Thermal TSPL',
  'TVS Barcode Scanners',
  'Xprinter 2-Up Stickers',
  'QZ Tray Silent Print',
  'WebSerial USB',
  'HSN 7117 GST (3%)',
  'Vyapar CSV Import',
  'Busy / Tally Export',
  '125% Senior Text Mode',
  'Hindi & English UI',
] as const;

const WORKFLOW_STEPS = [
  {
    step: '01',
    timeEn: '00:15 · Purchase Intake',
    timeHi: '00:15 · खरीद एंट्री',
    titleEn: 'Photo any wholesale bill',
    titleHi: 'किसी भी खरीद बिल की फोटो लें',
    descEn:
      'Upload a supplier bill or load the 60-second demo bill. Multi-provider AI reads item names, packs, dozens, and costs.',
    descHi:
      'बिल की फोटो अपलोड करें या 60-सेकंड सैंपल बिल खोलें — AI नाम, पैकेट और दर अपने आप पढ़ता है।',
  },
  {
    step: '02',
    timeEn: '00:45 · Barcode Tags',
    timeHi: '00:45 · बारकोड स्टिकर',
    titleEn: 'Print ciphered price stickers',
    titleHi: 'गुप्त लागत वाले स्टिकर प्रिंट करें',
    descEn:
      'Auto-applies shop margin formula, encodes secret cost letters on each tag, and spools directly to your thermal or PDF printer.',
    descHi:
      'दुकान के मार्जिन से बिक्री मूल्य तय होता है और गुप्त लागत कोड के साथ स्टिकर छपते हैं।',
  },
  {
    step: '03',
    timeEn: '01:00 · Counter POS',
    timeHi: '01:00 · काउंटर बिलिंग',
    titleEn: '1-scan Estimate or GST Invoice',
    titleHi: '1-स्कैन एस्टीमेट या GST बिल',
    descEn:
      'Scan the tag at billing to issue a Kacha slip or CGST/SGST Tax Invoice with owner alerts on excess discounts.',
    descHi:
      'स्टिकर स्कैन करते ही कच्ची पर्ची या पक्का GST बिल बन जाता है, अधिक छूट पर अलर्ट के साथ।',
  },
  {
    step: '04',
    timeEn: 'Real-Time · Inventory',
    timeHi: 'लाइव · स्टॉक रजिस्टर',
    titleEn: 'Rack stock updates automatically',
    titleHi: 'रैक स्टॉक अपने आप अपडेट',
    descEn:
      'Every purchase, counter sale, return, or Vyapar CSV import updates live rack counts with zero double data entry.',
    descHi:
      'हर खरीद, बिक्री और रिटर्न से रैक स्टॉक बिना दुबारा एंट्री के अपने आप बदलता है।',
  },
  {
    step: '05',
    timeEn: 'Storefront · Scale',
    timeHi: 'ऑनलाइन · कैटलॉग',
    titleEn: 'Launch your retail & B2B website',
    titleHi: 'रिटेल और होलसेल वेबसाइट चलाएं',
    descEn:
      'Turn stocked jewellery straight into curated public lookbooks and dealer-only portals with custom domain support.',
    descHi: 'अपने स्टॉक से सीधे रिटेल और B2B होलसेल वेबसाइट पब्लिश करें।',
  },
] as const;

const SEGMENTS = [
  {
    image: '/media/card-wholesale.jpg',
    kickerEn: 'Wholesale Counters',
    kickerHi: 'होलसेल व्यापारी',
    titleEn: 'Move 500 pieces before lunch.',
    titleHi: 'दोपहर से पहले 500 पीस बिल करें।',
    outcomeEn:
      'Convert wholesale carton bills into individual piece barcodes with pack/dozen math automatically done.',
    outcomeHi:
      'कार्टन और दर्जन वाले होलसेल बिलों को मिनटों में पीस-वार बारकोड स्टिकर और डीलर दरों में बदलें।',
    pointsEn: [
      'Pack x Quantity auto-math (packets, dozens, boxes)',
      'VIP B2B dealer portal with protected trade margins',
      'Staff >=10% discount-leak audit trail',
    ],
    pointsHi: [
      'पैकेट x मात्रा का ऑटो गणित (दर्जन, बॉक्स)',
      'सुरक्षित डीलर पोर्टल — आम ग्राहक से रेट छिपे',
      'स्टाफ की 10%+ छूट पर मालिक को तुरंत अलर्ट',
    ],
    proofEn: '60s bill-to-sticker onboarding',
    proofHi: '60 सेकंड में बिल से स्टिकर',
  },
  {
    image: '/media/card-pos.jpg',
    kickerEn: 'Retail Showrooms',
    kickerHi: 'रिटेल शोरूम',
    titleEn: 'Every piece tagged, zero counter wait.',
    titleHi: 'हर पीस पर टैग, काउंटर पर शून्य देरी।',
    outcomeEn:
      'Give festive rush customers fast barcode checkout, neat GST bills, and a live bridal/daily-wear online lookbook.',
    outcomeHi:
      'भीड़ के समय भी तेज़ बारकोड स्कैन बिलिंग, साफ GST इनवॉइस और ग्राहकों के लिए लाइव ऑनलाइन कैटलॉग।',
    pointsEn: [
      'Kacha Estimate -> GST Tax Invoice 1-click convert',
      '125% Large Text + Hindi UI for senior counter staff',
      'Curated lookbooks shareable on any phone',
    ],
    pointsHi: [
      'कच्चा एस्टीमेट -> 1 क्लिक में पक्का GST बिल',
      'सीनियर स्टाफ के लिए बड़ा टेक्स्ट (125%) व हिंदी विकल्प',
      'किसी भी फोन पर खुलने वाला साफ कैटलॉग',
    ],
    proofEn: 'Zero double entry across counters',
    proofHi: 'दुबारा एंट्री की बिल्कुल ज़रूरत नहीं',
  },
  {
    image: '/media/card-karigar.jpg',
    kickerEn: 'Manufacturers & Karigar',
    kickerHi: 'निर्माता व कारीगर',
    titleEn: 'Cost codes hidden, designs first.',
    titleHi: 'गुप्त लागत सुरक्षित, डिज़ाइन आगे।',
    outcomeEn:
      'Print proprietary letter cost codes on every tag so only you know purchase cost while counters see selling MRP.',
    outcomeHi:
      'हर टैग पर गुप्त अक्षर लागत कोड प्रिंट करें ताकि स्टाफ को केवल बिक्री दर दिखे, असली लागत नहीं।',
    pointsEn: [
      '10-letter shop-owned ciphered cost key',
      'Article + colour variant stock tracking by rack',
      '5-minute CSV migration from legacy spreadsheets',
    ],
    pointsHi: [
      'दुकान की अपनी 10-अक्षर गुप्त लागत कुंजी',
      'आर्टिकल व रंग के अनुसार रैक स्टॉक ट्रैकिंग',
      'पुरानी Excel शीट से 5 मिनट में इम्पोर्ट',
    ],
    proofEn: '100% isolated shop data',
    proofHi: '100% अलग व सुरक्षित दुकान डेटा',
  },
  {
    image: '/media/card-storefront.jpg',
    kickerEn: 'Multi-Counter Owners',
    kickerHi: 'मल्टी-काउंटर मालिक',
    titleEn: 'One console, zero blind spots.',
    titleHi: 'एक मालिक कंसोल, शून्य अंधेरा।',
    outcomeEn:
      'Review voids, returns, high discounts, rack quantities, and subscription invoices across counters from anywhere.',
    outcomeHi:
      'कहीं से भी हर काउंटर की छूट, रिटर्न, रैक स्टॉक और बिल हिस्ट्री की पूरी जांच करें।',
    pointsEn: [
      'Per-staff void, return, and discount CSV export',
      'Strict tenant isolation between every shop',
      'Add custom AI workflows with Newvora Delhi studio',
    ],
    pointsHi: [
      'हर स्टाफ के वॉइड, रिटर्न और छूट की CSV रिपोर्ट',
      'हर दुकान के डेटा की पूरी अलग सुरक्षा',
      'Newvora दिल्ली स्टूडियो से कस्टम AI ऑटोमेशन',
    ],
    proofEn: 'Real-time owner visibility',
    proofHi: 'मालिक को हर बदलाव की सीधी जानकारी',
  },
] as const;

export function LandingShowcase({
  locale,
  eyebrow,
  heading,
  accentHeading,
  intro,
  exploreLabel,
  signInLabel,
  heroMedia,
  overviewTitle,
  overviewCards,
}: ShowcaseProps) {
  const bi = (en: string, hi: string) => (locale === 'hi' ? hi : en);
  const [activeStep, setActiveStep] = useState(0);
  const [openSegment, setOpenSegment] = useState(0);
  const stepRefs = useRef<(HTMLDivElement | null)[]>([]);

  useEffect(() => {
    const els = stepRefs.current.filter((x): x is HTMLDivElement => x !== null);
    if (!els.length) return;
    const io = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            const idx = Number(entry.target.getAttribute('data-step-idx'));
            if (!Number.isNaN(idx)) setActiveStep(idx);
          }
        }
      },
      { rootMargin: '-32% 0px -45% 0px', threshold: 0.05 },
    );
    for (const el of els) io.observe(el);
    return () => io.disconnect();
  }, []);

  const rotatingPhrases =
    locale === 'hi'
      ? [
          '60 सेकंड में AI लेबल',
          '1-स्कैन GST बिलिंग POS',
          'लाइव रैक स्टॉक रजिस्टर',
          'रिटेल व होलसेल वेबसाइट',
        ]
      : [
          '60s AI Purchase Labels',
          '1-Scan GST Billing POS',
          'Live Rack Stock Ledger',
          'Retail & B2B Storefront',
        ];

  const railPercent = Math.round(
    ((activeStep + 1) / WORKFLOW_STEPS.length) * 100,
  );
  const returnTo = locale === 'hi' ? '/hi/orgs' : '/orgs';

  return (
    <main id="main" className="ed-main">
      {/* Band 1: Dark Editorial Hero + Dual Velocity Marquees */}
      <section
        className="ed-band band-dark ed-hero-band"
        aria-labelledby="intro"
      >
        <div className="container-shell">
          <div className="ed-hero-grid">
            <div className="hero-copy">
              <p className="eyebrow">
                <span aria-hidden="true" />
                {eyebrow}
              </p>
              <h1 id="intro" className="ed-hero-title">
                {heading}
                <br />
                <em>{accentHeading}</em>
              </h1>
              <p className="intro">{intro}</p>
              <div className="ed-rotating-line">
                <span>{bi('Includes:', 'शामिल मॉड्यूल:')}</span>
                <span className="ed-rotating-pill">
                  <RotatingWord words={rotatingPhrases} />
                </span>
              </div>
              <div className="ed-cta-row">
                <a
                  href={NEWVORA_CONTACT.bookingHref}
                  target="_blank"
                  rel="noreferrer"
                  className="ed-lime-cta roll-btn"
                >
                  <RollLabel
                    text={bi(
                      'Book a 30-min store demo',
                      '30-मिनट स्टोर डेमो बुक करें',
                    )}
                  />
                </a>
                <a href="#overview" className="ed-outline-cta">
                  {exploreLabel}
                </a>
                <a
                  href={`/auth/login?returnTo=${returnTo}`}
                  className="ed-ghost-cta link-grow"
                >
                  <span>{signInLabel}</span>
                  <ArrowSwap />
                </a>
                <InstallApp
                  locale={locale}
                  className="ed-outline-cta install-app"
                />
              </div>
            </div>
            {heroMedia}
          </div>

          <div className="ed-marquee-stack">
            <VelocityMarquee
              restSpeed={22}
              direction={-1}
              ariaLabel={bi(
                'Jewellery counter label and billing workflows',
                'ज्वेलरी लेबल व बिलिंग प्रक्रिया',
              )}
              items={ROW_ONE.map((card) => (
                <article key={card.tag} className="ed-flow-card">
                  <div className="ed-flow-media">
                    <img
                      src={card.image}
                      alt=""
                      loading="lazy"
                      decoding="async"
                    />
                  </div>
                  <div className="ed-flow-body">
                    <span className="ed-flow-tag">{card.tag}</span>
                    <h3>{bi(card.titleEn, card.titleHi)}</h3>
                    <p>{bi(card.descEn, card.descHi)}</p>
                  </div>
                </article>
              ))}
            />
            <VelocityMarquee
              restSpeed={22}
              direction={1}
              ariaLabel={bi(
                'Stock migration and online storefront workflows',
                'स्टॉक और वेबसाइट प्रक्रिया',
              )}
              items={ROW_TWO.map((card) => (
                <article key={card.tag} className="ed-flow-card">
                  <div className="ed-flow-media">
                    <img
                      src={card.image}
                      alt=""
                      loading="lazy"
                      decoding="async"
                    />
                  </div>
                  <div className="ed-flow-body">
                    <span className="ed-flow-tag">{card.tag}</span>
                    <h3>{bi(card.titleEn, card.titleHi)}</h3>
                    <p>{bi(card.descEn, card.descHi)}</p>
                  </div>
                </article>
              ))}
            />
          </div>
        </div>
      </section>

      {/* Band 2: Counter Hardware & Formats Strip */}
      <section
        className="band-light ed-strip-band"
        aria-label={bi(
          'Supported jewellery counter hardware and formats',
          'सपोर्टेड प्रिंटर व फॉर्मेट',
        )}
      >
        <div className="container-shell">
          <p className="ed-strip-label">
            {bi(
              'WORKS WITH EXISTING JEWELLERY COUNTER HARDWARE & ACCOUNTING EXPORTS',
              'आपकी मौजूदा प्रिंटर मशीनों व Vyapar / Excel शीट्स के साथ तुरंत काम करता है',
            )}
          </p>
          <VelocityMarquee
            restSpeed={32}
            direction={-1}
            ariaLabel={bi(
              'Supported hardware and accounting formats',
              'सपोर्टेड हार्डवेयर व फॉर्मेट',
            )}
            items={HARDWARE_CHIPS.map((label) => (
              <span key={label} className="ed-hw-chip">
                {label}
              </span>
            ))}
          />
        </div>
      </section>

      {/* Band 3: Core Workspace Overview (#overview preserved for accessibility & tests) */}
      <section
        className="band-light overview ed-overview"
        id="overview"
        tabIndex={-1}
        aria-labelledby="overview-title"
      >
        <div className="container-shell">
          <Reveal>
            <h2 id="overview-title">{overviewTitle}</h2>
          </Reveal>
          <div className="concept-grid">
            {overviewCards.map((concept, idx) => (
              <Reveal key={concept.key} delayMs={idx * 60}>
                <article className="concept">
                  <div className="concept-icon">{concept.icon}</div>
                  <h3>{concept.title}</h3>
                  <p>{concept.detail}</p>
                </article>
              </Reveal>
            ))}
          </div>
        </div>
      </section>

      {/* Band 4: Proof in Numbers (Odometer) */}
      <section className="ed-band band-dark" aria-labelledby="numbers-heading">
        <div className="container-shell">
          <Reveal className="ed-band-head">
            <p className="eyebrow">
              <span aria-hidden="true" />
              {bi('MEASURED COUNTER SPEED', 'दुकान पर मापी गई गति')}
            </p>
            <h2 id="numbers-heading">
              {bi('Speed at the counter, ', 'काउंटर पर तेज़ी, ')}
              <em>
                {bi('without ₹1L custom fees.', 'बिना ₹1 लाख कस्टम फीस के।')}
              </em>
            </h2>
          </Reveal>

          <div className="ed-odo-grid">
            <Reveal delayMs={0} className="ed-odo-card">
              <OdometerNumber
                value="60s"
                label={bi(
                  'Bill photo to printed barcode tags',
                  'बिल फोटो से बारकोड स्टिकर',
                )}
                className="ed-odo-num"
              />
              <h3>{bi('Purchase to stickers', 'खरीद से स्टिकर')}</h3>
              <p>
                {bi(
                  'AI extraction + pack math + TSPL/PDF tag queue verified on live demo bills.',
                  'AI रीडिंग, पैकेट गणित और स्टिकर प्रिंट 1 मिनट के अंदर।',
                )}
              </p>
            </Reveal>

            <Reveal delayMs={60} className="ed-odo-card">
              <OdometerNumber
                value="₹0"
                label={bi(
                  'Zero custom build cost on P1–P3',
                  'मुख्य प्लान पर शून्य बिल्डिंग फीस',
                )}
                delayMs={120}
                className="ed-odo-num"
              />
              <h3>{bi('Core setup fee', 'शुरुआती बिल्डिंग शुल्क')}</h3>
              <p>
                {bi(
                  'Start a 14-day free store trial in seconds; pay monthly only when your team loves it.',
                  '14 दिन का मुफ्त ट्रायल अभी शुरू करें; संतुष्टि के बाद ही मासिक प्लान चुनें।',
                )}
              </p>
            </Reveal>

            <Reveal delayMs={120} className="ed-odo-card">
              <OdometerNumber
                value="5m"
                label={bi(
                  '5 minutes Vyapar/Excel import',
                  'Vyapar/Excel इम्पोर्ट',
                )}
                delayMs={240}
                className="ed-odo-num"
              />
              <h3>{bi('Opening stock import', 'स्टॉक माइग्रेशन')}</h3>
              <p>
                {bi(
                  'Bring your top 50–100 fast movers from Vyapar, Busy, or Excel on Day 1.',
                  'पहले ही दिन Vyapar, Busy या Excel से अपने टॉप आइटम जोड़ें।',
                )}
              </p>
            </Reveal>

            <Reveal delayMs={180} className="ed-odo-card">
              <OdometerNumber
                value="100%"
                label={bi('100% isolated shop RLS data', 'पूर्ण दुकान डेटा सुरक्षा')}
                delayMs={360}
                className="ed-odo-num"
              />
              <h3>{bi('Tenant data isolation', 'हर दुकान अलग व सुरक्षित')}</h3>
              <p>
                {bi(
                  'Database-level row isolation ensures supplier rates and party lists never cross shops.',
                  'डेटाबेस सुरक्षा के कारण आपकी खरीद दरें व ग्राहक सूची हमेशा गोपनीय रहती है।',
                )}
              </p>
            </Reveal>
          </div>
        </div>
      </section>

      {/* Band 5: Scroll-Linked 5-Step Workflow Rail */}
      <section
        id="workflow"
        className="ed-band band-light"
        aria-labelledby="workflow-heading"
      >
        <div className="container-shell ed-rail-grid">
          <div className="ed-rail-sticky">
            <Reveal className="ed-band-head">
              <p className="eyebrow">
                <span aria-hidden="true" />
                {bi('ONE CONNECTED CHAIN', 'एक जुड़ा हुआ सिस्टम')}
              </p>
              <h2 id="workflow-heading">
                {bi('Five steps, ', 'पाँच कदम, ')}
                <em>{bi('zero re-entry.', 'दुबारा एंट्री बिल्कुल नहीं।')}</em>
              </h2>
              <p>
                {bi(
                  'Purchase bills automatically feed stickers, stickers scan into GST billing, and billing keeps stock and websites accurate.',
                  'खरीद बिल से स्टिकर, स्टिकर से GST बिल और बिल से स्टॉक व वेबसाइट अपने आप अपडेट रहते हैं।',
                )}
              </p>
            </Reveal>
          </div>

          <div className="ed-rail-steps">
            <div className="ed-rail-line" aria-hidden="true">
              <div
                className="ed-rail-fill"
                style={{ height: `${railPercent}%` }}
              />
            </div>
            {WORKFLOW_STEPS.map((s, idx) => (
              <div
                key={s.step}
                ref={(el) => {
                  stepRefs.current[idx] = el;
                }}
                data-step-idx={idx}
                className={`ed-step-card ${activeStep === idx ? 'is-active' : ''}`}
              >
                <span className="ed-step-dot" aria-hidden="true">
                  {s.step}
                </span>
                <span className="ed-step-time">{bi(s.timeEn, s.timeHi)}</span>
                <h3>{bi(s.titleEn, s.titleHi)}</h3>
                <p>{bi(s.descEn, s.descHi)}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Band 6: Expandable Jewellery Segment Panels */}
      <section
        id="segments"
        className="ed-band band-warm"
        aria-labelledby="segments-heading"
      >
        <div className="container-shell">
          <Reveal className="ed-band-head">
            <p className="eyebrow">
              <span aria-hidden="true" />
              {bi('BUILT FOR EVERY JEWELLERY COUNTER', 'हर ज्वेलरी व्यापार के लिए')}
            </p>
            <h2 id="segments-heading">
              {bi('Designed for how ', 'आपकी दुकान के ')}
              <em>{bi('real trades run.', 'असली काम के अनुसार।')}</em>
            </h2>
          </Reveal>

          <div className="ed-panels-row">
            {SEGMENTS.map((seg, idx) => {
              const isOpen = openSegment === idx;
              return (
                <button
                  key={seg.kickerEn}
                  type="button"
                  aria-expanded={isOpen}
                  className={`ed-segment-panel ${isOpen ? 'is-open' : ''}`}
                  onClick={() => setOpenSegment(idx)}
                  onMouseEnter={() => setOpenSegment(idx)}
                >
                  <img
                    className="ed-seg-bg"
                    src={seg.image}
                    alt=""
                    loading="lazy"
                    decoding="async"
                  />
                  <div className="ed-seg-scrim" aria-hidden="true" />
                  <div className="ed-seg-content">
                    <span className="ed-seg-kicker">
                      {bi(seg.kickerEn, seg.kickerHi)}
                    </span>
                    <h3>{bi(seg.titleEn, seg.titleHi)}</h3>
                  </div>

                  {isOpen && (
                    <div className="ed-seg-details ed-seg-content">
                      <p>{bi(seg.outcomeEn, seg.outcomeHi)}</p>
                      <ul className="ed-seg-points">
                        {(locale === 'hi' ? seg.pointsHi : seg.pointsEn).map(
                          (pt) => (
                            <li key={pt}>✓ {pt}</li>
                          ),
                        )}
                      </ul>
                      <span className="ed-seg-proof">
                        {bi(seg.proofEn, seg.proofHi)}
                      </span>
                    </div>
                  )}
                </button>
              );
            })}
          </div>
        </div>
      </section>

      {/* Band 7: Comparison Matrix */}
      <section
        id="compare"
        className="ed-band band-light"
        aria-labelledby="compare-heading"
      >
        <div className="container-shell">
          <Reveal className="ed-band-head">
            <p className="eyebrow">
              <span aria-hidden="true" />
              {bi('HONEST COMPARISON', 'सीधी तुलना')}
            </p>
            <h2 id="compare-heading">
              {bi('Why counters switch to ', 'दुकानदार क्यों चुनते हैं ')}
              <em>New Era Jewels</em>
            </h2>
          </Reveal>

          <div
            className="ed-table-wrap"
            tabIndex={0}
            role="region"
            aria-label={bi('Plan comparison', 'प्लान तुलना')}
          >
            <table className="ed-table">
              <thead>
                <tr>
                  <th>{bi('Option', 'विकल्प')}</th>
                  <th>{bi('Published Price', 'स्पष्ट कीमत')}</th>
                  <th>{bi('AI Bill -> Tags', 'AI बिल -> लेबल')}</th>
                  <th>{bi('₹0 Build Fee', '₹0 बिल्ड शुल्क')}</th>
                  <th>{bi('Discount Leak Guard', 'छूट सुरक्षा')}</th>
                  <th>{bi('Retail + B2B Web', 'ऑनलाइन वेबसाइट')}</th>
                </tr>
              </thead>
              <tbody>
                <tr className="ed-row-highlight">
                  <td>New Era Jewels</td>
                  <td>✓ ₹2k / ₹5k / ₹8k</td>
                  <td>✓ 60s AI OCR</td>
                  <td>✓ (P1–P3)</td>
                  <td>✓ Owner Alert</td>
                  <td>✓ Live Preview</td>
                </tr>
                <tr>
                  <td>Vyapar / Busy Only</td>
                  <td>✓ Varies</td>
                  <td>✕ Manual entry</td>
                  <td>✓</td>
                  <td>Limited</td>
                  <td>✕ No B2B portal</td>
                </tr>
                <tr>
                  <td>Custom Software Agency</td>
                  <td>✕ Hidden quotes</td>
                  <td>✕ Expensive add-on</td>
                  <td>✕ ₹1L–₹4L upfront</td>
                  <td>✕ Custom build</td>
                  <td>✕ Extra retainer</td>
                </tr>
                <tr>
                  <td>Paper Bills + Excel</td>
                  <td>Low cash cost</td>
                  <td>✕ Manual tagging</td>
                  <td>✓</td>
                  <td>✕ Zero audit</td>
                  <td>✕</td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>
      </section>

      {/* Band 8: Published Monthly Plans & Book in One Step */}
      <section
        id="pricing"
        className="ed-band band-pine"
        aria-labelledby="pricing-heading"
      >
        <div className="container-shell">
          <Reveal className="ed-band-head">
            <p className="eyebrow">
              <span aria-hidden="true" />
              {bi(
                'PUBLISHED PRICING · ZERO LOCK-IN',
                'स्पष्ट मासिक कीमतें · कोई लॉक-इन नहीं',
              )}
            </p>
            <h2 id="pricing-heading">
              {bi('Start free on your counter, ', 'अपने काउंटर पर मुफ्त शुरू करें, ')}
              <em>
                {bi('unlock only what pays back.', 'उतना ही चुनें जितना फायदा दे।')}
              </em>
            </h2>
          </Reveal>

          <div className="ed-price-grid">
            <Reveal delayMs={0} className="ed-price-card">
              <span className="ed-flow-tag">Starter · P1</span>
              <h3>{bi('AI Purchase -> Labels', 'AI खरीद -> बारकोड लेबल')}</h3>
              <div className="ed-price-num">
                ₹2,000<small> /{bi('mo', 'माह')}</small>
              </div>
              <ul>
                <li>
                  ✓ {bi('Multi-AI purchase bill OCR', 'मल्टी-AI बिल रीडिंग')}
                </li>
                <li>✓ {bi('Ciphered cost code tags', 'गुप्त लागत कोड स्टिकर')}</li>
                <li>
                  ✓{' '}
                  {bi(
                    'PDF, USB Serial & QZ Tray print',
                    'PDF, USB व थर्मल प्रिंट',
                  )}
                </li>
              </ul>
              <a
                href={`/auth/login?returnTo=${locale === 'hi' ? '/hi/plans' : '/plans'}`}
                className="ed-outline-cta"
              >
                {bi('Start 14-day free trial', '14-दिन मुफ्त ट्रायल')}
              </a>
            </Reveal>

            <Reveal delayMs={60} className="ed-price-card is-raised">
              <span className="ed-flow-tag">Most Popular · P1 + P2</span>
              <h3>{bi('AI Labels + Billing POS', 'AI लेबल + बिलिंग POS')}</h3>
              <div className="ed-price-num">
                ₹5,000<small> /{bi('mo', 'माह')}</small>
              </div>
              <ul>
                <li>
                  ✓{' '}
                  {bi(
                    'Everything in ₹2,000 AI Labels',
                    '₹2,000 प्लान के सभी फीचर्स',
                  )}
                </li>
                <li>
                  ✓{' '}
                  {bi(
                    '1-scan GST & Kacha Estimates',
                    '1-स्कैन GST व कच्चा एस्टीमेट',
                  )}
                </li>
                <li>
                  ✓{' '}
                  {bi(
                    'Owner discount-leak & void audit',
                    'स्टाफ छूट व रिटर्न अलर्ट',
                  )}
                </li>
              </ul>
              <a
                href={`/auth/login?returnTo=${locale === 'hi' ? '/hi/plans' : '/plans'}`}
                className="ed-lime-cta roll-btn"
              >
                <RollLabel
                  text={bi('Try 14 days free →', '14 दिन मुफ्त आज़माएं →')}
                />
              </a>
            </Reveal>

            <Reveal delayMs={120} className="ed-price-card">
              <span className="ed-flow-tag">Full Combo · P1 + P2 + P3</span>
              <h3>
                {bi('Labels + POS + Live Stock', 'लेबल + POS + लाइव स्टॉक')}
              </h3>
              <div className="ed-price-num">
                ₹8,000<small> /{bi('mo', 'माह')}</small>
              </div>
              <ul>
                <li>
                  ✓{' '}
                  {bi(
                    'Everything in ₹5,000 POS Combo',
                    '₹5,000 कॉम्बो के सभी फीचर्स',
                  )}
                </li>
                <li>
                  ✓{' '}
                  {bi(
                    'Live rack stock & Vyapar import',
                    'लाइव रैक स्टॉक व Vyapar इम्पोर्ट',
                  )}
                </li>
                <li>
                  ✓{' '}
                  {bi(
                    'Wholesale margin & formula editor',
                    'होलसेल मार्जिन व फॉर्मूला सेटिंग्स',
                  )}
                </li>
              </ul>
              <a
                href={`/auth/login?returnTo=${locale === 'hi' ? '/hi/plans' : '/plans'}`}
                className="ed-outline-cta"
              >
                {bi('Explore full combo', 'पूरा कॉम्बो देखें')}
              </a>
            </Reveal>
          </div>

          <div className="ed-pledge-strip">
            <div className="ed-pledge-lead">
              <img
                src="/media/card-storefront.jpg"
                alt=""
                className="ed-pledge-thumb"
                loading="lazy"
                decoding="async"
              />
              <div>
                <strong>
                  {bi(
                    'Storefront Upsell (P4): ₹15,000 setup + ₹2,000/mo · Live 7-day preview on <shop>.newvora.in',
                    'ऑनलाइन वेबसाइट (P4): ₹15,000 सेटअप + ₹2,000/माह · <shop>.newvora.in पर 7-दिन लाइव प्रीव्यू',
                  )}
                </strong>
                <p className="ed-muted-dark">
                  {bi(
                    `Questions or custom Tally/AI automation? Call ${NEWVORA_CONTACT.founder} directly at ${NEWVORA_CONTACT.phoneDisplay}.`,
                    `कस्टम Tally या AI ऑटोमेशन के लिए सीधे ${NEWVORA_CONTACT.phoneDisplay} पर बात करें।`,
                  )}
                </p>
              </div>
            </div>
            <div className="ed-cta-row" style={{ marginTop: 0 }}>
              <a
                href={NEWVORA_CONTACT.bookingHref}
                target="_blank"
                rel="noreferrer"
                className="ed-lime-cta roll-btn"
              >
                <RollLabel text={bi('Book 30-min call', '30-मिनट कॉल बुक करें')} />
              </a>
              <a href={NEWVORA_CONTACT.phoneHref} className="ed-outline-cta">
                {bi('Call', 'कॉल')} {NEWVORA_CONTACT.phoneDisplay}
              </a>
            </div>
          </div>
        </div>
      </section>

      {/* Band 9: Concise Trader FAQ */}
      <section className="ed-band band-light" aria-labelledby="faq-heading">
        <div className="container-shell">
          <Reveal className="ed-band-head">
            <h2 id="faq-heading">
              {bi('Common counter ', 'काउंटर पर पूछे जाने वाले ')}
              <em>{bi('questions', 'सवाल')}</em>
            </h2>
          </Reveal>
          <div className="ed-faq-list">
            {[
              {
                qEn: 'Does it work if our shop already uses TSC, TVS, or Xprinter thermal printers?',
                qHi: 'क्या यह हमारी मौजूदा TSC, TVS या Xprinter मशीनों पर चलेगा?',
                aEn: 'Yes. Print instantly over QZ Tray, direct Chrome USB WebSerial, or standard Browser/PDF without waiting for custom drivers during your trial.',
                aHi: 'हाँ। यह QZ Tray, सीधे USB WebSerial या सामान्य ब्राउज़र PDF के ज़रिए तुरंत काम करता है।',
              },
              {
                qEn: 'We already have 1,000+ jewellery items in Vyapar or Excel. Do we re-type them?',
                qHi: 'हमारे पास Vyapar या Excel में 1,000+ आइटम हैं — क्या सब दुबारा टाइप करना होगा?',
                aEn: 'No. Upload your CSV/Excel sheet in the 5-minute Migration Wizard inside Catalogue & Stock to seed opening stock immediately.',
                aHi: 'बिल्कुल नहीं। कैटलॉग में 5-मिनट CSV इम्पोर्ट विज़ार्ड से आपका पुराना स्टॉक तुरंत अपलोड हो जाता है।',
              },
              {
                qEn: 'How do you stop staff from silently giving extra counter discounts?',
                qHi: 'काउंटर पर स्टाफ द्वारा चुपचाप अधिक छूट देने से कैसे रोकें?',
                aEn: 'Every >=10% discount, invoice void, and return is flagged in the owner-only Audit Guard inside Billing History with staff attribution and 1-click CSV export.',
                aHi: 'हर 10%+ छूट, बिल कैंसिल और रिटर्न मालिक के ऑडिट गार्ड में स्टाफ नाम के साथ तुरंत दिखता है।',
              },
              {
                qEn: 'Is our supplier list and purchase rate data shared across shops?',
                qHi: 'क्या हमारी सप्लायर लिस्ट व खरीद दरें किसी दूसरी दुकान को दिखती हैं?',
                aEn: 'Never. Every shop organization is isolated at the Postgres Row-Level Security layer (`NOBYPASSRLS`). Your ciphered cost codes and dealer rates belong strictly to you.',
                aHi: 'कभी नहीं। हर दुकान का डेटा डेटाबेस स्तर पर पूरी तरह अलग और सुरक्षित रहता है।',
              },
            ].map((item) => (
              <details key={item.qEn} className="ed-faq-item">
                <summary>{bi(item.qEn, item.qHi)}</summary>
                <p>{bi(item.aEn, item.aHi)}</p>
              </details>
            ))}
          </div>
        </div>
      </section>

      {/* Band 10: Calm Editorial Footer */}
      <footer className="ed-band band-dark">
        <div className="container-shell">
          <div className="ed-footer-grid">
            <div className="ed-footer-col">
              <h3>{bi('Modules', 'मॉड्यूल')}</h3>
              <ul>
                <li>
                  <a href="#workflow" className="link-grow">
                    {bi('AI Purchase Labels (P1)', 'AI खरीद लेबल (P1)')}
                  </a>
                </li>
                <li>
                  <a href="#workflow" className="link-grow">
                    {bi('Counter Billing POS (P2)', 'काउंटर बिलिंग POS (P2)')}
                  </a>
                </li>
                <li>
                  <a href="#workflow" className="link-grow">
                    {bi('Catalogue & Stock (P3)', 'कैटलॉग व स्टॉक (P3)')}
                  </a>
                </li>
                <li>
                  <a href="#pricing" className="link-grow">
                    {bi(
                      'Retail & B2B Storefront (P4)',
                      'रिटेल व B2B वेबसाइट (P4)',
                    )}
                  </a>
                </li>
              </ul>
            </div>

            <div className="ed-footer-col">
              <h3>{bi('Solutions', 'समाधान')}</h3>
              <ul>
                <li>
                  <a href="#segments" className="link-grow">
                    {bi('Wholesale Counters', 'होलसेल काउंटर')}
                  </a>
                </li>
                <li>
                  <a href="#segments" className="link-grow">
                    {bi('Retail Showrooms', 'रिटेल शोरूम')}
                  </a>
                </li>
                <li>
                  <a href="#compare" className="link-grow">
                    {bi('Compare Alternatives', 'विकल्पों से तुलना')}
                  </a>
                </li>
              </ul>
            </div>

            <div className="ed-footer-col">
              <h3>{bi('Account', 'अकाउंट')}</h3>
              <ul>
                <li>
                  <a
                    href={`/auth/login?returnTo=${returnTo}`}
                    className="link-grow"
                  >
                    {signInLabel}
                  </a>
                </li>
                <li>
                  <a
                    href={locale === 'hi' ? '/hi/plans' : '/plans'}
                    className="link-grow"
                  >
                    {bi('ROI & Plans', 'ROI व प्लान')}
                  </a>
                </li>
                <li>
                  <a href={locale === 'hi' ? '/' : '/hi'} className="link-grow">
                    {locale === 'hi' ? 'English' : 'हिन्दी'}
                  </a>
                </li>
              </ul>
            </div>

            <div className="ed-footer-col">
              <h3>{bi('Newvora Studio · Delhi', 'Newvora स्टूडियो · दिल्ली')}</h3>
              <ul>
                <li>
                  <a href={NEWVORA_CONTACT.phoneHref} className="link-grow">
                    {NEWVORA_CONTACT.phoneDisplay}
                  </a>
                </li>
                <li>
                  <a href={NEWVORA_CONTACT.emailHref} className="link-grow">
                    {NEWVORA_CONTACT.email}
                  </a>
                </li>
                <li>
                  <a
                    href={NEWVORA_CONTACT.bookingHref}
                    target="_blank"
                    rel="noreferrer"
                    className="link-grow"
                  >
                    {bi('Schedule 30-min call ↗', '30-मिनट कॉल बुक करें ↗')}
                  </a>
                </li>
              </ul>
            </div>
          </div>

          <div className="ed-wordmark" aria-hidden="true">
            New Era Jewels
          </div>
        </div>
      </footer>
    </main>
  );
}
