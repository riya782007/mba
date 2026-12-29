export const NEWVORA_CONTACT = {
  founder: 'Riya',
  studio: 'Newvora',
  phoneDisplay: '+91 83770 62790',
  phoneHref: 'tel:+918377062790',
  email: 'riya@newvora.in',
  emailHref:
    'mailto:riya@newvora.in?subject=Custom%20AI%20%26%20Automation%20for%20My%20Jewellery%20Business',
  bookingHref: 'https://calendly.com/ry342315/30min',
  siteHref: 'https://getnewvora.com',
  customHref:
    'mailto:riya@newvora.in?subject=Customisation%20request%20for%20my%20shop',
} as const;

export type RoiInput = {
  weeklyPurchaseBills: number;
  dailyCounterBills: number;
  dailyCounterSalesInr: number;
};

export type RoiResult = {
  hoursSavedPerMonth: number;
  leakageSavedInr: number;
  totalMonthlyValueInr: number;
  paybackMultiple5k: number;
  paybackMultiple8k: number;
  recommendedTier: 'labels' | 'labels_billing' | 'combo';
};

export function computeTraderRoi(input: RoiInput): RoiResult {
  const billsPerWeek = Math.max(0, Math.min(200, input.weeklyPurchaseBills));
  const counterPerDay = Math.max(0, Math.min(500, input.dailyCounterBills));
  const dailySales = Math.max(0, Math.min(2000000, input.dailyCounterSalesInr));

  // Purchase photo -> barcode labels saves ~35 min per wholesale bill; counter scan + GST saves ~2.5 min/bill.
  const labelHours = (billsPerWeek * 4.3 * 35) / 60;
  const billingHours = (counterPerDay * 26 * 2.5) / 60;
  const hoursSavedPerMonth = Math.round(labelHours + billingHours);

  // Typical 1.2% leak protection from owner discount guard, return audit & batch stock ledger across 26 trading days.
  const leakageSavedInr = Math.round(dailySales * 26 * 0.012);
  // Blended owner/staff time value (₹300/hr conservative shop-floor rate) + leakage prevented.
  const totalMonthlyValueInr = Math.round(
    hoursSavedPerMonth * 300 + leakageSavedInr,
  );
  const paybackMultiple5k = Math.max(
    1,
    Math.round((totalMonthlyValueInr / 5000) * 10) / 10,
  );
  const paybackMultiple8k = Math.max(
    1,
    Math.round((totalMonthlyValueInr / 8000) * 10) / 10,
  );

  let recommendedTier: RoiResult['recommendedTier'] = 'labels';
  if (dailySales >= 35000 || counterPerDay >= 15) {
    recommendedTier = 'combo';
  } else if (dailySales >= 12000 || counterPerDay >= 5) {
    recommendedTier = 'labels_billing';
  }

  return {
    hoursSavedPerMonth,
    leakageSavedInr,
    totalMonthlyValueInr,
    paybackMultiple5k,
    paybackMultiple8k,
    recommendedTier,
  };
}

export type PackageSpec = {
  code: 'labels' | 'labels_billing' | 'combo';
  priceNetInr: number;
  badgeEn: string;
  badgeHi: string;
  titleEn: string;
  titleHi: string;
  ratioEn: string;
  ratioHi: string;
  summaryEn: string;
  summaryHi: string;
  chainNoteEn: string;
  chainNoteHi: string;
  features: readonly { en: string; hi: string }[];
  featured?: boolean;
};

export const PACKAGE_TIERS: readonly PackageSpec[] = [
  {
    code: 'labels',
    priceNetInr: 2000,
    badgeEn: 'Starter · P1',
    badgeHi: 'स्टार्टर · P1',
    titleEn: 'AI Purchase -> Barcode Labels',
    titleHi: 'AI खरीद बिल -> बारकोड लेबल',
    ratioEn: '40% capture · 35% lines · 25% print',
    ratioHi: '40% फोटो · 35% पंक्तियाँ · 25% प्रिंट',
    summaryEn:
      'Snap any handwritten or printed wholesale purchase bill and print encrypted-cost TSPL/PDF jewellery tags in under 60 seconds.',
    summaryHi:
      'किसी भी हाथ या छपे खरीद बिल की फोटो लें और 60 सेकंड में गुप्त लागत वाले TSPL/PDF ज्वेलरी स्टिकर प्रिंट करें।',
    chainNoteEn: 'Every printed sticker is ready to scan later in Billing POS.',
    chainNoteHi: 'हर छपा स्टिकर आगे बिलिंग POS में तुरंत स्कैन के लिए तैयार रहता है।',
    features: [
      {
        en: 'Multi-provider AI bill reading + proofreading pass',
        hi: 'मल्टी-प्रोवाइडर AI बिल रीडिंग और क्रॉस-चेक',
      },
      {
        en: '3-tier printer stack: Browser PDF, Direct USB Serial & QZ Tray',
        hi: '3-लेयर प्रिंटिंग: ब्राउज़र PDF, USB सीरियल व QZ Tray',
      },
      {
        en: 'Ciphered purchase cost codes + pack/dozen math',
        hi: 'गुप्त खरीद कोड + पैकेट/दर्जन ऑटो गणित',
      },
    ],
  },
  {
    code: 'labels_billing',
    priceNetInr: 5000,
    badgeEn: 'Most Popular · P1 + P2',
    badgeHi: 'सबसे लोकप्रिय · P1 + P2',
    titleEn: 'AI Labels + Counter Billing POS',
    titleHi: 'AI लेबल + काउंटर बिलिंग POS',
    ratioEn: '62% live cart & totals · 38% scan & tender',
    ratioHi: '62% बिल कार्ट व टोटल · 38% स्कैन व भुगतान',
    summaryEn:
      'Full Vyapar/Busy-grade counter billing with barcode scan speed, GST/Estimate conversion, Khata receipts, and staff discount-leak audit.',
    summaryHi:
      'बारकोड स्कैन स्पीड, GST/कच्चा एस्टीमेट कन्वर्ज़न, खाता बकाया और स्टाफ छूट ऑडिट के साथ पूरा POS काउंटर।',
    chainNoteEn:
      'AI stickers -> instant counter scan -> GST invoice + staff guard.',
    chainNoteHi: 'AI स्टिकर -> तुरंत काउंटर स्कैन -> GST बिल + स्टाफ सुरक्षा।',
    featured: true,
    features: [
      {
        en: 'Everything in ₹2,000 AI Labels included',
        hi: '₹2,000 AI लेबल की सभी सुविधाएँ शामिल',
      },
      {
        en: 'Barcode/camera counter billing, GST + Estimates + Split UPI/Cash',
        hi: 'बारकोड/कैमरा बिलिंग, GST + एस्टीमेट + स्प्लिट UPI/कैश',
      },
      {
        en: 'Owner Audit & Discount-Leak Guard (≥10% discount flags + CSV)',
        hi: 'मालिक ऑडिट और छूट नियंत्रण (10%+ छूट अलर्ट + CSV)',
      },
    ],
  },
  {
    code: 'combo',
    priceNetInr: 8000,
    badgeEn: 'Full Jewellery OS · P1 + P2 + P3',
    badgeHi: 'संपूर्ण ज्वेलरी OS · P1 + P2 + P3',
    titleEn: 'Complete Combo + Catalogue & Stock Ledger',
    titleHi: 'पूर्ण कॉम्बो + कैटलॉग व स्टॉक लेज़र',
    ratioEn: 'Real-time rack ledger + Vyapar/Excel 5-min onboarding',
    ratioHi: 'लाइव रैक लेज़र + Vyapar/Excel 5-मिनट माइग्रेशन',
    summaryEn:
      'Connects every purchase paper, sticker print, counter sale, return, and rack count into one live gold-standard ledger.',
    summaryHi:
      'खरीद बिल, लेबल प्रिंट, बिक्री, वापसी और रैक गिनती को एक लाइव स्टॉक लेज़र में जोड़ता है।',
    chainNoteEn:
      'Unlocks live sync across Purchase -> Labels -> Inventory -> Billing -> Online Store.',
    chainNoteHi: 'खरीद -> लेबल -> इन्वेंट्री -> बिलिंग -> ऑनलाइन स्टोर का लाइव सिंक।',
    features: [
      {
        en: 'Everything in ₹5,000 Labels + Billing included',
        hi: '₹5,000 लेबल + बिलिंग की सभी सुविधाएँ शामिल',
      },
      {
        en: '5-minute Vyapar / Busy / Excel column auto-migration wizard',
        hi: '5-मिनट Vyapar / Busy / Excel कॉलम ऑटो-माइग्रेशन विज़ार्ड',
      },
      {
        en: 'Rack-wise stock alerts, dead/fast mover analytics & VIP margin tiers',
        hi: 'रैक-वार स्टॉक अलर्ट, तेज़/धीमी चाल और VIP मार्जिन स्तर',
      },
    ],
  },
];

export const WORKFLOW_CHAIN = [
  {
    step: '01',
    feature: 'ai_labels',
    titleEn: 'AI Purchase -> Stickers',
    titleHi: 'AI बिल -> लेबल',
    detailEn: 'Paper bill photo becomes barcoded stickers in 60s',
    detailHi: 'कागज़ बिल की फोटो 60 सेकंड में बारकोड स्टिकर बने',
    href: '/labels',
  },
  {
    step: '02',
    feature: 'billing',
    titleEn: '1-Scan Billing & Guard',
    titleHi: '1-स्कैन बिलिंग व ऑडिट',
    detailEn: 'Scan tag for instant GST/Estimate & staff leak guard',
    detailHi: 'टैग स्कैन से तुरंत GST बिल और स्टाफ छूट निगरानी',
    href: '/billing',
  },
  {
    step: '03',
    feature: 'catalogue_stock',
    titleEn: 'Live Stock & Migration',
    titleHi: 'लाइव स्टॉक व माइग्रेशन',
    detailEn: 'Every sale deducts exact rack stock automatically',
    detailHi: 'हर बिक्री अपने आप रैक स्टॉक अपडेट करती है',
    href: '/catalogue',
  },
  {
    step: '04',
    feature: 'website_retail',
    titleEn: 'Retail + Wholesale Store',
    titleHi: 'रिटेल + होलसेल वेबसाइट',
    detailEn: '7-day live preview -> ₹15k build + ₹2k/mo online orders',
    detailHi: '7-दिन लाइव प्रीव्यू -> ₹15k सेटअप + ₹2k/माह ऑर्डर',
    href: '/website',
  },
] as const;

export const CUSTOM_AUTOMATIONS = [
  {
    titleEn: 'Speed-to-Lead Concierge',
    titleHi: 'स्पीड-टू-लीड ऑटो उत्तर',
    detailEn: 'Instant reply + booking slot for Instagram/web buyer enquiries.',
    detailHi: 'Instagram/वेब खरीदारों को सेकंडों में जवाब और कॉल स्लॉट।',
  },
  {
    titleEn: 'Follow-Up & Khata Reminders',
    titleHi: 'फॉलो-अप व बकाया रिमाइंडर',
    detailEn:
      'Automatic payment & pending quote nudges so deals never go cold.',
    detailHi: 'बकाया व पेंडिंग एस्टीमेट की ऑटो याद दिलाने वाला सिस्टम।',
  },
  {
    titleEn: 'Buyer Database Reactivation',
    titleHi: 'पुराने ग्राहक पुनः सक्रियण',
    detailEn: 'Smart festive & restock outreach to dormant wholesale parties.',
    detailHi: 'त्योहार व नए स्टॉक पर पुराने होलसेल ग्राहकों को पर्सनल संदेश।',
  },
  {
    titleEn: 'AI Document & Tally Sync',
    titleHi: 'AI बिल व Tally/Busy सिंक',
    detailEn:
      'Custom PDF/photo intake & accounting bridge tuned to your format.',
    detailHi: 'आपके बिल और एकाउंटिंग फॉर्मेट के अनुसार कस्टम AI सिंक।',
  },
  {
    titleEn: '8 AM Owner Daily Digest',
    titleHi: 'सुबह 8 बजे मालिक रिपोर्ट',
    detailEn:
      'Sales, stock alerts, and discount anomalies delivered every morning.',
    detailHi: 'हर सुबह बिक्री, कम स्टॉक और छूट अलर्ट का सारांश।',
  },
] as const;
