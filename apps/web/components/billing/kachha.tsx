'use client';
import type { BillingView } from '@mba/billing';
import { useTranslations } from 'next-intl';
import { useCallback, useEffect, useState } from 'react';
import { z } from 'zod';

import { accountRequest, AccountRequestError } from '../account/client';
import { type Run, rupees } from './common';

// Kachha book for the "both" billing style (docs/plans/BILLING-STYLES.md).
// Estimates hide on this screen when someone presses Ctrl+Q or the lock,
// and by themselves after the owner's idle minutes. The owner's kachha code
// opens them again; the server checks the code and logs who opened them.
// Hiding changes only this screen: every estimate stays in the records.
export function useKachha(view: BillingView | undefined, url: string) {
  const both = view?.config.style === 'both';
  const lock = view?.kachhaLock ?? null;
  // Screen privacy is scoped to this mounted shop and user. A reload or a new
  // counter starts closed, even if another tab on this device was opened.
  const scope =
    lock && both
      ? [url, view?.user, view?.version, lock.minutes].join('/')
      : '';
  const [opened, setOpened] = useState('');
  const hidden = !!scope && scope !== opened;
  const idleMinutes = lock?.minutes;
  const hide = useCallback(() => setOpened(''), []);
  // Ctrl+Q hides at once; idle minutes hide by themselves.
  useEffect(() => {
    if (!both || !idleMinutes || hidden) return;
    let timer = setTimeout(hide, idleMinutes * 60_000);
    const poke = () => {
      clearTimeout(timer);
      timer = setTimeout(hide, idleMinutes * 60_000);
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
  }, [both, idleMinutes, hidden, hide]);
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
    if (r.opened) setOpened(scope);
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
  const [waiting, wait] = useState(false),
    [asking, ask] = useState(false),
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
        if (waiting) return;
        wait(true);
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
          )
          .finally(() => {
            wait(false);
            type('');
          });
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
      <button type="submit" disabled={waiting || code.length < 4}>
        {t('kachhaOpen')}
      </button>
      <button
        type="button"
        disabled={waiting}
        onClick={() => {
          type('');
          say('');
          ask(false);
        }}
      >
        {t('cancel')}
      </button>
      {problem && <small role="alert">{problem}</small>}
    </form>
  );
}

// Owner only: today's kachha and pakka sales apart, and who opened,
// changed or voided kachha bills.
// Old open estimates the owner can void in one go. Voiding keeps every
// record: the estimate leaves lists and totals and stays in the kachha log.
export function oldEstimates(v: BillingView, days: number, now = Date.now()) {
  const cut = now - days * 86400000;
  return v.documents.filter(
    (d) =>
      d.kind === 'estimate' &&
      ['draft', 'held'].includes(d.state) &&
      new Date(d.date).getTime() < cut,
  );
}

function Archive({ v, run }: { v: BillingView; run: Run }) {
  const t = useTranslations('pos');
  const [days, setDays] = useState('30'),
    [review, confirm] = useState(false),
    [picked, pick] = useState<string[]>([]),
    [reason, setReason] = useState('');
  const list = /^\d{1,5}$/.test(days)
    ? oldEstimates(v, Number(days)).sort(
        (a, b) => Date.parse(a.date) - Date.parse(b.date),
      )
    : [];
  const chosen = list.filter((d) => picked.includes(d.id));
  return (
    <details className="kachha-archive">
      <summary>{t('archiveOld')}</summary>
      <p>{t('archiveHint')}</p>
      <label>
        {t('archiveDays')}
        <input
          type="number"
          min={0}
          value={days}
          disabled={review}
          onChange={(e) => {
            setDays(e.target.value);
            pick([]);
          }}
        />
      </label>
      {list.length ? (
        <ul>
          {(review ? chosen : list).map((d) => (
            <li key={d.id}>
              <label>
                <input
                  type="checkbox"
                  checked={picked.includes(d.id)}
                  disabled={
                    review || (!picked.includes(d.id) && picked.length >= 25)
                  }
                  onChange={(e) =>
                    pick((p) =>
                      e.target.checked
                        ? [...p, d.id]
                        : p.filter((x) => x !== d.id),
                    )
                  }
                />
                <span>
                  <b>{d.number}</b> ·{' '}
                  {d.snapshot.buyer?.code ||
                    d.snapshot.buyer?.name ||
                    t('walk')}
                  <small>
                    {new Date(d.date).toLocaleDateString('en-IN', {
                      timeZone: 'Asia/Kolkata',
                    })}{' '}
                    · {t(d.state)}
                  </small>
                </span>{' '}
                <b>{rupees(d.total)}</b>
              </label>
            </li>
          ))}
        </ul>
      ) : (
        <p>{t('noDocs')}</p>
      )}
      {chosen.length > 0 && (
        <>
          <div className="archive-total">
            {t('pickedQuotes', { count: chosen.length })} ·{' '}
            {rupees(chosen.reduce((n, d) => n + d.total, 0))} ·{' '}
            {t('heldQuotes', {
              count: chosen.filter((d) => d.state === 'held').length,
            })}
          </div>
          <label>
            {t('reason')}
            <input
              maxLength={100}
              readOnly={review}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
          </label>
          <button
            type="button"
            disabled={!reason.trim()}
            onClick={() => confirm(!review)}
          >
            {t(review ? 'cancel' : 'reviewQuotes')}
          </button>
          {review && (
            <button
              className="void-confirm"
              type="button"
              disabled={!chosen.length || !reason.trim()}
              onClick={() =>
                void run(
                  {
                    action: 'archive',
                    estimates: chosen.map((d) => ({
                      id: d.id,
                      version: d.version,
                    })),
                    reason: reason.trim(),
                  },
                  () => {
                    confirm(false);
                    pick([]);
                    setReason('');
                  },
                )
              }
            >
              {t('archiveRun', { count: chosen.length })}
            </button>
          )}
        </>
      )}
    </details>
  );
}

export function KachhaSummary({ v, run }: { v: BillingView; run: Run }) {
  const t = useTranslations('pos');
  const r = v.kachhaReport;
  if (!r) return null;
  return (
    <section className="box kachha-summary" aria-label={t('kachhaToday')}>
      <div className="book-totals">
        <h2>{t('kachhaToday')}</h2>
        <div>
          <span>
            {t('openQuotes')} · {r.today.kachhaCount}
          </span>
          <strong>{rupees(r.today.kachha)}</strong>
        </div>
        <div>
          <span>
            {t('issuedSales')} · {r.today.pakkaCount}
          </span>
          <strong>{rupees(r.today.pakka)}</strong>
        </div>
      </div>
      <div className="book-actions">
        <details>
          <summary>{t('kachhaLog')}</summary>
          {r.log.length ? (
            <ul>
              {r.log.map((l, i) => (
                <li key={i}>
                  {new Date(l.date).toLocaleString('en-IN', {
                    timeZone: 'Asia/Kolkata',
                  })}{' '}
                  · {l.name || '—'} ·{' '}
                  {t.has('log_' + l.action.replace('billing.', ''))
                    ? t('log_' + l.action.replace('billing.', ''))
                    : l.action.replace('billing.', '')}
                  {l.number ? ' · ' + l.number : ''}
                  {l.reason ? ' · ' + l.reason : ''}
                </li>
              ))}
            </ul>
          ) : (
            <p>{t('noDocs')}</p>
          )}
        </details>
        <Archive
          key={v.documents.map((d) => d.id + d.version).join()}
          v={v}
          run={run}
        />
      </div>
    </section>
  );
}
