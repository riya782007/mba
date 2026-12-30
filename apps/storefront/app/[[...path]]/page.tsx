import type {
  CampaignPage,
  SiteCard,
  SocialPlatform,
  SocialProfile,
} from '@mba/contracts';
import type { Metadata } from 'next';
import { headers } from 'next/headers';
import { notFound } from 'next/navigation';

import {
  buildStorefrontJsonLd,
  infoPageContent,
  isInfoSlug,
  safeJsonLd,
} from '../seo';
import { type Brand, Shop } from '../shop';
import { site } from '../site';

export type PublicPagePayload = {
  page: CampaignPage;
  heroImage: string | null;
  items: SiteCard[];
  categories: string[];
};

export type LinksHubPayload = {
  pages: Array<{
    slug: string;
    platform: SocialPlatform;
    headline: string;
    headlineHi?: string;
    eyebrow?: string;
    badge?: string;
  }>;
  categories: string[];
  items: SiteCard[];
  social: SocialProfile;
};

export type SharedCatalogPayload = {
  share: {
    title: string;
    titleHi?: string;
    note?: string;
    channel: 'retail' | 'trade';
    layout: 'lookbook' | 'grid' | 'linesheet';
    showPrices: boolean;
    expiresAt: string;
    count: number;
  };
  items: SiteCard[];
  categories: string[];
  qr: string;
};

export type InitialCatalogFilters = {
  category?: string;
  subcategory?: string;
  style?: string;
  colour?: string;
  q?: string;
  skus?: string[];
  band?: string;
  offersOnly?: boolean;
  sort?: 'featured' | 'new' | 'offers' | 'price_asc' | 'price_desc';
  layout?: 'lookbook' | 'grid' | 'linesheet';
};

function isSupportedPath(path: string[]) {
  if (path.length === 0) return true;
  if (path[0] === 'shop') {
    if (path.length === 1) return true;
    if (path.length === 2 && ['new', 'bestsellers'].includes(path[1] ?? ''))
      return true;
    if (path.length === 3 && path[1] === 'c' && !!path[2]) return true;
    if (path.length === 3 && path[1] !== 'c' && !!path[1] && !!path[2])
      return true;
    return false;
  }
  if (
    path.length === 1 &&
    ['search', 'checkout', 'trade', 'links', 'catalog'].includes(path[0] ?? '')
  )
    return true;
  if (path.length === 1 && isInfoSlug(path[0] ?? '')) return true;
  if (path.length === 2 && path[0] === 'p' && !!path[1]) return true;
  if (path.length === 2 && path[0] === 'catalog' && !!path[1]) return true;
  if (path.length === 2 && path[0] === 'trade' && path[1] === 'line-sheet')
    return true;
  if (path.length === 2 && path[0] === 'order' && !!path[1]) return true;
  return false;
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ path?: string[] }>;
}): Promise<Metadata> {
  const path = (await params).path ?? [];
  const res = await site({ action: 'resolve' });
  if (!res.ok) return { title: 'Storefront' };
  const brand = (await res.json()) as Brand;

  if (path[0] === 'p' && path[1]) {
    const pRes = await site({
      action: 'page',
      slug: decodeURIComponent(path[1]).toLowerCase(),
    });
    if (pRes.ok) {
      const data = (await pRes.json()) as PublicPagePayload;
      const title = `${data.page.headline} · ${brand.name}`;
      const description =
        data.page.subheadline || `${data.page.headline} — ${brand.name}`;
      return {
        title,
        description,
        openGraph: {
          title,
          description,
          type: 'website',
          ...(data.heroImage ? { images: [{ url: data.heroImage }] } : {}),
        },
        twitter: {
          card: 'summary_large_image',
          title,
          description,
          ...(data.heroImage ? { images: [data.heroImage] } : {}),
        },
      };
    }
  }

  if (path[0] === 'shop' && path.length === 3 && path[1] !== 'c' && path[2]) {
    const prodRes = await site({
      action: 'catalogue',
      channel: 'retail',
      sku: decodeURIComponent(path[2]),
      page: 0,
      query: '',
    });
    if (prodRes.ok) {
      const body = (await prodRes.json()) as { items: SiteCard[] };
      const item = body.items[0];
      if (item) {
        const title = `${item.name} · ${brand.name}`;
        const description =
          item.description || `${item.name} (${item.colour}) — ${brand.name}`;
        return {
          title,
          description,
          openGraph: {
            title,
            description,
            ...(item.image ? { images: [{ url: item.image }] } : {}),
          },
          twitter: {
            card: 'summary_large_image',
            title,
            description,
            ...(item.image ? { images: [item.image] } : {}),
          },
        };
      }
    }
  }

  if (path[0] === 'catalog' && path[1]) {
    const sharedRes = await site({
      action: 'sharedCatalog',
      share: decodeURIComponent(path[1]),
    });
    if (sharedRes.ok) {
      const data = (await sharedRes.json()) as SharedCatalogPayload;
      const title = `${data.share.title} · ${brand.name}`;
      const description =
        data.share.note ||
        `${data.share.count} curated jewellery designs · ${brand.name}`;
      const firstImage = data.items.find((i) => i.image)?.image;
      return {
        title,
        description,
        openGraph: {
          title,
          description,
          type: 'website',
          ...(firstImage ? { images: [{ url: firstImage }] } : {}),
        },
        twitter: {
          card: 'summary_large_image',
          title,
          description,
          ...(firstImage ? { images: [firstImage] } : {}),
        },
      };
    }
  }

  if (path[0] === 'catalog' && path.length === 1) {
    return {
      title: `Curated Catalogue · ${brand.name}`,
      description: `Browse, filter, save as PDF, and share curated jewellery designs from ${brand.name}.`,
    };
  }

  if (path[0] === 'links') {
    return {
      title: `Links & Drops · ${brand.name}`,
      description: `Shop featured jewellery drops, categories, and collections from ${brand.name}.`,
    };
  }

  if (path.length === 1 && isInfoSlug(path[0] ?? '')) {
    const info = infoPageContent(
      path[0] as Parameters<typeof infoPageContent>[0],
      brand,
    );
    return { title: `${info.title} · ${brand.name}`, description: info.intro };
  }

  return {
    title: brand.name,
    description:
      brand.social?.story ||
      `Explore curated retail and wholesale jewellery from ${brand.name}.`,
    ...(brand.logo ? { openGraph: { images: [{ url: brand.logo }] } } : {}),
  };
}

const queryParam = (v: string | string[] | undefined) =>
  (Array.isArray(v) ? v[0] : v)?.trim() || undefined;

export default async function Page({
  params,
  searchParams,
}: {
  params: Promise<{ path?: string[] }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const path = (await params).path ?? [];
  const rawQuery = await searchParams;
  if (!isSupportedPath(path)) notFound();
  const isOrder = path[0] === 'order' && !!path[1];
  const result = await site({ action: 'resolve' });
  if (!result.ok && !isOrder) notFound();
  const brand: Brand = result.ok
    ? await result.json()
    : {
        name: 'Order',
        retail: false,
        trade: false,
        accent: '#155749',
        shipping: 0,
        minimum: 0,
      };
  let initialItem: SiteCard | undefined;
  let campaignData: PublicPagePayload | undefined;
  let linksHub: LinksHubPayload | undefined;
  let sharedCatalog: SharedCatalogPayload | undefined;

  if (path[0] === 'shop' && path.length === 3 && path[1] !== 'c' && path[2]) {
    if (!brand.retail) notFound();
    const productRes = await site({
      action: 'catalogue',
      channel: 'retail',
      sku: decodeURIComponent(path[2]),
      page: 0,
      query: '',
    });
    if (!productRes.ok) notFound();
    const body = (await productRes.json()) as { items: SiteCard[] };
    const found = body.items[0];
    if (!found) notFound();
    initialItem = found;
  } else if (path[0] === 'p' && path[1]) {
    if (!brand.retail) notFound();
    const pageRes = await site({
      action: 'page',
      slug: decodeURIComponent(path[1]).toLowerCase(),
    });
    if (!pageRes.ok) notFound();
    campaignData = (await pageRes.json()) as PublicPagePayload;
  } else if (path[0] === 'links') {
    if (!brand.retail) notFound();
    const linksRes = await site({ action: 'links' });
    if (!linksRes.ok) notFound();
    linksHub = (await linksRes.json()) as LinksHubPayload;
  } else if (path[0] === 'catalog' && path.length === 1) {
    if (!brand.retail) notFound();
  } else if (path[0] === 'catalog' && path[1]) {
    const sharedRes = await site({
      action: 'sharedCatalog',
      share: decodeURIComponent(path[1]),
    });
    if (!sharedRes.ok) notFound();
    sharedCatalog = (await sharedRes.json()) as SharedCatalogPayload;
  }

  const rawSort = queryParam(rawQuery.sort);
  const rawLayout = queryParam(rawQuery.layout);
  const initialFilters: InitialCatalogFilters = {
    category: queryParam(rawQuery.category),
    subcategory: queryParam(rawQuery.subcategory),
    style: queryParam(rawQuery.style),
    colour: queryParam(rawQuery.colour),
    q: queryParam(rawQuery.q),
    band: queryParam(rawQuery.band),
    offersOnly: queryParam(rawQuery.offers) === '1',
    skus: queryParam(rawQuery.skus)
      ?.split(',')
      .map((s) => s.trim())
      .filter(Boolean)
      .slice(0, 250),
    sort:
      rawSort === 'featured' ||
      rawSort === 'new' ||
      rawSort === 'offers' ||
      rawSort === 'price_asc' ||
      rawSort === 'price_desc'
        ? rawSort
        : undefined,
    layout:
      rawLayout === 'lookbook' ||
      rawLayout === 'grid' ||
      rawLayout === 'linesheet'
        ? rawLayout
        : undefined,
  };

  const host = (await headers()).get('x-site-host') ?? '';
  const jsonLd = buildStorefrontJsonLd({
    brand,
    host,
    path,
    item: initialItem,
    page: campaignData?.page,
    items: campaignData?.items,
    ...(sharedCatalog && sharedCatalog.share.channel === 'retail'
      ? {
          catalog: {
            title: sharedCatalog.share.title,
            description: sharedCatalog.share.note,
            items: sharedCatalog.items,
          },
        }
      : {}),
  });

  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: safeJsonLd(jsonLd) }}
      />
      <Shop
        brand={brand}
        path={path}
        initialItem={initialItem}
        campaignData={campaignData}
        linksHub={linksHub}
        sharedCatalog={sharedCatalog}
        initialFilters={initialFilters}
        dealerUrl={
          (process.env.WEB_ORIGIN ?? '') +
          '/dealer?host=' +
          encodeURIComponent(host)
        }
      />
    </>
  );
}
