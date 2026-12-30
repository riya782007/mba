/*
 * One-time setup fee (owner, 30 Dec): worked out from what the shop asks for,
 * never a round number picked in advance. Every quote starts from the same
 * onboarding base and adds a fixed price per item, so two shops asking for the
 * same work pay the same. Quotes run from ₹10,000 to ₹40,000; anything bigger
 * is priced with an expert. Rupees, before GST (Newvora adds none until it is
 * GST-registered).
 */
export const SETUP_MIN_INR = 10_000;
export const SETUP_MAX_INR = 40_000;

export type SetupItem = {
  id: string;
  en: string;
  hi: string;
  /** What the shop gets, in one line. */
  detailEn: string;
  detailHi: string;
  /** Price of one unit, in rupees. */
  unitInr: number;
  /** Most units one shop can pick here. 1 = a yes/no choice. */
  max: number;
  /** Units the base already covers. */
  included?: number;
  group: 'shop' | 'website' | 'connections';
};

export const SETUP_BASE = {
  inr: 10_000,
  en: 'Onboarding',
  hi: 'ऑनबोर्डिंग',
  detailEn:
    'Shop and billing details, one sticker format, one label printer, one counter, 2-hour staff training, 14 days of free help.',
  detailHi:
    'दुकान व बिल की जानकारी, एक स्टिकर फ़ॉर्मेट, एक लेबल प्रिंटर, एक काउंटर, 2 घंटे स्टाफ ट्रेनिंग, 14 दिन मुफ़्त मदद।',
} as const;

export const SETUP_ITEMS: readonly SetupItem[] = [
  {
    id: 'stock_small',
    en: 'Stock import, up to 2,000 items',
    hi: 'स्टॉक इम्पोर्ट, 2,000 आइटम तक',
    detailEn: 'Your item list or old software export loaded and checked.',
    detailHi: 'आपकी आइटम सूची या पुराने सॉफ़्टवेयर का डेटा लोड और जाँच।',
    unitInr: 2_500,
    max: 1,
    group: 'shop',
  },
  {
    id: 'stock_large',
    en: 'Stock import, 2,001 to 10,000 items',
    hi: 'स्टॉक इम्पोर्ट, 2,001 से 10,000 आइटम',
    detailEn: 'Bigger lists, with rack and design codes matched.',
    detailHi: 'बड़ी सूची, रैक और डिज़ाइन कोड मिलाकर।',
    unitInr: 5_000,
    max: 1,
    group: 'shop',
  },
  {
    id: 'sticker_format',
    en: 'Extra sticker formats',
    hi: 'अतिरिक्त स्टिकर फ़ॉर्मेट',
    detailEn:
      'Each extra supplier or old-software sticker taught to the scanner.',
    detailHi: 'हर अतिरिक्त सप्लायर या पुराने सॉफ़्टवेयर का स्टिकर स्कैनर को सिखाना।',
    unitInr: 1_000,
    max: 5,
    group: 'shop',
  },
  {
    id: 'printer',
    en: 'Extra label printers',
    hi: 'अतिरिक्त लेबल प्रिंटर',
    detailEn: 'Each extra printer set up, aligned and tested.',
    detailHi: 'हर अतिरिक्त प्रिंटर का सेटअप, अलाइनमेंट और टेस्ट।',
    unitInr: 1_000,
    max: 5,
    group: 'shop',
  },
  {
    id: 'counter',
    en: 'Extra branches or counters',
    hi: 'अतिरिक्त शाखा या काउंटर',
    detailEn: 'Each extra store or counter with its own bill series and staff.',
    detailHi: 'हर अतिरिक्त स्टोर या काउंटर, अपनी बिल सीरीज़ और स्टाफ के साथ।',
    unitInr: 2_500,
    max: 4,
    group: 'shop',
  },
  {
    id: 'training',
    en: 'Extra training visits',
    hi: 'अतिरिक्त ट्रेनिंग विज़िट',
    detailEn: 'Each extra half-day at the shop in Delhi NCR, or on a call.',
    detailHi: 'दिल्ली NCR में दुकान पर या कॉल पर हर अतिरिक्त आधा दिन।',
    unitInr: 2_000,
    max: 3,
    group: 'shop',
  },
  {
    id: 'website',
    en: 'Shop website setup',
    hi: 'दुकान की वेबसाइट सेटअप',
    detailEn:
      'Design, your domain connected, share catalogue and first 50 products with photos.',
    detailHi: 'डिज़ाइन, आपका डोमेन, शेयर कैटलॉग और फ़ोटो के साथ पहले 50 प्रोडक्ट।',
    unitInr: 8_000,
    max: 1,
    group: 'website',
  },
  {
    id: 'website_products',
    en: 'More website products',
    hi: 'वेबसाइट पर और प्रोडक्ट',
    detailEn: 'Each further 100 products with photos and prices.',
    detailHi: 'फ़ोटो और दाम के साथ हर अगले 100 प्रोडक्ट।',
    unitInr: 2_000,
    max: 5,
    group: 'website',
  },
  {
    id: 'whatsapp',
    en: 'WhatsApp number and messages',
    hi: 'WhatsApp नंबर और संदेश',
    detailEn:
      'Your number connected, with bill, due-reminder and order messages approved.',
    detailHi: 'आपका नंबर जुड़ा, बिल, बकाया रिमाइंडर और ऑर्डर संदेश मंज़ूर।',
    unitInr: 3_000,
    max: 1,
    group: 'connections',
  },
  {
    id: 'razorpay',
    en: 'Online payments (your Razorpay)',
    hi: 'ऑनलाइन पेमेंट (आपका Razorpay)',
    detailEn: 'Payment links on bills and website checkout.',
    detailHi: 'बिल पर पेमेंट लिंक और वेबसाइट चेकआउट।',
    unitInr: 2_500,
    max: 1,
    group: 'connections',
  },
  {
    id: 'courier',
    en: 'Courier booking (your Shiprocket)',
    hi: 'कूरियर बुकिंग (आपका Shiprocket)',
    detailEn: 'Book pickups and send tracking from an order.',
    detailHi: 'ऑर्डर से पिकअप बुक करें और ट्रैकिंग भेजें।',
    unitInr: 3_000,
    max: 1,
    group: 'connections',
  },
  {
    id: 'accounts',
    en: "Accountant's Tally or Busy format",
    hi: 'अकाउंटेंट का Tally या Busy फ़ॉर्मेट',
    detailEn: 'Exports shaped to what your accountant imports.',
    detailHi: 'आपके अकाउंटेंट के इम्पोर्ट फ़ॉर्मेट में एक्सपोर्ट।',
    unitInr: 4_000,
    max: 1,
    group: 'connections',
  },
  {
    id: 'einvoice',
    en: 'E-invoice filing (your GST provider)',
    hi: 'ई-इनवॉइस फ़ाइलिंग (आपका GST प्रदाता)',
    detailEn: 'E-invoices filed straight from the bill.',
    detailHi: 'बिल से सीधे ई-इनवॉइस फ़ाइल।',
    unitInr: 4_000,
    max: 1,
    group: 'connections',
  },
  {
    id: 'meta_catalogue',
    en: 'Facebook and Instagram catalogue',
    hi: 'Facebook व Instagram कैटलॉग',
    detailEn: 'Your items kept in step with your Meta shop.',
    detailHi: 'आपके आइटम Meta शॉप में अपडेट रहें।',
    unitInr: 3_000,
    max: 1,
    group: 'connections',
  },
  {
    id: 'ad_tracking',
    en: 'Ad sales tracking (Meta)',
    hi: 'विज्ञापन से बिक्री ट्रैकिंग (Meta)',
    detailEn: 'Bills matched to the click-to-WhatsApp ads that brought them.',
    detailHi: 'बिल उन WhatsApp विज्ञापनों से जुड़ें जिनसे ग्राहक आए।',
    unitInr: 5_000,
    max: 1,
    group: 'connections',
  },
  {
    id: 'marketplace',
    en: 'Marketplace orders',
    hi: 'मार्केटप्लेस ऑर्डर',
    detailEn: 'Each of Amazon, Flipkart or Myntra, with your seller account.',
    detailHi: 'Amazon, Flipkart या Myntra में से हर एक, आपके सेलर अकाउंट से।',
    unitInr: 6_000,
    max: 3,
    group: 'connections',
  },
];

export type SetupQuote = {
  lines: { id: string; en: string; hi: string; units: number; inr: number }[];
  totalInr: number;
  /** True when the work runs past ₹40,000 and needs an expert to price it. */
  needsExpert: boolean;
};

/** The setup fee for what the shop picked: base plus each item, capped at ₹40,000. */
export function setupQuote(
  picked: Readonly<Record<string, number>>,
  /** Live unit prices that replace the list ones, e.g. the website build price. */
  prices: Readonly<Partial<Record<string, number>>> = {},
): SetupQuote {
  const lines: SetupQuote['lines'] = [
    {
      id: 'base',
      en: SETUP_BASE.en,
      hi: SETUP_BASE.hi,
      units: 1,
      inr: SETUP_BASE.inr,
    },
  ];
  // One stock import at most: the bigger one replaces the smaller.
  const stock = (picked.stock_large ?? 0) > 0 ? 'stock_small' : '';
  for (const item of SETUP_ITEMS) {
    if (item.id === stock) continue;
    const raw = Math.floor(Number(picked[item.id] ?? 0));
    const units = Math.max(
      0,
      Math.min(item.max, Number.isFinite(raw) ? raw : 0),
    );
    const billed = Math.max(0, units - (item.included ?? 0));
    const unit = prices[item.id] ?? item.unitInr;
    if (billed)
      lines.push({
        id: item.id,
        en: item.en,
        hi: item.hi,
        units,
        inr: billed * unit,
      });
  }
  const sum = lines.reduce((a, l) => a + l.inr, 0);
  return {
    lines,
    totalInr: Math.max(SETUP_MIN_INR, Math.min(SETUP_MAX_INR, sum)),
    needsExpert: sum > SETUP_MAX_INR,
  };
}
