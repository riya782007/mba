'use client';
import { useLocale } from 'next-intl';

import type { shopModules } from '../lib/shop-navigation';
type Topic = ReturnType<typeof shopModules>[number]['key'];
export function ManualLink({ shop, topic }: { shop: string; topic?: Topic }) {
  const locale = useLocale();
  const params = new URLSearchParams({ shop, ...(topic ? { topic } : {}) });
  return (
    <a
      className="manual-link"
      href={'/' + locale + '/account?' + params + '#manual'}
    >
      {locale === 'hi' ? 'दुकान गाइड' : 'Shop manual'}
    </a>
  );
}
