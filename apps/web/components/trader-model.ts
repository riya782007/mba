import { listPrices } from '@mba/contracts';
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
    0,
    Math.round((totalMonthlyValueInr / 5000) * 10) / 10,
  );
  const paybackMultiple8k = Math.max(
    0,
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

export const PACKAGE_TIERS = [
  {
    code: 'labels',
    priceNetInr: listPrices.labels / 100,
    title: ['Label Studio', 'लेबल स्टूडियो'],
    task: ['Print labels', 'लेबल छापें'],
    features: [
      ['Read purchase photos and review rows', 'खरीद की फ़ोटो पढ़ें और पंक्तियाँ जाँचें'],
      ['Print QR or barcode stickers', 'QR या बारकोड स्टिकर छापें'],
      [
        'Set up each printer and resume batches',
        'हर प्रिंटर का सेटअप और बाकी स्टिकर दोबारा प्रिंट',
      ],
    ],
  },
  {
    code: 'labels_billing',
    priceNetInr: listPrices.labels_billing / 100,
    title: ['Sales Counter', 'बिक्री काउंटर'],
    task: ['Bill by scan', 'स्कैन से बिल'],
    features: [
      ['Everything in Label Studio', 'लेबल स्टूडियो की सभी सुविधाएँ'],
      [
        'Scan old stickers and bill packs',
        'पुराने स्टिकर स्कैन करें और पैक का बिल बनाएँ',
      ],
      [
        'Estimates, GST bills, returns and khata',
        'एस्टिमेट, GST बिल, वापसी और खाता',
      ],
    ],
  },
  {
    code: 'combo',
    priceNetInr: listPrices.combo / 100,
    title: ['Stock & Counter', 'स्टॉक और काउंटर'],
    task: ['Track every rack', 'रैक का हिसाब'],
    features: [
      ['Everything in Sales Counter', 'बिक्री काउंटर की सभी सुविधाएँ'],
      ['Design catalogue and rack balances', 'डिज़ाइन कैटलॉग और रैक में शेष माल'],
      [
        'Stock import, movement history and pricing',
        'स्टॉक इम्पोर्ट, मूवमेंट और दाम तय करें',
      ],
    ],
  },
] as const;
export const ERP_TIERS = [
  {
    code: 'erp',
    priceNetInr: listPrices.erp / 100,
    title: ['ERP', 'ERP'],
    task: ['Manage stores', 'स्टोर प्रबंधन'],
    features: [
      ['ERP counter, purchases and transfers', 'ERP काउंटर, खरीद और ट्रांसफ़र'],
      [
        'Customers, staff sales and connected inbox',
        'ग्राहक, स्टाफ बिक्री और जुड़ा इनबॉक्स',
      ],
      [
        'Standalone ERP without Label Studio or shop modules',
        'सिर्फ़ ERP, लेबल स्टूडियो और अलग दुकान मॉड्यूल शामिल नहीं',
      ],
    ],
  },
  {
    code: 'erp_suite',
    priceNetInr: listPrices.erp_suite / 100,
    title: ['Jewellery Suite', 'ज्वेलरी सुइट'],
    task: ['Run the full shop', 'पूरी दुकान चलाएँ'],
    features: [
      ['Stock & Counter plus ERP', 'स्टॉक और काउंटर के साथ ERP'],
      ['Purchase planning and branch transfers', 'खरीद योजना और शाखा ट्रांसफ़र'],
      [
        'Staff reports, shopper history and connected inbox',
        'स्टाफ रिपोर्ट, ग्राहक इतिहास और जुड़ा इनबॉक्स',
      ],
    ],
  },
] as const;
export const CORE_PLANS = [...PACKAGE_TIERS, ...ERP_TIERS] as const;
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
    detailEn: 'Optional website with separate setup and monthly billing',
    detailHi: 'वैकल्पिक वेबसाइट का अलग सेटअप और मासिक शुल्क',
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
