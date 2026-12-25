'use client';

import { useLocale } from 'next-intl';
import { type FormEvent, useCallback, useEffect, useState } from 'react';

import { accountRequest } from './account/client';
import { problemWords } from './erp-problems';

// Staff of a shop and invitations to join one. The owner or an admin invites
// a person by email; that person signs in with the same email and joins.

type Bi = (en: string, hi: string) => string;
const useBi = (): Bi => {
  const hi = useLocale() === 'hi';
  return (en, h) => (hi ? h : en);
};
const codeOf = (e: unknown, fallback: string) =>
  e && typeof e === 'object' && 'code' in e
    ? String((e as { code: unknown }).code)
    : fallback;

const ROLES = ['member', 'manager', 'accountant', 'viewer', 'admin'] as const;
function roleName(bi: Bi, role: string) {
  switch (role) {
    case 'owner':
      return bi('Owner', 'मालिक');
    case 'admin':
      return bi('Admin: everything but plans', 'एडमिन: प्लान छोड़कर सब');
    case 'manager':
      return bi(
        'Store manager: bills and runs the day',
        'स्टोर मैनेजर: बिल और दिन',
      );
    case 'member':
      return bi('Cashier: bills only', 'कैशियर: सिर्फ़ बिल');
    case 'accountant':
      return bi('Accountant: books and reports', 'अकाउंटेंट: खाते और रिपोर्ट');
    default:
      return bi('View only', 'सिर्फ़ देखना');
  }
}

/** Invitations waiting for the signed-in person, with a Join button. */
export function MyInvites({ onJoined }: { onJoined: () => void }) {
  const bi = useBi();
  const [list, setList] = useState<
    { id: string; shop: string; role: string }[]
  >([]);
  const [msg, say] = useState('');
  useEffect(() => {
    accountRequest('/api/me/invites', 'POST', { action: 'list' })
      .then((r) => {
        const x = r as {
          invites?: { id: string; shop: string; role: string }[];
        };
        setList(Array.isArray(x?.invites) ? x.invites : []);
      })
      .catch(() => setList([]));
  }, []);
  if (!list.length) return null;
  return (
    <section
      className="org-banner teamInvites"
      aria-label={bi('Invitations', 'निमंत्रण')}
    >
      {list.map((i) => (
        <p key={i.id}>
          {bi(
            `${i.shop} has invited you to join as`,
            `${i.shop} ने आपको जोड़ने का न्योता दिया है:`,
          )}{' '}
          <b>{roleName(bi, i.role)}</b>.{' '}
          <button
            type="button"
            className="action-primary"
            onClick={() => {
              say('');
              accountRequest('/api/me/invites', 'POST', {
                action: 'accept',
                id: i.id,
              })
                .then(onJoined)
                .catch((e) => say(problemWords(codeOf(e, 'SAVE_FAILED'), bi)));
            }}
          >
            {bi('Join', 'जुड़ें')} {i.shop}
          </button>
        </p>
      ))}
      {msg && <p role="alert">{msg}</p>}
    </section>
  );
}

type View = {
  members: { id: string; name: string | null; email: string; role: string }[];
  invites: { id: string; email: string; role: string; expires: string }[];
};

/** The shop's staff, for everyone to see and for the owner or admins to manage. */
export function ShopTeam({ shop, role }: { shop: string; role: string }) {
  const bi = useBi();
  const [v, setView] = useState<View>();
  const [msg, say] = useState('');
  const [busy, wait] = useState(false);
  const manages = role === 'owner' || role === 'admin';
  const url = '/api/me/team/' + encodeURIComponent(shop);
  const load = useCallback(async () => {
    try {
      setView((await accountRequest(url, 'POST', { action: 'view' })) as View);
    } catch (e) {
      say(problemWords(codeOf(e, 'LOAD_FAILED'), bi));
    }
  }, [url]);
  useEffect(() => {
    void load();
  }, [load]);
  const send = async (body: Record<string, unknown>, ok: string) => {
    wait(true);
    say('');
    try {
      await accountRequest(url, 'POST', body);
      say(ok);
      await load();
      return true;
    } catch (e) {
      say(problemWords(codeOf(e, 'SAVE_FAILED'), bi));
      return false;
    } finally {
      wait(false);
    }
  };
  const invite = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const el = e.currentTarget;
    const f = new FormData(el);
    const email = String(f.get('email') ?? '').trim();
    if (
      await send(
        { action: 'invite', email, role: String(f.get('role')) },
        bi(
          `Invitation saved. Ask ${email} to sign in with that email to join.`,
          `न्योता सहेजा गया। ${email} से उसी ईमेल से साइन इन करने को कहें।`,
        ),
      )
    )
      el.reset();
  };
  const assignable = ROLES.filter((r) => role === 'owner' || r !== 'admin');
  return (
    <section className="teamPanel" aria-label={bi('Staff', 'स्टाफ़')}>
      <h2>{bi('Staff', 'स्टाफ़')}</h2>
      <p>
        {bi(
          'Each person signs in with their own email. Give them a role here, then choose their stores in ERP → Store day → Who can bill where.',
          'हर व्यक्ति अपने ईमेल से साइन इन करता है। यहाँ भूमिका दें, फिर ERP → स्टोर का दिन → कौन कहाँ बिल कर सकता है में उनके स्टोर चुनें।',
        )}
      </p>
      <ul className="record-list">
        {v?.members.map((m) => (
          <li key={m.id}>
            <span>
              <b>{m.name || m.email}</b>
              {m.name ? ` · ${m.email}` : ''}
            </span>
            {manages &&
            m.role !== 'owner' &&
            (role === 'owner' || m.role !== 'admin') ? (
              <span className="teamActions">
                <select
                  aria-label={bi(`Role of ${m.email}`, `${m.email} की भूमिका`)}
                  value={m.role}
                  disabled={busy}
                  onChange={(e) =>
                    void send(
                      { action: 'role', user: m.id, role: e.target.value },
                      bi('Role changed', 'भूमिका बदली गई'),
                    )
                  }
                >
                  {assignable.map((r) => (
                    <option key={r} value={r}>
                      {roleName(bi, r)}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  className="action-secondary"
                  disabled={busy}
                  onClick={() => {
                    if (
                      window.confirm(
                        bi(
                          `Remove ${m.email} from this shop?`,
                          `${m.email} को इस दुकान से हटाएँ?`,
                        ),
                      )
                    )
                      void send(
                        { action: 'remove', user: m.id },
                        bi('Removed', 'हटाया गया'),
                      );
                  }}
                >
                  {bi('Remove', 'हटाएँ')}
                </button>
              </span>
            ) : (
              <span>{roleName(bi, m.role)}</span>
            )}
          </li>
        ))}
        {v?.invites.map((i) => (
          <li key={i.id}>
            <span>
              {i.email} · {bi('invited', 'न्योता भेजा')} · {roleName(bi, i.role)}
            </span>
            {manages && (
              <button
                type="button"
                className="action-secondary"
                disabled={busy}
                onClick={() =>
                  void send(
                    { action: 'revoke', id: i.id },
                    bi('Invitation cancelled', 'न्योता रद्द'),
                  )
                }
              >
                {bi('Cancel invitation', 'न्योता रद्द करें')}
              </button>
            )}
          </li>
        ))}
      </ul>
      {manages && (
        <form
          className="teamInvite"
          aria-label={bi('Invite staff', 'स्टाफ़ जोड़ें')}
          onSubmit={(e) => void invite(e)}
        >
          <label>
            <span>{bi('Their email', 'उनका ईमेल')}</span>
            <input name="email" type="email" required maxLength={254} />
          </label>
          <label>
            <span>{bi('Role', 'भूमिका')}</span>
            <select name="role" defaultValue="member">
              {assignable.map((r) => (
                <option key={r} value={r}>
                  {roleName(bi, r)}
                </option>
              ))}
            </select>
          </label>
          <button className="action-primary" disabled={busy}>
            {bi('Invite', 'न्योता भेजें')}
          </button>
        </form>
      )}
      <p role="status">{msg}</p>
    </section>
  );
}
