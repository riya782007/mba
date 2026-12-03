'use client';

import { Button } from '@mba/ui/button';
import { useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';

type Profile = {
  email: string;
  fullName: string | null;
  memberships: { slug: string; name: string; role: string }[];
  securityEvents: { id: string; type: string; createdAt: string }[];
};
type State =
  | { status: 'loading' }
  | { status: 'signedOut' }
  | { status: 'error' }
  | { status: 'ready'; profile: Profile };

// Double-submit CSRF token set by the BFF with the session (lib/auth/cookies.ts).
function csrfToken() {
  return document.cookie
    .split('; ')
    .find((c) => c.startsWith('__Host-mba-csrf='))
    ?.slice('__Host-mba-csrf='.length);
}

export function AccountPanel({ locale }: { locale: string }) {
  const t = useTranslations('account');
  const [state, setState] = useState<State>({ status: 'loading' });
  const [leaving, setLeaving] = useState(false);
  const accountPath = locale === 'hi' ? '/hi/account' : '/account';

  useEffect(() => {
    let active = true;
    fetch('/api/me', { cache: 'no-store' })
      .then(async (res) => {
        if (!active) return;
        if (res.status === 401) return setState({ status: 'signedOut' });
        if (!res.ok) return setState({ status: 'error' });
        setState({ status: 'ready', profile: (await res.json()) as Profile });
      })
      .catch(() => active && setState({ status: 'error' }));
    return () => {
      active = false;
    };
  }, []);

  async function signOut() {
    setLeaving(true);
    try {
      const res = await fetch('/auth/logout', {
        method: 'POST',
        headers: { 'x-csrf-token': csrfToken() ?? '' },
      });
      const body = res.ok
        ? ((await res.json()) as { logoutUrl?: string })
        : null;
      window.location.assign(body?.logoutUrl ?? '/');
    } catch {
      window.location.assign('/');
    }
  }

  if (state.status === 'loading') return <p role="status">{t('loading')}</p>;
  if (state.status === 'error') return <p role="alert">{t('unavailable')}</p>;
  if (state.status === 'signedOut')
    return (
      <div className="account-card">
        <p>{t('signedOut')}</p>
        <Button asChild>
          <a href={`/auth/login?returnTo=${encodeURIComponent(accountPath)}`}>
            {t('signIn')}
          </a>
        </Button>
      </div>
    );

  const { profile } = state;
  return (
    <div className="account-card">
      <dl>
        <dt>{t('email')}</dt>
        <dd>{profile.email}</dd>
        <dt>{t('name')}</dt>
        <dd>{profile.fullName ?? t('notSet')}</dd>
      </dl>
      <h2>{t('organizations')}</h2>
      {profile.memberships.length === 0 ? (
        <p>{t('noOrganizations')}</p>
      ) : (
        <ul>
          {profile.memberships.map((m) => (
            <li key={m.slug}>
              {m.name} · {m.role}
            </li>
          ))}
        </ul>
      )}
      <h2>{t('recentActivity')}</h2>
      <ul>
        {profile.securityEvents.slice(0, 5).map((e) => (
          <li key={e.id}>
            {e.type.replaceAll('_', ' ')} ·{' '}
            {new Date(e.createdAt).toLocaleString(
              locale === 'hi' ? 'hi-IN' : 'en-IN',
              { timeZone: 'Asia/Kolkata' },
            )}
          </li>
        ))}
      </ul>
      <Button onClick={signOut} disabled={leaving}>
        {leaving ? t('signingOut') : t('signOut')}
      </Button>
    </div>
  );
}
