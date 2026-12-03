'use client';

import {
  type AccountView,
  type PasskeyList,
  passkeyListSchema,
} from '@mba/contracts';
import { useTranslations } from 'next-intl';
import { useCallback, useEffect, useRef, useState } from 'react';
import { z } from 'zod';

import {
  accountRequest,
  AccountRequestError,
  accountResponse,
  loginUrl,
} from './client';

type Confirmation =
  | { action: 'delete' | 'everywhere' }
  | { action: 'remove'; credentialId: string; label: string };
type Notice =
  | { kind: 'message'; text: string }
  | { kind: 'stepUp' }
  | { kind: 'hostedPasskey' }
  | { kind: 'owner'; organizations: { slug: string; name: string }[] };

export function Security({
  account,
  onReload,
}: {
  account: AccountView;
  onReload: () => Promise<void>;
}) {
  const t = useTranslations('account');
  const dialog = useRef<HTMLDialogElement>(null);
  const [confirmation, setConfirmation] = useState<Confirmation>();
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice>();
  const [passkeys, setPasskeys] = useState<PasskeyList['passkeys']>();
  const [passkeyError, setPasskeyError] = useState(false);
  const [canRegister, setCanRegister] = useState(false);
  const loadPasskeys = useCallback(async () => {
    setPasskeyError(false);
    try {
      setPasskeys(
        passkeyListSchema.parse(await accountRequest('/api/me/passkeys'))
          .passkeys,
      );
    } catch {
      setPasskeyError(true);
    }
  }, []);
  useEffect(() => {
    void loadPasskeys();
    setCanRegister(
      window.isSecureContext &&
        typeof PublicKeyCredential !== 'undefined' &&
        typeof PublicKeyCredential.parseCreationOptionsFromJSON ===
          'function' &&
        typeof PublicKeyCredential.prototype.toJSON === 'function',
    );
  }, [loadPasskeys]);
  useEffect(() => {
    if (confirmation && !dialog.current?.open) dialog.current?.showModal();
  }, [confirmation]);

  function handleError(error: unknown) {
    if (
      error instanceof AccountRequestError &&
      error.code === 'STEP_UP_REQUIRED'
    )
      setNotice({ kind: 'stepUp' });
    else if (
      error instanceof AccountRequestError &&
      error.code === 'ACCOUNT_SOLE_OWNER'
    )
      setNotice({ kind: 'owner', organizations: error.organizations });
    else if (error instanceof DOMException && error.name === 'NotAllowedError')
      setNotice({ kind: 'message', text: t('passkeyDeclined') });
    else setNotice({ kind: 'message', text: t('actionFailed') });
  }

  async function run(operation: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setNotice(undefined);
    try {
      await operation();
    } catch (error) {
      handleError(error);
    } finally {
      setBusy(false);
    }
  }
  async function register() {
    const options = await accountRequest('/api/me/passkeys/start', 'POST', {});
    // The browser validates and decodes the WebAuthn creation options and serializes
    // the resulting binary response for Cognito. https://www.w3.org/TR/webauthn-3/#sctn-parseCreationOptionsFromJSON
    const publicKey = PublicKeyCredential.parseCreationOptionsFromJSON(
      options as PublicKeyCredentialCreationOptionsJSON,
    );
    const rpId = publicKey.rp.id;
    const host = window.location.hostname;
    if (rpId && host !== rpId && !host.endsWith('.' + rpId)) {
      // A Cognito prefix domain and a Vercel branch alias are separate WebAuthn sites.
      setNotice({ kind: 'hostedPasskey' });
      return;
    }
    const credential = await navigator.credentials.create({ publicKey });
    if (!(credential instanceof PublicKeyCredential))
      throw new Error('Registration unavailable');
    await accountRequest('/api/me/passkeys/complete', 'POST', {
      credential: credential.toJSON(),
    });
    await Promise.all([loadPasskeys(), onReload()]);
    setNotice({ kind: 'message', text: t('keyAdded') });
  }
  async function confirm(action: Confirmation) {
    dialog.current?.close();
    if (action.action === 'remove') {
      await accountRequest(
        '/api/me/passkeys/' + encodeURIComponent(action.credentialId),
        'DELETE',
      );
      await Promise.all([loadPasskeys(), onReload()]);
      setNotice({ kind: 'message', text: t('keyRemoved') });
    } else {
      const response =
        action.action === 'delete'
          ? await accountResponse('/api/me', 'DELETE')
          : await accountResponse('/api/me/global-sign-out', 'POST', {});
      window.location.assign(response.headers.get('x-mba-logout-url') ?? '/');
    }
  }
  async function signOut() {
    const { logoutUrl } = z
      .object({ logoutUrl: z.url() })
      .parse(await accountRequest('/auth/logout', 'POST'));
    window.location.assign(logoutUrl);
  }
  const formatDate = (value: string) =>
    new Intl.DateTimeFormat(account.locale, {
      dateStyle: 'medium',
      timeStyle: 'short',
      timeZone: account.timezone,
    }).format(new Date(value));
  return (
    <>
      <section
        className="setting-section"
        aria-labelledby="security"
        id="security-section"
      >
        <h2 id="security">{t('security')}</h2>
        <div className="setting-row">
          <div>
            <h3>{t('passkeys')}</h3>
            <p>{t('passkeysHelp')}</p>
          </div>
          <button
            className="action-secondary"
            type="button"
            disabled={busy || !canRegister}
            onClick={() => {
              void run(register);
            }}
          >
            {t('addKey')}
          </button>
        </div>
        {!canRegister && <p className="setting-note">{t('browserRequired')}</p>}
        {passkeyError ? (
          <div role="alert">
            {t('keysFailed')}{' '}
            <button
              className="text-action"
              onClick={() => {
                void loadPasskeys();
              }}
            >
              {t('retry')}
            </button>
          </div>
        ) : !passkeys ? (
          <p role="status">{t('keysLoading')}</p>
        ) : passkeys.length === 0 ? (
          <p className="setting-note">{t('noKeys')}</p>
        ) : (
          <ul className="record-list">
            {passkeys.map((key) => (
              <li key={key.credentialId}>
                <div>
                  <strong>{key.friendlyName || t('passkey')}</strong>
                  <p>{t('addedOn', { when: formatDate(key.createdAt) })}</p>
                </div>
                <button
                  type="button"
                  className="text-action"
                  disabled={busy}
                  onClick={() =>
                    setConfirmation({
                      action: 'remove',
                      credentialId: key.credentialId,
                      label: key.friendlyName || t('passkey'),
                    })
                  }
                >
                  {t('remove')}
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>
      <section
        className="setting-section"
        id="activity"
        aria-labelledby="activity-heading"
      >
        <h2 id="activity-heading">{t('activity')}</h2>
        {!account.securityEvents.length ? (
          <p className="setting-note">{t('noEvents')}</p>
        ) : (
          <ol className="record-list">
            {account.securityEvents.map((event) => (
              <li key={event.id}>
                <div>
                  <strong>{t('events.' + event.type)}</strong>
                  <p>
                    <time dateTime={event.createdAt}>
                      {formatDate(event.createdAt)}
                    </time>
                  </p>
                  {(event.ip || event.userAgent) && (
                    <details>
                      <summary>{t('details')}</summary>
                      {event.ip && <p>{t('ip', { ip: event.ip })}</p>}
                      {event.userAgent && <p>{event.userAgent}</p>}
                    </details>
                  )}
                </div>
              </li>
            ))}
          </ol>
        )}
      </section>
      <section
        className="setting-section"
        id="account-actions"
        aria-labelledby="actions-title"
      >
        <h2 id="actions-title">{t('actions')}</h2>
        <div className="setting-row">
          <div>
            <h3>{t('sessions')}</h3>
            <p>{t('sessionsHelp')}</p>
          </div>
          <div className="stack-actions">
            <button
              className="action-secondary"
              disabled={busy}
              onClick={() => {
                void run(signOut);
              }}
            >
              {t('signOut')}
            </button>
            <button
              className="text-action"
              disabled={busy}
              onClick={() => setConfirmation({ action: 'everywhere' })}
            >
              {t('everywhere')}
            </button>
          </div>
        </div>
        <div className="setting-row danger-row">
          <div>
            <h3>{t('delete')}</h3>
            <p>{t('deleteDetail')}</p>
          </div>
          <button
            className="action-danger"
            disabled={busy}
            onClick={() => setConfirmation({ action: 'delete' })}
          >
            {t('delete')}
          </button>
        </div>
      </section>
      {notice && (
        <div
          className="account-notice"
          role={notice.kind === 'message' ? 'status' : 'alert'}
        >
          {notice.kind === 'message' ? (
            notice.text
          ) : notice.kind === 'hostedPasskey' ? (
            <>
              <p>{t('hostedPasskey')}</p>
              <a className="text-action" href={loginUrl(true)}>
                {t('managedSignIn')}
              </a>
            </>
          ) : notice.kind === 'stepUp' ? (
            <>
              <p>{t('stepUpDetail')}</p>
              <a className="text-action" href={loginUrl(true)}>
                {t('verify')}
              </a>
            </>
          ) : (
            <>
              <p>{t('soleOwner')}</p>
              <ul>
                {notice.organizations.map((org) => (
                  <li key={org.slug}>
                    <a
                      className="text-action"
                      href={'/orgs#org-' + encodeURIComponent(org.slug)}
                    >
                      {t('ownershipFor', { name: org.name })}
                    </a>
                  </li>
                ))}
              </ul>
            </>
          )}
        </div>
      )}
      <dialog
        className="account-dialog"
        ref={dialog}
        onClose={() => setConfirmation(undefined)}
        aria-labelledby="confirm-title"
        aria-describedby="confirm-detail"
      >
        {confirmation && (
          <>
            <h2 id="confirm-title">{t(confirmation.action + 'Title')}</h2>
            <p id="confirm-detail">
              {confirmation.action === 'remove'
                ? t('removeDetail', { name: confirmation.label })
                : t(confirmation.action + 'Confirm')}
            </p>
            <div className="dialog-actions">
              <button
                className="action-secondary"
                autoFocus
                onClick={() => dialog.current?.close()}
              >
                {t('cancel')}
              </button>
              <button
                className="action-danger"
                onClick={() => {
                  void run(() => confirm(confirmation));
                }}
                disabled={busy}
              >
                {t(confirmation.action)}
              </button>
            </div>
          </>
        )}
      </dialog>
    </>
  );
}
