'use client';
import type { BillingView } from '@mba/billing';
import { useTranslations } from 'next-intl';
import { useCallback, useEffect, useState } from 'react';
import { z } from 'zod';

import { accountRequest, AccountRequestError } from '../account/client';
import { rupees } from './common';

// Kachha book for the "both" billing style (docs/plans/BILLING-STYLES.md).
// Estimates hide on this screen when someone presses Ctrl+Q or the lock,
// and by themselves after the owner's idle minutes. The owner's kachha code
// opens them again; the server checks the code and logs who opened them.
// Hiding changes only this screen: every estimate stays in the records.
const KEY = 'pos_kachha_hidden';

export function useKachha(view: BillingView | undefined, url: string) {
  const both = view?.config.style === 'both';
  const lock = view?.kachhaLock ?? null;
  const [hidden, setHidden] = useState(false);
  useEffect(() => {
    if (!both || !lock) return setHidden(false);
    try {
      setHidden(localStorage.getItem(KEY) !== '0');
    } catch {
      setHidden(true);
    }
  }, [both, lock]);
  const keep = (v: boolean) => {
    setHidden(v);
    try {
      localStorage.setItem(KEY, v ? '1' : '0');
    } catch {
      /* private mode */
    }
  };
  const hide = useCallback(() => keep(true), []);
  // Ctrl+Q hides at once; idle minutes hide by themselves.
  useEffect(() => {
    if (!both || !lock || hidden) return;
    let timer = setTimeout(hide, lock.minutes * 60_000);
    const poke = () => {
      clearTimeout(timer);
      timer = setTimeout(hide, lock.minutes * 60_000);
    };
    const key = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'q') {
        e.preventDefault();
        hide();
      } else poke();
    };
    window.addEventListener('keydown', key);
    window.addEventListener('pointerdown', poke);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('keydown', key);
      window.removeEventListener('pointerdown', poke);
    };
  }, [both, lock, hidden, hide]);
  const open = async (code: string) => {
    const r = z
      .object({ opened: z.boolean() })
      .parse(
        await accountRequest(
          url,
          'POST',
          { action: 'unlock', code },
          crypto.randomUUID(),
        ),
      );
    if (r.opened) keep(false);
    return r.opened;
  };
  // What this screen may show: no estimates for a pakka-only shop, and
  // none while the kachha book is hidden.
  const apply = (v: BillingView): BillingView => {
    const off = v.config.style === 'pakka' || (both && hidden);
    if (!off) return v;
    const kachha = new Set(
      v.documents.filter((d) => d.kind === 'estimate').map((d) => d.id),
    );
    return {
      ...v,
      actions: v.actions.filter((a) => a !== 'estimate'),
      documents: hidden
        ? v.documents.filter((d) => !kachha.has(d.id))
        : v.documents,
      entries: hidden
        ? v.entries.filter((e) => !e.bill || !kachha.has(e.bill))
        : v.entries,
      kachhaReport: hidden ? undefined : v.kachhaReport,
    };
  };
  return { both, lock, hidden, hide, open, apply };
}

export function KachhaButton({
  k,
  can,
}: {
  k: ReturnType<typeof useKachha>;
  can: boolean;
}) {
  const t = useTranslations('pos');
  const [asking, ask] = useState(false),
    [code, type] = useState(''),
    [problem, say] = useState('');
  if (!k.both || !k.lock || !can) return null;
  if (!k.hidden)
    return (
      <button
        type="button"
        onClick={k.hide}
        title={t('kachhaHideHint')}
        aria-label={t('kachhaHide')}
      >
        {t('kachhaHide')}
      </button>
    );
  if (!asking)
    return (
      <button type="button" onClick={() => ask(true)}>
        {t('kachhaOpen')}
      </button>
    );
  return (
    <form
      className="kachha-open"
      onSubmit={(e) => {
        e.preventDefault();
        say('');
        void k
          .open(code)
          .then((ok) => {
            type('');
            if (ok) ask(false);
            else say(t('kachhaWrong'));
          })
          .catch((err) =>
            say(
              t(
                err instanceof AccountRequestError &&
                  err.code === 'TOO_MANY_TRIES'
                  ? 'kachhaTooMany'
                  : 'attention',
              ),
            ),
          );
      }}
    >
      <input
        aria-label={t('kachhaCode')}
        placeholder={t('kachhaCode')}
        type="password"
        inputMode="numeric"
        autoComplete="off"
        pattern="[0-9]{4,8}"
        value={code}
        onChange={(e) => type(e.target.value.replace(/\D/g, '').slice(0, 8))}
        autoFocus
      />
      <button type="submit" disabled={code.length < 4}>
        {t('kachhaOpen')}
      </button>
      <button type="button" onClick={() => ask(false)}>
        {t('cancel')}
      </button>
      {problem && <small role="alert">{problem}</small>}
    </form>
  );
}

// Owner only: today's kachha and pakka sales apart, and who opened,
// changed or voided kachha bills.
export function KachhaSummary({ v }: { v: BillingView }) {
  const t = useTranslations('pos');
  const r = v.kachhaReport;
  if (!r) return null;
  return (
    <section className="box kachha-summary" aria-label={t('kachhaToday')}>
      <h2>{t('kachhaToday')}</h2>
      <p>
        <b>{t('kachha')}</b> {rupees(r.today.kachha)} · {r.today.kachhaCount}{' '}
        {t('bills')}
        <br />
        <b>{t('pakka')}</b> {rupees(r.today.pakka)} · {r.today.pakkaCount}{' '}
        {t('bills')}
      </p>
      <details>
        <summary>{t('kachhaLog')}</summary>
        {r.log.length ? (
          <ul>
            {r.log.map((l, i) => (
              <li key={i}>
                {new Date(l.date).toLocaleString()} · {l.name || '—'} ·{' '}
                {t.has('log_' + l.action.replace('billing.', ''))
                  ? t('log_' + l.action.replace('billing.', ''))
                  : l.action.replace('billing.', '')}
                {l.number ? ' · ' + l.number : ''}
              </li>
            ))}
          </ul>
        ) : (
          <p>{t('noDocs')}</p>
        )}
      </details>
    </section>
  );
}
