'use client';

import {
  type OrganizationCreated,
  organizationCreatedSchema,
  organizationCreateSchema,
  organizationSlugSchema,
} from '@mba/contracts';
import { useTranslations } from 'next-intl';
import { type FormEvent, useRef, useState } from 'react';

import { accountRequest, AccountRequestError } from './client';

function suggestSlug(name: string): string {
  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32)
    .replace(/-+$/g, '');
  return slug.length >= 3 ? slug : '';
}

export function CreateOrganization({
  defaultTimezone,
  triggerClassName = 'action-primary',
  onCreated,
}: {
  defaultTimezone: string;
  triggerClassName?: string;
  onCreated: (created: OrganizationCreated) => void;
}) {
  const t = useTranslations('account');
  const dialog = useRef<HTMLDialogElement>(null);
  const nameInput = useRef<HTMLInputElement>(null);
  const [name, setName] = useState('');
  const [slug, setSlug] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  function open() {
    setError('');
    setName('');
    setSlug('');
    dialog.current?.showModal();
    nameInput.current?.focus();
  }

  function close() {
    if (busy) return;
    dialog.current?.close();
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setError('');

    const trimmedName = name.trim();
    if (!trimmedName || trimmedName.length > 80) {
      setError(t('orgInvalidName'));
      return;
    }

    const trimmedSlug = slug.trim().toLowerCase();
    if (trimmedSlug && !organizationSlugSchema.safeParse(trimmedSlug).success) {
      setError(t('orgInvalidSlug'));
      return;
    }

    const parsed = organizationCreateSchema.safeParse({
      name: trimmedName,
      ...(trimmedSlug ? { slug: trimmedSlug } : {}),
      timezone: defaultTimezone || 'Asia/Kolkata',
    });
    if (!parsed.success) {
      setError(t('orgInvalidName'));
      return;
    }

    setBusy(true);
    try {
      const created = organizationCreatedSchema.parse(
        await accountRequest('/api/me/organizations', 'POST', parsed.data),
      );
      dialog.current?.close();
      onCreated(created);
    } catch (err) {
      if (err instanceof AccountRequestError) {
        if (err.code === 'ORG_SLUG_CONFLICT') {
          setError(t('orgSlugTaken'));
        } else if (err.status === 400) {
          setError(t('orgInvalidName'));
        } else {
          setError(t('orgCreateFailed'));
        }
      } else {
        setError(t('orgCreateFailed'));
      }
    } finally {
      setBusy(false);
    }
  }

  const placeholderSlug = suggestSlug(name) || 'kesar-jewels';

  return (
    <>
      <button type="button" className={triggerClassName} onClick={open}>
        {t('createOrg')}
      </button>
      <dialog
        ref={dialog}
        className="account-dialog org-dialog"
        aria-labelledby="create-org-title"
        onCancel={(event) => {
          if (busy) event.preventDefault();
        }}
      >
        <h2 id="create-org-title">{t('createOrgTitle')}</h2>
        <p>{t('createOrgSubtitle')}</p>
        <form
          className="org-form"
          noValidate
          onSubmit={(event) => {
            void submit(event);
          }}
        >
          <label>
            {t('orgName')}
            <input
              ref={nameInput}
              name="name"
              required
              maxLength={80}
              autoComplete="organization"
              placeholder={t('orgNamePlaceholder')}
              value={name}
              onChange={(event) => {
                setName(event.target.value);
                if (error) setError('');
              }}
            />
          </label>
          <label>
            {t('orgSlug')}
            <input
              name="slug"
              maxLength={40}
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              placeholder={placeholderSlug}
              value={slug}
              onChange={(event) => {
                setSlug(event.target.value);
                if (error) setError('');
              }}
            />
            <span className="field-hint">{t('orgSlugHint')}</span>
          </label>
          {error && (
            <p className="field-error" role="alert">
              {error}
            </p>
          )}
          <div className="dialog-actions">
            <button
              type="button"
              className="action-secondary"
              disabled={busy}
              onClick={close}
            >
              {t('cancel')}
            </button>
            <button type="submit" className="action-primary" disabled={busy}>
              {busy ? t('creatingOrg') : t('createOrg')}
            </button>
          </div>
        </form>
      </dialog>
    </>
  );
}
