'use client';

import {
  accountPatchSchema,
  type AccountView,
  accountViewSchema,
} from '@mba/contracts';
import { useTranslations } from 'next-intl';
import { type FormEvent, useState } from 'react';

import { accountRequest } from './client';

export function Profile({
  account,
  onSave,
}: {
  account: AccountView;
  onSave: (profile: AccountView) => void;
}) {
  const t = useTranslations('account');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [failed, setFailed] = useState(false);
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setNotice('');
    const form = new FormData(event.currentTarget);
    const parsed = accountPatchSchema.safeParse({
      fullName: String(form.get('name') ?? '').trim() || null,
      locale: form.get('locale'),
      theme: form.get('theme'),
      timezone: form.get('timezone'),
    });
    if (!parsed.success) {
      setNotice(t('invalidProfile'));
      setFailed(true);
      return;
    }
    setBusy(true);
    try {
      const next = accountViewSchema.parse(
        await accountRequest('/api/me', 'PATCH', parsed.data),
      );
      document.documentElement.dataset.theme = next.theme;
      if (document.documentElement.lang !== next.locale) {
        window.location.assign('/account');
        return;
      }
      onSave(next);
      setNotice(t('saved'));
      setFailed(false);
    } catch {
      setNotice(t('saveFailed'));
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }
  const zones = new Set([
    account.timezone,
    'Asia/Kolkata',
    'UTC',
    ...Intl.supportedValuesOf('timeZone'),
  ]);
  return (
    <section
      className="setting-section"
      id="profile"
      aria-labelledby="profile-title"
    >
      <h2 id="profile-title">{t('profile')}</h2>
      <form
        className="profile-form"
        onSubmit={(event) => {
          void save(event);
        }}
      >
        <label>
          {t('name')}
          <input
            name="name"
            autoComplete="name"
            maxLength={128}
            defaultValue={account.fullName ?? ''}
          />
        </label>
        <label>
          {t('email')}
          <input
            type="email"
            readOnly
            value={account.email}
            className="read-only"
          />
        </label>
        <label>
          {t('language')}
          <select name="locale" defaultValue={account.locale}>
            <option value="en-IN">English</option>
            <option value="hi-IN" lang="hi">
              हिन्दी
            </option>
          </select>
        </label>
        <label>
          {t('timezone')}
          <input
            name="timezone"
            list="timezones"
            required
            defaultValue={account.timezone}
          />
          <datalist id="timezones">
            {Array.from(zones, (zone) => (
              <option key={zone} value={zone} />
            ))}
          </datalist>
        </label>
        <label>
          {t('theme')}
          <select name="theme" defaultValue={account.theme}>
            <option value="dark">{t('dark')}</option>
            <option value="light">{t('light')}</option>
          </select>
        </label>
        <div className="form-actions">
          <button className="action-primary" type="submit" disabled={busy}>
            {busy ? t('saving') : t('save')}
          </button>
          <span role={failed ? 'alert' : 'status'}>{notice}</span>
        </div>
      </form>
    </section>
  );
}
