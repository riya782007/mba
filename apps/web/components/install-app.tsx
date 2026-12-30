'use client';

import { useLocale } from 'next-intl';
import { useEffect, useState } from 'react';

// One tap to install Newvora as an app. Chrome, Edge and Android show their
// own install box; iPhone and iPad, and browsers without one, get short steps.
type Prompt = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
};

const TEXT = {
  en: {
    install: 'Install app',
    installed: 'Installed',
    ios: 'On iPhone or iPad: tap the Share button in Safari, then "Add to Home Screen".',
    other:
      'In your browser menu, choose "Install app" or "Add to Home screen". Chrome and Edge do it in one tap.',
    close: 'Close',
  },
  hi: {
    install: 'ऐप इंस्टॉल करें',
    installed: 'इंस्टॉल हो गया',
    ios: 'iPhone या iPad पर: Safari में Share बटन दबाएँ, फिर "Add to Home Screen" चुनें।',
    other:
      'ब्राउज़र मेनू में "Install app" या "Add to Home screen" चुनें। Chrome और Edge में यह एक टैप में होता है।',
    close: 'बंद करें',
  },
};

export function InstallApp({
  locale,
  className = 'install-app',
}: {
  locale?: string;
  className?: string;
}) {
  const current = useLocale();
  const t = TEXT[(locale ?? current) === 'hi' ? 'hi' : 'en'];
  const [prompt, setPrompt] = useState<Prompt | null>(null);
  const [installed, setInstalled] = useState(false);
  const [help, setHelp] = useState<'ios' | 'other' | null>(null);

  useEffect(() => {
    if (
      window.matchMedia('(display-mode: standalone)').matches ||
      (navigator as Navigator & { standalone?: boolean }).standalone
    )
      setInstalled(true);
    const onPrompt = (e: Event) => {
      e.preventDefault();
      setPrompt(e as Prompt);
    };
    const onInstalled = () => {
      setInstalled(true);
      setPrompt(null);
    };
    window.addEventListener('beforeinstallprompt', onPrompt);
    window.addEventListener('appinstalled', onInstalled);
    // The app's service worker keeps the billing counter working offline.
    navigator.serviceWorker
      ?.register('/erp-sw.js', { scope: '/' })
      .catch(() => undefined);
    return () => {
      window.removeEventListener('beforeinstallprompt', onPrompt);
      window.removeEventListener('appinstalled', onInstalled);
    };
  }, []);

  if (installed) return null;

  const click = async () => {
    if (prompt) {
      await prompt.prompt();
      const choice = await prompt.userChoice;
      if (choice.outcome === 'accepted') setInstalled(true);
      setPrompt(null);
      return;
    }
    const ios =
      /iphone|ipad|ipod/i.test(navigator.userAgent) ||
      (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    setHelp(ios ? 'ios' : 'other');
  };

  return (
    <>
      <button
        type="button"
        className={className}
        onClick={click}
        aria-label={t.install}
        title={t.install}
      >
        <svg
          aria-hidden="true"
          width="16"
          height="16"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="M12 3v12m0 0-4-4m4 4 4-4M5 21h14" />
        </svg>
        <span>{t.install}</span>
      </button>
      {help && (
        <div className="install-help" role="dialog" aria-live="polite">
          <p>{help === 'ios' ? t.ios : t.other}</p>
          <button type="button" onClick={() => setHelp(null)}>
            {t.close}
          </button>
        </div>
      )}
    </>
  );
}
