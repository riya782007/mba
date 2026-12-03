import { getTranslations } from 'next-intl/server';

import { AccountPanel } from '../../../components/account-panel';

// Placeholder account screen for F03; F04+ replaces it with the full shell.
export default async function AccountPage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  const t = await getTranslations('account');
  return (
    <main id="main" className="container-shell account-page">
      <p>
        <a href={locale === 'hi' ? '/hi' : '/'}>← {t('home')}</a>
      </p>
      <h1>{t('title')}</h1>
      <AccountPanel locale={locale} />
    </main>
  );
}
