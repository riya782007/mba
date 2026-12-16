'use client';

import {
  type AccountView,
  accountViewSchema,
  type OrganizationCreated,
} from '@mba/contracts';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useCallback, useEffect, useState } from 'react';

import { accountRequest } from './account/client';
import { CreateOrganization } from './account/create-organization';
import { Profile } from './account/profile';
import { Security } from './account/security';
import { Icon } from './icon';
import { TraderWorkspace } from './trader-workspace';

export function AccountPanel({
  page,
  activeSlug,
}: {
  page: 'account' | 'orgs';
  activeSlug?: string;
}) {
  const t = useTranslations('account');
  const site = useTranslations('site');
  const router = useRouter();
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

  function handleOrganizationCreated(created: OrganizationCreated) {
    setAccount(created.account);
    setWelcome(true);
    router.push(
      '/orgs/' + encodeURIComponent(created.organization.slug) + '?welcome=1',
    );
  }

  const activeOrg = activeSlug
    ? account?.memberships.find((org) => org.slug === activeSlug)
    : undefined;
  const heading =
    page === 'account' ? t('account') : activeOrg ? activeOrg.name : t('orgs');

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
          <a className="brand" href="/orgs">
            <span className="mark" aria-hidden="true">
              <i />
              <i />
              <i />
            </span>
            {site('brand')}
          </a>
          <div className="account-nav">
            <a href="/orgs" aria-current={page === 'orgs' ? 'page' : undefined}>
              {t('orgs')}
            </a>
            <a
              href="/account"
              aria-current={page === 'account' ? 'page' : undefined}
            >
              {t('account')}
            </a>
          </div>
        </nav>
      </header>
      <main id="main" className="account-shell container-shell">
        {page === 'orgs' && activeSlug && (
          <a className="org-back text-action" href="/orgs">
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
              <a href="#profile">{t('profile')}</a>
              <a href="#security">{t('security')}</a>
              <a href="#activity">{t('activity')}</a>
              <a href="#account-actions">{t('actions')}</a>
            </nav>
            <div className="account-settings">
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
                <div className="org-toolbar">
                  <CreateOrganization
                    defaultTimezone={account.timezone}
                    triggerClassName="action-secondary"
                    onCreated={handleOrganizationCreated}
                  />
                  <a className="action-secondary" href="/plans">
                    {t('shopPlans')}
                  </a>
                </div>
                <TraderWorkspace
                  selectedShopId={activeOrg.id}
                  selectedShopName={activeOrg.name}
                  refreshKey={account.memberships.length}
                />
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
                  <a href="/orgs" className="action-primary">
                    {t('allOrgs')}
                  </a>
                  <CreateOrganization
                    defaultTimezone={account.timezone}
                    triggerClassName="action-secondary"
                    onCreated={handleOrganizationCreated}
                  />
                </div>
              </section>
            )}
          </div>
        ) : (
          <div className="org-overview">
            {account.memberships.length > 0 && (
              <>
                <div className="org-toolbar">
                  <CreateOrganization
                    defaultTimezone={account.timezone}
                    triggerClassName="action-primary"
                    onCreated={handleOrganizationCreated}
                  />
                  <a className="action-secondary" href="/plans">
                    {t('shopPlans')}
                  </a>
                </div>
                <TraderWorkspace refreshKey={account.memberships.length} />
              </>
            )}
            {account.memberships.length === 0 ? (
              <section className="org-empty">
                <div className="concept-icon">
                  <Icon name="organization" />
                </div>
                <h2>{t('noOrgs')}</h2>
                <p>{t('noOrgsDetail')}</p>
                <div className="org-actions">
                  <CreateOrganization
                    defaultTimezone={account.timezone}
                    triggerClassName="action-primary"
                    onCreated={handleOrganizationCreated}
                  />
                  <a href="/account" className="action-secondary">
                    {t('manageAccount')}
                  </a>
                </div>
              </section>
            ) : (
              <ul className="org-list">
                {account.memberships.map((org) => (
                  <li id={'org-' + org.slug} key={org.slug}>
                    <div className="concept-icon">
                      <Icon name="organization" />
                    </div>
                    <div>
                      <h2>
                        <a href={'/orgs/' + encodeURIComponent(org.slug)}>
                          {org.name}
                        </a>
                      </h2>
                      <p>
                        {t('role.' + org.role)} · {org.plan}
                      </p>
                      {org.role === 'owner' && (
                        <details>
                          <summary>{t('transfer')}</summary>
                          <p>{t('transferHelp')}</p>
                        </details>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </main>
    </>
  );
}
