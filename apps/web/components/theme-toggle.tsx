'use client';
import { Button } from '@mba/ui/button';
import { useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';

import { Icon } from './icon';

export function ThemeToggle({
  initialTheme,
}: {
  initialTheme: 'light' | 'dark';
}) {
  const t = useTranslations('site');
  const [theme, setTheme] = useState(initialTheme);
  useEffect(() => {
    setTheme(
      document.documentElement.dataset.theme === 'light' ? 'light' : 'dark',
    );
  }, []);
  const target = theme === 'light' ? 'dark' : 'light';
  function toggle() {
    document.documentElement.dataset.theme = target;
    document.cookie = `mba-theme=${target}; Path=/; SameSite=Lax; Max-Age=31536000`;
    setTheme(target);
  }
  const label = t(target === 'light' ? 'lightTheme' : 'darkTheme');
  return (
    <Button
      type="button"
      className="utility"
      onClick={toggle}
      aria-label={label}
      title={label}
    >
      <Icon name={target === 'light' ? 'sun' : 'moon'} />
    </Button>
  );
}
