import { cookies } from 'next/headers';
import Image from 'next/image';
import { getTranslations } from 'next-intl/server';

import { Icon } from '../../components/icon';
import { LandingShowcase } from '../../components/landing-showcase';
import { SiteNav } from '../../components/site-nav';

const concepts = ['organization', 'venture', 'blueprint'] as const;

export default async function Landing({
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
      <LandingShowcase
        locale={locale}
        eyebrow={t('eyebrow')}
        heading={t('heading')}
        accentHeading={t('accentHeading')}
        intro={t('intro')}
        exploreLabel={t('explore')}
        signInLabel={t('signIn')}
        heroMedia={
          <div className="hero-art ed-hero-art">
            <Image
              alt=""
              src="/media/jewels-hero.jpg"
              fill
              sizes="(max-width: 800px) 94vw, 44vw"
              priority
            />
          </div>
        }
        overviewTitle={t('overviewTitle')}
        overviewCards={concepts.map((concept) => ({
          key: concept,
          icon: <Icon name={concept} size={21} />,
          title: t(concept),
          detail: t(`${concept}Detail`),
        }))}
      />
    </>
  );
}
