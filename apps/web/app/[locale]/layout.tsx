import '@fontsource-variable/dm-sans/wght.css';
import '@fontsource/instrument-serif/latin-400.css';
import '@fontsource/instrument-serif/latin-400-italic.css';
import '../globals.css';

import type { Metadata } from 'next';
import { cookies } from 'next/headers';
import { notFound } from 'next/navigation';
import { hasLocale, NextIntlClientProvider } from 'next-intl';
import { getTranslations } from 'next-intl/server';
import type { ReactNode } from 'react';

import { routing } from '../../i18n/routing';

type RouteParams = Promise<{ locale: string }>;

export async function generateMetadata({
  params,
}: {
  params: RouteParams;
}): Promise<Metadata> {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) notFound();
  const t = await getTranslations({ locale, namespace: 'site' });
  return { title: t('title'), description: t('description') };
}

export default async function RootLayout({
  children,
  params,
}: {
  children: ReactNode;
  params: RouteParams;
}) {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) notFound();
  const theme =
    (await cookies()).get('mba-theme')?.value === 'light' ? 'light' : 'dark';
  return (
    <html lang={locale === 'en' ? 'en-IN' : 'hi-IN'} data-theme={theme}>
      <body>
        <NextIntlClientProvider>{children}</NextIntlClientProvider>
      </body>
    </html>
  );
}
