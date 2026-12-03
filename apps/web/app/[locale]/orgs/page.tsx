import { getTranslations } from 'next-intl/server';

// Default destination after sign-in (safeReturnTo). F04 builds organizations here.
export default async function OrgsPage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  const t = await getTranslations('account');
  return (
    <main id="main" className="container-shell account-page">
      <h1>{t('orgsTitle')}</h1>
      <p>{t('orgsComing')}</p>
      <p>
        <a href={locale === 'hi' ? '/hi/account' : '/account'}>
          {t('goToAccount')} →
        </a>
      </p>
    </main>
  );
}
