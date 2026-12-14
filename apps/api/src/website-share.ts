import {
  type ShareConfig,
  shareConfig,
  type SiteCard,
  type SiteSettings,
  type WebsiteCommand,
} from '@mba/contracts';
import { qrSvg } from '@mba/labels';
import { sql } from 'drizzle-orm';

import { fail } from './billing-book';
import { assertFeature } from './plans';
import {
  buildLineSheet,
  catalogue,
  first,
  groupProductVariants,
  hydrateCards,
  rows,
  type Tx,
} from './website-catalogue';
import { hash, project, sign } from './website-core';

export function parseShareConfig(raw: unknown): ShareConfig {
  const parsed = shareConfig.safeParse(
    raw && typeof raw === 'object' ? raw : {},
  );
  return parsed.success ? parsed.data : shareConfig.parse({});
}

export async function createShare(
  tx: Tx,
  org: string,
  user: string,
  id: string,
  cmd: Extract<WebsiteCommand, { action: 'share' }>,
) {
  const uniqueProducts = [...new Set(cmd.products)];
  const found = await rows<{ id: string }>(
    tx,
    sql`select id from product where id=any(${sql.param(uniqueProducts)}::uuid[])`,
  );
  if (found.length !== uniqueProducts.length) return fail('NOT_FOUND', 404);
  const config = shareConfig.parse({
    ...(cmd.title ? { title: cmd.title } : {}),
    ...(cmd.titleHi ? { titleHi: cmd.titleHi } : {}),
    ...(cmd.note ? { note: cmd.note } : {}),
    channel: cmd.channel,
    layout: cmd.layout,
    showPrices: cmd.showPrices,
  });
  const token = sign('share:' + org + id);
  await tx.execute(
    sql`insert into website_share(id,org_id,token_hash,selection,config,expires_at,created_by)
      values(${id},${org},${hash(token)},${JSON.stringify(uniqueProducts)}::jsonb,${JSON.stringify(config)}::jsonb,now()+make_interval(hours=>${cmd.hours}),${user})`,
  );
  return { id, channel: config.channel };
}

function stripCardPrices(card: SiteCard): SiteCard {
  return {
    ...card,
    price: 0,
    mrp: null,
    savings: 0,
    offerPct: 0,
    hasOffer: false,
    hidePrice: true,
    ...(card.colours
      ? { colours: card.colours.map((c) => ({ ...c, price: 0 })) }
      : {}),
  };
}

export async function loadSharedCatalog(
  tx: Tx,
  org: string,
  host: string,
  hostChannel: 'both' | 'trade' | 'retail',
  s: SiteSettings,
  rawToken: string,
) {
  const row = await first<{
    id: string;
    selection: unknown;
    config: unknown;
    expiry: string;
  }>(
    tx,
    sql`select id,selection,config,expires_at::text expiry from website_share where token_hash=${hash(rawToken)} and revoked_at is null and expires_at>now()`,
  );
  if (!row) return fail('NOT_FOUND', 404);
  const config = parseShareConfig(row.config);
  const isTrade = config.channel === 'trade';
  if (
    isTrade
      ? hostChannel === 'retail' || !s.trade
      : hostChannel === 'trade' || !s.retail
  ) {
    return fail('NOT_FOUND', 404);
  }
  await assertFeature(tx, isTrade ? 'website_trade' : 'website_retail');
  await tx.execute(
    sql`update website_share set views=views+1 where id=${row.id}`,
  );
  const selection = Array.isArray(row.selection)
    ? row.selection.filter((id): id is string => typeof id === 'string')
    : [];
  const inventory = await catalogue(tx, org);
  const projected = inventory.flatMap((i) => {
    if (selection.length && !selection.includes(i.product)) return [];
    const card = project(i, config.channel);
    return card ? [{ ...card, photo: i.photo }] : [];
  });
  const hydrated =
    config.layout === 'linesheet'
      ? await hydrateCards(org, buildLineSheet(projected))
      : await hydrateCards(org, projected, groupProductVariants(projected));
  const items = config.showPrices ? hydrated : hydrated.map(stripCardPrices);
  const categories = [
    ...new Set(
      items
        .map((c) => c.category)
        .filter((c) => c && !/^uncategorized$/i.test(c)),
    ),
  ].sort();
  const url = 'https://' + host + '/catalog/' + encodeURIComponent(rawToken);
  const qr =
    'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(qrSvg(url).svg);
  return {
    share: { ...config, expiresAt: row.expiry, count: items.length },
    items,
    categories,
    qr,
  };
}
