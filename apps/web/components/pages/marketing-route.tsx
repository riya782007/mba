import type { Metadata } from 'next';
import { cookies } from 'next/headers';
import { getTranslations } from 'next-intl/server';
import type { ReactNode } from 'react';

import { SiteNav } from '../site-nav';

export function pageMeta(en: [string, string], hi: [string, string]) {
  return async ({
    params,
  }: {
    params: Promise<{ locale: string }>;
  }): Promise<Metadata> => {
    const [title, description] = (await params).locale === 'hi' ? hi : en;
    return { title: title + ' · Newvora', description };
  };
}

/** A marketing page: skip link and the site's top bar, then the page. */
export async function MarketingRoute({
  locale,
  children,
}: {
  locale: string;
  children: ReactNode;
}) {
  const t = await getTranslations('site');
  const theme =
    (await cookies()).get('mba-theme')?.value === 'dark' ? 'dark' : 'light';
  return (
    <>
      <a className="skip" href="#main">
        {t('skip')}
      </a>
      <SiteNav
        locale={locale}
        theme={theme}
        brand={t('brand')}
        navLabel={t('navLabel')}
        overviewLabel={t('overview')}
        languageLabel={t('language')}
        languageShort={t('languageShort')}
        signInLabel={t('signIn')}
      />
      {children}
    </>
  );
}
