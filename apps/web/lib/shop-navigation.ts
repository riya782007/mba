import type { Feature } from '@mba/contracts';

type Membership = {
  id: string;
  name: string;
  features: readonly Feature[];
  owner: boolean;
};

const MODULES = [
  {
    key: 'ai_labels',
    href: '/labels',
    titleEn: 'AI Labels',
    titleHi: 'AI लेबल',
    descEn: 'Bill photo -> barcode tags in 60s',
    descHi: 'बिल फोटो से 60 सेकंड में स्टिकर',
  },
  {
    key: 'billing',
    href: '/billing',
    titleEn: 'Counter Billing POS',
    titleHi: 'काउंटर बिलिंग POS',
    descEn: '1-scan GST, estimates & staff leak guard',
    descHi: '1-स्कैन GST बिल व स्टाफ छूट सुरक्षा',
  },
  {
    key: 'catalogue_stock',
    href: '/catalogue',
    titleEn: 'Catalogue & Stock',
    titleHi: 'कैटलॉग व स्टॉक',
    descEn: 'Live rack ledger + Vyapar/Excel import',
    descHi: 'लाइव रैक स्टॉक व Vyapar इम्पोर्ट',
  },
  {
    key: 'website_retail',
    href: '/website',
    titleEn: 'Online Storefront',
    titleHi: 'ऑनलाइन वेबसाइट',
    descEn: 'Live preview + shareable jewellery lookbook',
    descHi: 'लाइव प्रीव्यू व शेयर योग्य कैटलॉग',
  },
  {
    key: 'erp',
    href: '/erp',
    titleEn: 'Retail ERP',
    titleHi: 'रिटेल ERP',
    descEn: 'Multi-store, GST entities, size-colour items',
    descHi: 'मल्टी-स्टोर, GST इकाइयाँ, साइज़-रंग आइटम',
  },
] as const;

// Both the account workspace and the console preview must use the same
// destination. The server checks membership and grants again on every visit.
export function shopModules(shop: Membership, locale: string) {
  const base = locale === 'hi' ? '/hi' : '/en';
  return MODULES.filter((m) => m.key !== 'website_retail' || shop.owner).map(
    (m) => {
      const active =
        shop.features.includes(m.key) ||
        (m.key === 'website_retail' && shop.features.includes('website_trade'));
      // Billing retains invoice history after expiry. Owners can set up the
      // storefront before subscribing. Neither route grants write access.
      const available =
        active || m.key === 'billing' || m.key === 'website_retail';
      return {
        ...m,
        active,
        available,
        href: available
          ? base + m.href + '?shop=' + encodeURIComponent(shop.id)
          : base + '/plans',
      };
    },
  );
}

// Legacy account summaries can lack an ID. Ambiguous names and stale IDs
// cannot select a different shop. Only the account overview lists all shops.
export function selectedShops<T extends Pick<Membership, 'id' | 'name'>>(
  shops: T[],
  id?: string,
  name?: string,
): T[] {
  if (id === undefined && name === undefined) return shops;
  const matches = shops.filter((shop) =>
    id !== undefined ? shop.id === id : shop.name === name,
  );
  return matches.length === 1 ? matches : [];
}
