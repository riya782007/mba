import type { SiteCard } from '@mba/contracts';
import { headers } from 'next/headers';
import { notFound } from 'next/navigation';

import { type Brand, Shop } from '../shop';
import { site } from '../site';

function isSupportedPath(path: string[]) {
  if (path.length === 0) return true;
  if (path[0] === 'shop') {
    if (path.length === 1) return true;
    if (path.length === 3 && path[1] === 'c' && !!path[2]) return true;
    if (path.length === 3 && path[1] !== 'c' && !!path[1] && !!path[2])
      return true;
    return false;
  }
  if (
    path.length === 1 &&
    ['search', 'checkout', 'trade'].includes(path[0] ?? '')
  )
    return true;
  if (path.length === 2 && path[0] === 'trade' && path[1] === 'line-sheet')
    return true;
  if (path.length === 2 && path[0] === 'order' && !!path[1]) return true;
  return false;
}

export default async function Page({
  params,
}: {
  params: Promise<{ path?: string[] }>;
}) {
  const path = (await params).path ?? [];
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
  }
  const host = (await headers()).get('x-site-host') ?? '';
  return (
    <Shop
      brand={brand}
      path={path}
      initialItem={initialItem}
      dealerUrl={
        (process.env.WEB_ORIGIN ?? '') +
        '/dealer?host=' +
        encodeURIComponent(host)
      }
    />
  );
}
