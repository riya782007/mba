import { Button } from '@mba/ui/button';
import { cookies } from 'next/headers';
import Image from 'next/image';
import { getTranslations } from 'next-intl/server';

import { Icon } from '../../components/icon';
import { ThemeToggle } from '../../components/theme-toggle';

const concepts = ['organization', 'venture', 'blueprint'] as const;

export default async function Landing({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  const t = await getTranslations('site');
  const theme =
    (await cookies()).get('mba-theme')?.value === 'light' ? 'light' : 'dark';
  return (
    <>
      <a className="skip" href="#main">
        {t('skip')}
      </a>
      <header className="masthead">
        <nav
          className="container-shell flex items-center justify-between"
          aria-label={t('navLabel')}
        >
          <a className="brand" href={locale === 'hi' ? '/hi' : '/'}>
            <span className="mark" aria-hidden="true">
              <i />
              <i />
              <i />
            </span>
            {t('brand')}
          </a>
          <div className="nav-controls">
            <a className="overview-link" href="#overview">
              {t('overview')}
            </a>
            <span className="separator" aria-hidden="true" />
            <a
              className="utility lang"
              href={locale === 'hi' ? '/' : '/hi'}
              aria-label={t('language')}
              title={t('language')}
              hrefLang={locale === 'hi' ? 'en' : 'hi'}
            >
              {t('languageShort')}
            </a>
            <ThemeToggle initialTheme={theme} />
            <a
              className="overview-link"
              href={`/auth/login?returnTo=${locale === 'hi' ? '/hi/account' : '/account'}`}
            >
              {t('signIn')}
            </a>
          </div>
        </nav>
      </header>
      <main id="main" className="container-shell">
        <section className="hero" aria-labelledby="intro">
          <div className="hero-copy">
            <p className="eyebrow">
              <span aria-hidden="true" />
              {t('eyebrow')}
            </p>
            <h1 id="intro">
              {t('heading')}
              <br />
              <em>{t('accentHeading')}</em>
            </h1>
            <p className="intro">{t('intro')}</p>
            <Button asChild className="explore">
              <a href="#overview">
                {t('explore')}
                <Icon name="arrow" size={18} />
              </a>
            </Button>
          </div>
          <div className="hero-art">
            <Image
              alt=""
              src="/architecture.webp"
              fill
              sizes="(max-width: 800px) 94vw, 47vw"
              priority
            />
          </div>
        </section>
        <section
          className="overview"
          id="overview"
          tabIndex={-1}
          aria-labelledby="overview-title"
        >
          <h2 id="overview-title">{t('overviewTitle')}</h2>
          <div className="concept-grid">
            {concepts.map((concept) => (
              <article key={concept} className="concept">
                <div className="concept-icon">
                  <Icon name={concept} size={21} />
                </div>
                <h3>{t(concept)}</h3>
                <p>{t(`${concept}Detail`)}</p>
              </article>
            ))}
          </div>
        </section>
      </main>
    </>
  );
}
