import {
  type AttributionTag,
  attributionTag,
  type CampaignPage,
  campaignPage,
  type SiteSettings,
  type SocialPlatform,
  youtubeId,
} from '@mba/contracts';
import { sql } from 'drizzle-orm';
import { v7 } from 'uuid';

import { fail } from './billing-book';
import { thumbnail } from './catalogue-media';
import {
  catalogue,
  first,
  logoUrl,
  rows,
  sortCards,
  type Tx,
} from './website-catalogue';
import { project } from './website-core';

export const DEFAULT_MEDIA: Record<SocialPlatform, string> = {
  instagram: 'paid-social',
  facebook: 'paid-social',
  youtube: 'video',
  pinterest: 'discovery',
  snapchat: 'paid-social',
  google: 'cpc',
  x: 'social',
  linkedin: 'social',
  bio: 'bio',
};

export function extractYoutubeId(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (youtubeId.safeParse(trimmed).success) return trimmed;
  try {
    const url = new URL(trimmed);
    const host = url.hostname.toLowerCase();
    if (host === 'youtu.be') {
      const candidate = url.pathname.replace(/^\/+/, '').split('/')[0] ?? '';
      return youtubeId.safeParse(candidate).success ? candidate : null;
    }
    if (
      host === 'youtube.com' ||
      host === 'www.youtube.com' ||
      host === 'm.youtube.com' ||
      host === 'www.youtube-nocookie.com'
    ) {
      const v = url.searchParams.get('v');
      if (v && youtubeId.safeParse(v).success) return v;
      const parts = url.pathname.split('/').filter(Boolean);
      const second = parts[1] ?? '';
      if (
        ['shorts', 'embed', 'live'].includes(parts[0] ?? '') &&
        youtubeId.safeParse(second).success
      ) {
        return second;
      }
    }
  } catch {
    return null;
  }
  return null;
}

export function buildCampaignUrl(opts: {
  host: string;
  slug: string;
  platform: SocialPlatform;
  content?: string;
  term?: string;
}): string {
  const path =
    opts.platform === 'bio' && opts.slug === 'bio'
      ? '/links'
      : '/p/' + encodeURIComponent(opts.slug);
  const url = new URL('https://' + opts.host + path);
  url.searchParams.set('utm_source', opts.platform);
  url.searchParams.set('utm_medium', DEFAULT_MEDIA[opts.platform]);
  url.searchParams.set('utm_campaign', opts.slug);
  const cleanContent = opts.content
    ?.trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '');
  if (cleanContent) url.searchParams.set('utm_content', cleanContent);
  const cleanTerm = opts.term
    ?.trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '');
  if (cleanTerm) url.searchParams.set('utm_term', cleanTerm);
  return url.toString();
}

const cleanTag = (raw: string | null | undefined, fallback: string) => {
  const v = (raw ?? '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
  return v || fallback;
};

export function sanitizeAttribution(
  params: URLSearchParams,
  pageSlug: string,
): AttributionTag {
  const clickFallbacks: Array<[string, string, string]> = [
    ['fbclid', 'facebook', 'paid-social'],
    ['gclid', 'google', 'cpc'],
    ['ttclid', 'tiktok', 'paid-social'],
    ['epik', 'pinterest', 'discovery'],
    ['ScCid', 'snapchat', 'paid-social'],
  ];
  const matched = clickFallbacks.find(([key]) => params.has(key));
  const source = cleanTag(params.get('utm_source') ?? matched?.[1], 'direct');
  const medium = cleanTag(params.get('utm_medium') ?? matched?.[2], 'none');
  const campaign = cleanTag(params.get('utm_campaign'), pageSlug || 'none');
  const content = params.get('utm_content')
    ? cleanTag(params.get('utm_content'), '')
    : undefined;
  const term = params.get('utm_term')
    ? cleanTag(params.get('utm_term'), '')
    : undefined;
  return attributionTag.parse({
    page: cleanTag(pageSlug, 'home'),
    source,
    medium,
    campaign,
    ...(content ? { content } : {}),
    ...(term ? { term } : {}),
  });
}

export type StoredPage = CampaignPage & {
  id: string;
  version: number;
  updated: string;
};

export async function listPages(tx: Tx): Promise<StoredPage[]> {
  const list = await rows<{
    id: string;
    config: unknown;
    version: number;
    updated: string;
  }>(
    tx,
    sql`select id,config,version,updated_at::text updated from website_page order by active desc,updated_at desc`,
  );
  return list.flatMap((r) => {
    const parsed = campaignPage.safeParse(r.config);
    return parsed.success
      ? [{ id: r.id, version: r.version, updated: r.updated, ...parsed.data }]
      : [];
  });
}

export async function savePage(
  tx: Tx,
  org: string,
  user: string,
  page: CampaignPage,
) {
  const checkIds = [
    ...new Set([
      ...page.products,
      ...(page.heroProduct ? [page.heroProduct] : []),
    ]),
  ];
  if (checkIds.length) {
    const found = await rows<{ id: string }>(
      tx,
      sql`select id from product where id=any(${sql.param(checkIds)}::uuid[])`,
    );
    if (found.length !== checkIds.length) return fail('NOT_FOUND', 404);
  }
  const id = v7();
  await tx.execute(
    sql`insert into website_page(id,org_id,slug,platform,active,config,created_by,updated_by)
      values(${id},${org},${page.slug},${page.platform},${page.active},${JSON.stringify(page)}::jsonb,${user},${user})
      on conflict(org_id,slug) do update set platform=excluded.platform,active=excluded.active,config=excluded.config,updated_by=${user},updated_at=now(),version=website_page.version+1`,
  );
  return { slug: page.slug };
}

export async function deletePage(tx: Tx, id: string) {
  const r = await tx.execute(sql`delete from website_page where id=${id}`);
  if (!r.rowCount) return fail('NOT_FOUND', 404);
  return { ok: true };
}

export async function recordAttribution(
  tx: Tx,
  org: string,
  event: 'view' | 'bag' | 'checkout',
  a: AttributionTag,
) {
  await tx.execute(
    sql`insert into website_attribution(id,org_id,page_slug,source,medium,campaign,event_kind,day,hits)
      values(${v7()},${org},${a.page},${a.source},${a.medium},${a.campaign},${event},current_date,1)
      on conflict(org_id,page_slug,source,medium,campaign,event_kind,day)
      do update set hits=website_attribution.hits+1,updated_at=now()`,
  );
  return { ok: true };
}

export async function attributionReport(tx: Tx) {
  const events = await rows<{
    page: string;
    source: string;
    medium: string;
    campaign: string;
    views: number;
    bags: number;
    checkouts: number;
  }>(
    tx,
    sql`select page_slug page,source,medium,campaign,
      coalesce(sum(hits) filter (where event_kind='view'),0)::int views,
      coalesce(sum(hits) filter (where event_kind='bag'),0)::int bags,
      coalesce(sum(hits) filter (where event_kind='checkout'),0)::int checkouts
      from website_attribution
      where day>=current_date-interval '30 days'
      group by page_slug,source,medium,campaign
      order by views desc,bags desc limit 50`,
  );
  const revenue = await rows<{
    page: string;
    source: string;
    campaign: string;
    orders: number;
    paise: number;
  }>(
    tx,
    sql`select coalesce(snapshot->'attribution'->>'page','home') page,
      coalesce(snapshot->'attribution'->>'source','direct') source,
      coalesce(snapshot->'attribution'->>'campaign','none') campaign,
      count(*)::int orders,
      coalesce(sum(amount_paise),0)::float8 paise
      from website_order
      where state in ('paid','shortage','accepted') and created_at>=now()-interval '30 days'
      group by 1,2,3`,
  );
  return events.map((e) => {
    const rev = revenue.find(
      (r) =>
        r.page === e.page && r.source === e.source && r.campaign === e.campaign,
    );
    return {
      ...e,
      orders: rev?.orders ?? 0,
      revenue: rev?.paise ?? 0,
    };
  });
}

export async function loadPublicPage(tx: Tx, org: string, slug: string) {
  const row = await first<{ config: unknown }>(
    tx,
    sql`select config from website_page where slug=${slug} and active`,
  );
  if (!row) return fail('NOT_FOUND', 404);
  const parsed = campaignPage.safeParse(row.config);
  if (!parsed.success || !parsed.data.active) return fail('NOT_FOUND', 404);
  const page = parsed.data;
  const inventory = await catalogue(tx, org);
  const allCards = inventory.flatMap((i) => {
    const card = project(i, 'retail');
    return card ? [{ ...card, photo: i.photo }] : [];
  });
  const categories = [
    ...new Set(
      allCards
        .map((c) => c.category)
        .filter((c) => c && !/^uncategorized$/i.test(c)),
    ),
  ].sort();
  const selected = page.products.length
    ? allCards.filter((c) => page.products.includes(c.product))
    : page.category
      ? allCards.filter(
          (c) => c.category.toLowerCase() === page.category?.toLowerCase(),
        )
      : allCards;
  const sorted = sortCards(selected, page.sort).slice(0, 24);
  const items = await Promise.all(
    sorted.map(async ({ photo, ...item }) => ({
      ...item,
      image: photo ? await thumbnail(org, photo) : null,
    })),
  );
  const heroImage = page.heroProduct
    ? ((await logoUrl(tx, org, page.heroProduct)) ?? items[0]?.image ?? null)
    : (items[0]?.image ?? null);
  return { page, heroImage, items, categories };
}

export async function loadLinksHub(tx: Tx, org: string, s: SiteSettings) {
  const pages = (await listPages(tx))
    .filter((p) => p.active && p.slug !== 'bio')
    .slice(0, 12)
    .map((p) => ({
      slug: p.slug,
      platform: p.platform,
      headline: p.headline,
      headlineHi: p.headlineHi,
      eyebrow: p.eyebrow,
      badge: p.badge,
    }));
  const inventory = await catalogue(tx, org);
  const cards = inventory.flatMap((i) => {
    const card = project(i, 'retail');
    return card ? [{ ...card, photo: i.photo }] : [];
  });
  const categories = [
    ...new Set(
      cards
        .map((c) => c.category)
        .filter((c) => c && !/^uncategorized$/i.test(c)),
    ),
  ].sort();
  const featured = await Promise.all(
    cards.slice(0, 8).map(async ({ photo, ...item }) => ({
      ...item,
      image: photo ? await thumbnail(org, photo) : null,
    })),
  );
  return {
    pages,
    categories,
    items: featured,
    social: s.social ?? {},
  };
}
