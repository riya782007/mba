import { headers } from 'next/headers';
import { notFound } from 'next/navigation';

import { type Brand,Shop } from '../shop';
import { site } from '../site';

export default async function Page({
  params,
}: {
  params: Promise<{ path?: string[] }>;
}) {
  const path = (await params).path ?? [];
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
  const host = (await headers()).get('x-site-host') ?? '';
  return (
    <Shop
      brand={brand}
      path={path}
      dealerUrl={
        (process.env.WEB_ORIGIN ?? '') +
        '/dealer?host=' +
        encodeURIComponent(host)
      }
    />
  );
}
