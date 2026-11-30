'use client';
import { Button } from '@mba/ui/button';
import { useTranslations } from 'next-intl';

export default function ErrorPage({ reset }: { reset: () => void }) {
  const t = useTranslations('site');
  return (
    <main className="container-shell feedback">
      <h1>{t('error')}</h1>
      <Button className="explore" onClick={reset}>
        {t('retry')}
      </Button>
    </main>
  );
}
