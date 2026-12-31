import type { Metadata } from 'next';
import { cookies } from 'next/headers';
import { getTranslations } from 'next-intl/server';

import { DemoPage } from '../../../components/demo/demo-page';
import { SiteNav } from '../../../components/site-nav';

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale } = await params;
  return locale === 'hi'
    ? {
        title: 'लाइव डेमो · Newvora',
        description:
          'नमूना ज्वेलरी दुकान पर Newvora का हर टूल आज़माएँ: बिल से लेबल, स्कैन बिलिंग, स्टॉक, WhatsApp और वेबसाइट।',
      }
    : {
        title: 'Live demo · Newvora',
        description:
          'Try every Newvora tool on a sample jewellery shop: bill to labels, scan billing, stock, WhatsApp and websites.',
      };
}

export default async function Demo({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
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
      <DemoPage locale={locale} />
    </>
  );
}
