import type { CampaignPage, SiteCard, SocialProfile } from '@mba/contracts';

export type BrandSummary = {
  name: string;
  accent: string;
  retail: boolean;
  trade: boolean;
  minimum: number;
  shipping: number;
  logo?: string;
  social?: SocialProfile;
};

export type InfoSlug =
  | 'about'
  | 'shipping'
  | 'returns'
  | 'size-guide'
  | 'faq'
  | 'contact'
  | 'privacy'
  | 'terms';

export const INFO_SLUGS: readonly InfoSlug[] = [
  'about',
  'shipping',
  'returns',
  'size-guide',
  'faq',
  'contact',
  'privacy',
  'terms',
];

export function isInfoSlug(value: string): value is InfoSlug {
  return (INFO_SLUGS as readonly string[]).includes(value);
}

const inrString = (paise: number) => (paise / 100).toFixed(2);

export function safeJsonLd(data: unknown): string {
  return JSON.stringify(data).replace(/</g, '\\u003c');
}

function collectionSchema(opts: {
  name: string;
  description: string;
  url: string;
  origin: string;
  brandName: string;
  items: SiteCard[];
}) {
  return {
    '@context': 'https://schema.org',
    '@type': 'CollectionPage',
    name: opts.name,
    description: opts.description,
    url: opts.url,
    isPartOf: { '@type': 'WebSite', name: opts.brandName, url: opts.origin },
    mainEntity: {
      '@type': 'ItemList',
      itemListElement: opts.items.slice(0, 12).map((card, idx) => ({
        '@type': 'ListItem',
        position: idx + 1,
        url: `${opts.origin}/shop/${encodeURIComponent(card.category || 'all')}/${encodeURIComponent(card.sku)}`,
        name: card.name,
      })),
    },
  };
}

export function buildStorefrontJsonLd(opts: {
  brand: BrandSummary;
  host: string;
  path: string[];
  item?: SiteCard;
  page?: CampaignPage;
  items?: SiteCard[];
  catalog?: { title: string; description?: string; items: SiteCard[] };
}) {
  const origin = opts.host ? 'https://' + opts.host : '';
  const url = origin + (opts.path.length ? '/' + opts.path.join('/') : '/');
  if (opts.item) {
    return {
      '@context': 'https://schema.org',
      '@type': 'Product',
      name: opts.item.name,
      sku: opts.item.sku,
      category: opts.item.category || 'Jewellery',
      color: opts.item.colour,
      description:
        opts.item.description || `${opts.item.name} · ${opts.brand.name}`,
      ...(opts.item.image ? { image: [opts.item.image] } : {}),
      brand: { '@type': 'Brand', name: opts.brand.name },
      offers: {
        '@type': 'Offer',
        url,
        priceCurrency: 'INR',
        price: inrString(opts.item.price),
        availability: 'https://schema.org/InStock',
        itemCondition: 'https://schema.org/NewCondition',
        seller: { '@type': 'Organization', name: opts.brand.name },
      },
    };
  }
  if (opts.page && opts.items) {
    return collectionSchema({
      name: opts.page.headline,
      description: opts.page.subheadline || opts.page.headline,
      url,
      origin,
      brandName: opts.brand.name,
      items: opts.items,
    });
  }
  if (opts.catalog) {
    return collectionSchema({
      name: opts.catalog.title,
      description: opts.catalog.description || opts.catalog.title,
      url,
      origin,
      brandName: opts.brand.name,
      items: opts.catalog.items,
    });
  }
  return {
    '@context': 'https://schema.org',
    '@type': 'Store',
    name: opts.brand.name,
    url: origin,
    ...(opts.brand.logo ? { logo: opts.brand.logo } : {}),
    ...(opts.brand.social?.city
      ? {
          address: {
            '@type': 'PostalAddress',
            addressLocality: opts.brand.social.city,
            addressCountry: 'IN',
          },
        }
      : {}),
  };
}

export type InfoSection = { h: string; hHi: string; p: string; pHi: string };
export type InfoPage = {
  title: string;
  titleHi: string;
  intro: string;
  introHi: string;
  sections: InfoSection[];
};

export function infoPageContent(slug: InfoSlug, brand: BrandSummary): InfoPage {
  const shippingRs = `₹${Math.round(brand.shipping / 100)}`;
  const minTradeRs = `₹${Math.round(brand.minimum / 100)}`;
  const city = brand.social?.city || 'India';
  const phone = brand.social?.phone
    ? `+91 ${brand.social.phone}`
    : 'the store desk';
  const email = brand.social?.email || 'our store contact';
  const story =
    brand.social?.story ||
    `${brand.name} curates lightweight imitation and fashion jewellery designed for everyday wear, weddings, and festive gifting.`;

  switch (slug) {
    case 'about':
      return {
        title: `About ${brand.name}`,
        titleHi: `${brand.name} के बारे में`,
        intro: story,
        introHi: story,
        sections: [
          {
            h: 'Craft & finish',
            hHi: 'कारीगरी और फिनिश',
            p: 'Every piece is curated for comfortable all-day wear with skin-friendly alloys and protective plating.',
            pHi: 'हर डिज़ाइन हल्के और आरामदायक पहनने के लिए चुना गया है।',
          },
          {
            h: 'Retail & wholesale',
            hHi: 'खुदरा और थोक',
            p: brand.trade
              ? `Shop individual pieces online with flat ${shippingRs} delivery, or apply for an approved trade account for bulk orders starting at ${minTradeRs}.`
              : `Shop verified designs directly from our live stock with flat ${shippingRs} pan-India delivery.`,
            pHi: brand.trade
              ? `खुदरा ऑर्डर ${shippingRs} डिलीवरी पर मँगवाएँ या ${minTradeRs} न्यूनतम थोक ऑर्डर के लिए डीलर आवेदन करें।`
              : `${shippingRs} डिलीवरी के साथ सीधे हमारे लाइव स्टॉक से खरीदें।`,
          },
        ],
      };
    case 'shipping':
      return {
        title: 'Shipping Policy',
        titleHi: 'डिलीवरी नीति',
        intro: `Flat ${shippingRs} shipping across India on prepaid retail orders.`,
        introHi: `प्रीपेड खुदरा ऑर्डर पर पूरे भारत में ${shippingRs} डिलीवरी शुल्क।`,
        sections: [
          {
            h: 'Stock confirmation & dispatch',
            hHi: 'स्टॉक पुष्टि और डिस्पैच',
            p: `Every order is verified against live rack stock before confirmation. Shipping is ${shippingRs} per order, inclusive of applicable GST rules.`,
            pHi: `हर ऑर्डर की पुष्टि लाइव स्टॉक जाँच के बाद होती है। डिलीवरी शुल्क ${shippingRs} प्रति ऑर्डर है।`,
          },
          {
            h: 'Order tracking',
            hHi: 'ऑर्डर ट्रैकिंग',
            p: 'Use your private tracking link after checkout to see live confirmation and dispatch status.',
            pHi: 'चेकआउट के बाद मिले निजी लिंक से ऑर्डर की स्थिति देखें।',
          },
        ],
      };
    case 'returns':
      return {
        title: 'Returns & Refunds',
        titleHi: 'रिटर्न और रिफ़ंड',
        intro: 'Clear, transparent order confirmation and refund handling.',
        introHi: 'स्पष्ट और सुरक्षित ऑर्डर पुष्टि एवं रिफ़ंड प्रक्रिया।',
        sections: [
          {
            h: 'If an item sells out before acceptance',
            hHi: 'यदि पुष्टि से पहले स्टॉक समाप्त हो जाए',
            p: 'Stock is checked live at checkout and re-verified when the shop accepts your order. If an item cannot be fulfilled, the shop issues a full refund via Razorpay.',
            pHi: 'दुकान द्वारा अस्वीकार किए जाने पर Razorpay द्वारा पूरा रिफ़ंड जारी किया जाता है।',
          },
          {
            h: 'Assistance',
            hHi: 'सहायता',
            p: `For return or exchange questions, reach ${brand.name} via ${phone} or ${email}.`,
            pHi: `रिटर्न सहायता के लिए ${phone} या ${email} पर संपर्क करें।`,
          },
        ],
      };
    case 'size-guide':
      return {
        title: 'Size & Length Guide',
        titleHi: 'साइज़ और लंबाई गाइड',
        intro: 'Quick measurements to pick the right fit before checkout.',
        introHi: 'सही फिट चुनने के लिए आसान माप गाइड।',
        sections: [
          {
            h: 'Necklaces',
            hHi: 'हार / नेकलेस',
            p: 'Choker: 30–36 cm · Princess: 42–48 cm · Matinee: 50–60 cm · Long Haar: 70+ cm.',
            pHi: 'चोकर: 30–36 सेमी · प्रिंसेस: 42–48 सेमी · लॉन्ग हार: 70+ सेमी।',
          },
          {
            h: 'Bangles & Kada',
            hHi: 'चूड़ियाँ और कड़ा',
            p: 'Standard Indian sizes: 2-2 (54 mm), 2-4 (57 mm), 2-6 (60 mm), 2-8 (63 mm).',
            pHi: 'मानक भारतीय साइज़: 2-2 (54 मिमी), 2-4 (57 मिमी), 2-6 (60 मिमी), 2-8 (63 मिमी)।',
          },
        ],
      };
    case 'faq':
      return {
        title: 'Frequently Asked Questions',
        titleHi: 'अक्सर पूछे जाने वाले सवाल',
        intro: `Answers for shoppers visiting ${brand.name}.`,
        introHi: `${brand.name} के ग्राहकों के लिए सामान्य प्रश्न।`,
        sections: [
          {
            h: 'Is this fine gold or artificial jewellery?',
            hHi: 'क्या यह असली सोना है या आर्टिफ़िशियल ज्वेलरी?',
            p: 'We specialize in curated artificial and fashion jewellery designed for festive, bridal, and daily wear.',
            pHi: 'हम शादी, त्योहार और दैनिक उपयोग के लिए आर्टिफ़िशियल ज्वेलरी प्रदान करते हैं।',
          },
          {
            h: 'How do wholesale dealers order?',
            hHi: 'थोक डीलर कैसे ऑर्डर करें?',
            p: brand.trade
              ? `Visit /trade to sign in and request dealer approval. Once approved, trade rates and quote requests unlock (minimum ${minTradeRs}).`
              : 'Trade access is currently closed on this storefront.',
            pHi: brand.trade
              ? `/trade पर जाकर साइन इन करें और डीलर स्वीकृति माँगें (न्यूनतम ऑर्डर ${minTradeRs})।`
              : 'इस स्टोर पर थोक पोर्टल अभी बंद है।',
          },
        ],
      };
    case 'contact':
      return {
        title: `Contact ${brand.name}`,
        titleHi: `${brand.name} से संपर्क करें`,
        intro: `Reach our team in ${city} for order support and wholesale enquiries.`,
        introHi: `ऑर्डर या थोक पूछताछ के लिए संपर्क करें।`,
        sections: [
          {
            h: 'Direct contact',
            hHi: 'सीधा संपर्क',
            p: `Phone: ${phone} · Email: ${email} · Location: ${city}.`,
            pHi: `फ़ोन: ${phone} · ईमेल: ${email} · स्थान: ${city}।`,
          },
        ],
      };
    case 'privacy':
      return {
        title: 'Privacy Policy',
        titleHi: 'गोपनीयता नीति',
        intro: `How ${brand.name} protects your delivery and payment details.`,
        introHi: `${brand.name} आपकी जानकारी की सुरक्षा कैसे करता है।`,
        sections: [
          {
            h: 'Order & delivery data',
            hHi: 'ऑर्डर की जानकारी',
            p: 'Your name, mobile number, and delivery address are encrypted and used strictly to fulfil your order and provide status tracking. Payments are processed directly through Razorpay.',
            pHi: 'आपका नाम, मोबाइल और पता केवल ऑर्डर डिलीवरी के लिए एन्क्रिप्टेड रूप में उपयोग होता है।',
          },
        ],
      };
    case 'terms':
      return {
        title: 'Terms & Conditions',
        titleHi: 'नियम और शर्तें',
        intro: `Storefront terms for ${brand.name}.`,
        introHi: `${brand.name} स्टोर की शर्तें।`,
        sections: [
          {
            h: 'Pricing & acceptance',
            hHi: 'कीमतें और स्वीकृति',
            p: 'All prices are listed in INR. Paid orders are confirmed against live inventory before dispatch; rejected orders enter refund processing.',
            pHi: 'सभी कीमतें INR में हैं। भुगतान किए गए ऑर्डर की पुष्टि लाइव स्टॉक के अनुसार होती है।',
          },
        ],
      };
  }
}
