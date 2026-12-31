'use client';

import { type AccountView, accountViewSchema } from '@mba/contracts';
import { useLocale, useTranslations } from 'next-intl';
import { useCallback, useEffect, useState } from 'react';

import { accountRequest } from './account/client';
import { Profile } from './account/profile';
import { Security } from './account/security';
import { Icon } from './icon';
import { ShopManual } from './shop-manual';
import { StartShop } from './start-shop';
import { MyInvites, ShopTeam } from './team-panel';
import { TraderWorkspace } from './trader-workspace';

export function AccountPanel({
  page,
  activeSlug,
}: {
  page: 'account' | 'orgs';
  activeSlug?: string;
}) {
  const t = useTranslations('account');
  const locale = useLocale();
  const site = useTranslations('site');
  const [account, setAccount] = useState<AccountView>();
  const [error, setError] = useState(false);
  const [welcome, setWelcome] = useState(false);
  const load = useCallback(async () => {
    setError(false);
    try {
      setAccount(accountViewSchema.parse(await accountRequest('/api/me')));
    } catch {
      setError(true);
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);
  useEffect(() => {
    if (
      typeof window !== 'undefined' &&
      new URLSearchParams(window.location.search).get('welcome') === '1'
    )
      setWelcome(true);
  }, [activeSlug]);

  const activeOrg = activeSlug
    ? account?.memberships.find((org) => org.slug === activeSlug)
    : undefined;
  const heading =
    page === 'account'
      ? locale === 'hi'
        ? 'खाता सेटिंग'
        : 'Account settings'
      : activeOrg
        ? activeOrg.name
        : t('orgs');

  return (
    <>
      <a className="skip" href="#main">
        {site('skip')}
      </a>
      <header className="masthead">
        <nav
          className="container-shell flex items-center justify-between"
          aria-label={site('navLabel')}
        >
          <a className="brand" href={'/' + locale + '/orgs'}>
            <span className="mark" aria-hidden="true">
              <i />
              <i />
              <i />
            </span>
            {site('brand')}
          </a>
          <div className="account-nav">
            <a
              href={'/' + locale + '/orgs'}
              aria-current={page === 'orgs' ? 'page' : undefined}
            >
              {t('orgs')}
            </a>
            <a
              href={'/' + locale + '/account'}
              aria-current={page === 'account' ? 'page' : undefined}
            >
              {t('account')}
            </a>
            <a href="/account/plan">{t('planLink')}</a>
          </div>
        </nav>
      </header>
      <main id="main" className="account-shell container-shell">
        {page === 'orgs' && activeSlug && (
          <a className="org-back text-action" href={'/' + locale + '/orgs'}>
            ← {t('allOrgs')}
          </a>
        )}
        <h1>{heading}</h1>
        {!account ? (
          error ? (
            <div role="alert">
              <p>{t('loadFailed')}</p>
              <button
                type="button"
                onClick={() => {
                  void load();
                }}
                className="action-secondary"
              >
                {site('retry')}
              </button>
            </div>
          ) : (
            <p role="status">{site('loading')}</p>
          )
        ) : page === 'account' ? (
          <div className="account-grid">
            <nav className="account-index" aria-label={t('sections')}>
              <a href="#manual">
                {locale === 'hi' ? 'दुकान गाइड' : 'Shop manual'}
              </a>
              <a href="#profile">{t('profile')}</a>
              <a href="#security">{t('security')}</a>
              <a href="#activity">{t('activity')}</a>
              <a href="#account-actions">{t('actions')}</a>
            </nav>
            <div className="account-settings">
              <ShopManual />
              <Profile account={account} onSave={setAccount} />
              <section
                className="setting-section"
                aria-labelledby="memberships"
              >
                <h2 id="memberships">{t('orgs')}</h2>
                {account.memberships.length ? (
                  <ul className="record-list">
                    {account.memberships.map((org) => (
                      <li key={org.slug}>
                        <a
                          className="text-action"
                          href={'/orgs/' + encodeURIComponent(org.slug)}
                        >
                          {org.name}
                        </a>
                        <span>
                          {t('role.' + org.role)} · {org.plan}
                        </span>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p>{t('noOrgs')}</p>
                )}
              </section>
              <Security account={account} onReload={load} />
            </div>
          </div>
        ) : activeSlug ? (
          <div className="org-overview">
            {activeOrg ? (
              <>
                {welcome && (
                  <div className="org-banner" role="status">
                    {t('orgCreatedBanner', { name: activeOrg.name })}
                  </div>
                )}
                <TraderWorkspace
                  selectedShopId={activeOrg.id}
                  selectedShopName={activeOrg.name}
                  refreshKey={account.memberships.length}
                />
                {activeOrg.id && (
                  <ShopTeam shop={activeOrg.id} role={activeOrg.role} />
                )}
                <ul className="org-list">
                  <li id={'org-' + activeOrg.slug}>
                    <div className="concept-icon">
                      <Icon name="organization" />
                    </div>
                    <div>
                      <h2>{activeOrg.name}</h2>
                      <p>
                        {t('role.' + activeOrg.role)} · {activeOrg.plan} ·{' '}
                        {activeOrg.slug}
                      </p>
                      {activeOrg.role === 'owner' && (
                        <details>
                          <summary>{t('transfer')}</summary>
                          <p>{t('transferHelp')}</p>
                        </details>
                      )}
                    </div>
                  </li>
                </ul>
              </>
            ) : (
              <section className="org-empty">
                <div className="concept-icon">
                  <Icon name="organization" />
                </div>
                <h2>{t('orgNotFound')}</h2>
                <p>{t('orgNotFoundDetail')}</p>
                <div className="org-actions">
                  <a href={'/' + locale + '/orgs'} className="action-primary">
                    {t('allOrgs')}
                  </a>
                </div>
              </section>
            )}
          </div>
        ) : (
          <div className="org-overview">
            <MyInvites onJoined={() => window.location.reload()} />
            {account.memberships.length === 0 ? (
              <>
                <StartShop onReady={() => window.location.reload()} />
                <p className="startShopAccount">
                  <a
                    href={'/' + locale + '/account'}
                    className="action-secondary"
                  >
                    {t('manageAccount')}
                  </a>
                </p>
              </>
            ) : (
              <>
                <TraderWorkspace refreshKey={account.memberships.length} />
              </>
            )}
          </div>
        )}
      </main>
    </>
  );
}
