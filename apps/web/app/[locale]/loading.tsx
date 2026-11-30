import { useTranslations } from 'next-intl';

export default function Loading() {
  const t = useTranslations('site');
  return (
    <main className="container-shell feedback" aria-busy="true">
      <p role="status">{t('loading')}</p>
      <div className="skeleton" />
    </main>
  );
}
