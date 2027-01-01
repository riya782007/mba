'use client';
import '../billing/pos.css';
import './catalogue.css';

import { formatPaise as money } from '@mba/pricing';
import { useLocale, useTranslations } from 'next-intl';
import { useCallback, useEffect, useRef, useState } from 'react';

import { accountRequest, AccountRequestError } from '../account/client';
import { SymbolIcon } from '../billing/symbol';
import { labelHref } from '../labels/destination';
import { ManualLink } from '../manual-link';
import { ThemeToggle } from '../theme-toggle';
import {
  Field,
  field,
  rackLabel,
  type Result,
  type Run,
  type View,
} from './common';
import { Create, Detail, Edit, type ProductDraft, type Write } from './Editor';
import { PriceSettings } from './PriceSettings';
import { Purchases } from './Purchase';
import { Import, Ledger } from './Stock';

export function Catalogue({ org }: { org: string }) {
  const t = useTranslations('catalogue'),
    locale = useLocale();
  const [v, load] = useState<View>(),
    [tab, go] = useState('catalogue'),
    [selected, select] = useState<string[]>([]),
    [id, open] = useState(''),
    [large, scale] = useState(false);
  const [queueHref, openQueue] = useState('');
  const [notice, say] = useState(''),
    [error, warn] = useState(''),
    [busy, wait] = useState(false),
    [filters, set] = useState<{
      query?: string;
      status?: string;
      after?: string;
    }>({}),
    [creating, create] = useState(false);
  const url = '/api/me/catalogue/' + org;
  // AI product page: a draft only; the trader saves it with Edit.
  const write: Write = async (variant) => {
    const hi = locale === 'hi';
    try {
      const r = (await accountRequest('/api/me/labels/' + org, 'POST', {
        action: 'write',
        variant,
        lang: hi ? 'hi' : 'en',
      })) as { copy: ProductDraft };
      return r.copy;
    } catch (e) {
      const code = e instanceof AccountRequestError ? e.code : '';
      if (code === 'AI_CONSENT_REQUIRED')
        return hi
          ? 'AI लेखन के लिए लेबल → सेटिंग में फ़ोटो पढ़ना चालू करें।'
          : 'To use AI writing, turn on photo reading in Labels → Settings.';
      if (code === 'PHOTO_REQUIRED')
        return hi ? 'पहले फ़ोटो जोड़ें।' : 'Add a photo first.';
      if (code === 'AI_ALLOWANCE_EXHAUSTED' || code === 'AI_DAILY_LIMIT')
        return hi
          ? 'आज या इस महीने की AI सीमा पूरी हो गई।'
          : 'The AI allowance for today or this month is used up.';
      return hi
        ? 'इस बार AI नहीं लिख पाया। फिर कोशिश करें या खुद लिखें।'
        : 'AI could not write this time. Try again, or write it yourself.';
    }
  };
  const lock = useRef(false),
    pending = useRef<{ hash: string; key: string } | null>(null),
    generation = useRef(0);
  const message = (e: unknown) =>
    e instanceof AccountRequestError
      ? ((
          {
            FORBIDDEN: 'denied',
            feature_locked: 'locked',
            VERSION_CONFLICT: 'stale',
            DUPLICATE: 'duplicate',
            UNKNOWN_CODE: 'unknown',
            STOCK_SHORT: 'short',
            OWNER_SETTLES: 'ownerSettles',
            INVALID_FILE: 'badFile',
            INVALID_PRICE: 'invalidPrice',
            UNTRACEABLE: 'trace',
            INVALID_CREDIT: 'invalidCredit',
            INVALID_TOTAL: 'invalidTotal',
            INVALID_IMAGE: 'invalidImage',
          } as Record<string, string>
        )[e.code] ?? 'error')
      : 'error';
  const refresh = useCallback(async () => {
    const ticket = ++generation.current;
    try {
      const data = await accountRequest(url, 'POST', {
        action: 'view',
        ...filters,
      });
      if (ticket === generation.current) {
        load(data as View);
        warn('');
      }
    } catch (e) {
      if (ticket === generation.current) {
        warn(message(e));
        load(undefined);
      }
    }
  }, [url, filters]);
  useEffect(() => {
    void refresh();
  }, [refresh]);
  const run: Run = async (cmd, done) => {
    if (lock.current) return;
    lock.current = true;
    wait(true);
    say('');
    warn('');
    const hash = JSON.stringify(cmd);
    if (pending.current?.hash !== hash)
      pending.current = { hash, key: crypto.randomUUID() };
    try {
      const result = (await accountRequest(
        url,
        'POST',
        cmd,
        pending.current.key,
      )) as Result;
      pending.current = null;
      if (
        !['preview', 'image'].includes(String(cmd.action)) &&
        !(cmd.action === 'import' && !cmd.token)
      ) {
        if (result.queued)
          openQueue(
            labelHref(locale, org, {
              tab: 'queue',
              counter: String(cmd.counter ?? 'Main'),
              job: result.id,
            }),
          );
        say(result.queued ? 'queued' : 'saved');
        await refresh();
      }
      done?.(result);
    } catch (e) {
      warn(message(e));
    } finally {
      lock.current = false;
      wait(false);
    }
  };
  function change(k: string) {
    go(k);
    open('');
    select([]);
    create(false);
    say('');
    warn('');
  }
  if (!v)
    return (
      <main className="pos">
        <h1>Newvora</h1>
        <p role="status">{t(error || 'loading')}</p>
        {error && <button onClick={() => refresh()}>{t('retry')}</button>}
      </main>
    );
  const can = (k: string) => v.actions.includes(k);
  const tabs = [
    'catalogue',
    'inventory',
    'movements',
    ...(can('cost') && (can('purchase') || can('supplierReturn'))
      ? ['purchases']
      : []),
    ...(can('import') && can('count') ? ['import'] : []),
    ...(can('settings') ? ['prices'] : []),
  ];
  const item = v.items.find((i) => i.id === id),
    multi = v.items.filter((i) => selected.includes(i.id));
  return (
    <main
      className={'pos cat' + (large ? ' big' : '')}
      aria-busy={busy}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          open('');
          create(false);
        }
        if (
          e.key === '/' &&
          e.target instanceof HTMLElement &&
          !e.target.matches('input,textarea,select')
        ) {
          e.preventDefault();
          document.getElementById('lookup')?.focus();
        }
      }}
    >
      <header>
        <a href="/plans" className="wordmark">
          <svg width="28" height="28" viewBox="0 0 28 28" aria-hidden="true">
            <path fill="currentColor" d="M7 3h14l7 9-14 14L0 12z" />
            <path
              stroke="var(--background)"
              fill="none"
              d="M0 12h28M7 3l7 22 7-22M7 12l7-9 7 9"
            />
          </svg>
          Newvora
        </a>
        <div className="tools">
          <span>{v.shop}</span>
          <button
            aria-pressed={large}
            onClick={() => scale(!large)}
            aria-label={'A+ ' + t('large')}
          >
            A+
          </button>
          <a
            href={
              '/' +
              (locale === 'hi' ? 'en' : 'hi') +
              '/catalogue?shop=' +
              encodeURIComponent(org)
            }
          >
            {locale === 'hi' ? 'EN' : 'हिंदी'}
          </a>
          <ThemeToggle initialTheme="light" />
        </div>
      </header>
      <nav>
        {tabs.map((k) => (
          <button key={k} onClick={() => change(k)} aria-pressed={k === tab}>
            <SymbolIcon
              name={
                k === 'catalogue'
                  ? 'seller'
                  : k === 'inventory'
                    ? 'orders'
                    : k === 'movements'
                      ? 'history'
                      : k === 'purchases'
                        ? 'cart'
                        : k === 'import'
                          ? 'scanner'
                          : 'pricing'
              }
              size={17}
            />
            {t(k)}
          </button>
        ))}
      </nav>
      <div className="bar">
        <h1>{t(tab)}</h1>
        {tab === 'prices' && <ManualLink shop={org} topic="catalogue_stock" />}
        {(tab === 'inventory' || tab === 'catalogue') && can('settings') && (
          <a
            className="setup-printer"
            href={labelHref(locale, org, { tab: 'settings' })}
          >
            <SymbolIcon name="printer" size={17} />
            {locale === 'hi' ? 'प्रिंटर सेट करें' : 'Printer setup'}
          </a>
        )}
        {tab === 'catalogue' && can('edit') && can('price') && (
          <button
            className="accentButton"
            onClick={() => create(!creating)}
            aria-pressed={creating}
          >
            ＋ {t('newDesign')}
          </button>
        )}
      </div>
      {(error || notice || busy) && (
        <div className="notice pair" role="status">
          <span>{t(error || (busy ? 'loading' : notice))}</span>
          {error && <button onClick={() => refresh()}>{t('retry')}</button>}
          {notice === 'queued' && <a href={queueHref}>{t('queue')}</a>}
        </div>
      )}
      {tab === 'prices' ? (
        <PriceSettings key={v.version} v={v} run={run} />
      ) : tab === 'movements' ? (
        <Ledger v={v} url={url} />
      ) : tab === 'purchases' ? (
        <Purchases url={url} v={v} run={run} />
      ) : tab === 'import' ? (
        <Import v={v} run={run} />
      ) : (
        <>
          {creating && (
            <Create
              run={run}
              done={() => {
                create(false);
                set({});
              }}
            />
          )}
          {tab === 'inventory' && can('edit') && (
            <details className="box rack-tools">
              <summary>
                {t('newRack')}{' '}
                <span>
                  {v.racks.length} {locale === 'hi' ? 'सहेजे गए' : 'saved'}
                </span>
              </summary>
              <form
                className="fields"
                onSubmit={(e) => {
                  e.preventDefault();
                  const form = e.currentTarget;
                  void run(
                    { action: 'rack', code: field(new FormData(form), 'code') },
                    () => form.reset(),
                  );
                }}
              >
                <Field name="code" />
                <button className="primary">{t('save')}</button>
              </form>
              {v.racks.length > 0 && (
                <div className="rack-chips">
                  {v.racks.slice(0, 12).map((r) => (
                    <span key={r.id}>{rackLabel(r.code, locale === 'hi')}</span>
                  ))}
                </div>
              )}
            </details>
          )}
          <form
            className="fields lookup"
            onSubmit={(e) => {
              e.preventDefault();
              const f = new FormData(e.currentTarget);
              select([]);
              open('');
              set({
                query: field(f, 'query'),
                status: field(f, 'status') || undefined,
              });
            }}
          >
            <label>
              {t('search')}
              <input
                id="lookup"
                name="query"
                type="search"
                placeholder={t('placeholder')}
              />
            </label>
            <label>
              {t('status')}
              <select name="status">
                <option value="">{t('all')}</option>
                {[
                  'healthy',
                  'low',
                  'dead',
                  'inactive',
                  'visible',
                  'hidden',
                ].map((k) => (
                  <option key={k} value={k}>
                    {t(k)}
                  </option>
                ))}
              </select>
            </label>
            <button>{t('find')}</button>
          </form>
          {multi.length > 0 && (
            <Edit v={v} run={run} items={multi} done={() => select([])} />
          )}
          <div className={item ? 'split' : ''}>
            <section className={tab === 'catalogue' ? 'cards' : 'list'}>
              {!v.items.length && <p className="empty">{t('empty')}</p>}
              {v.items.map((i) => (
                <article
                  key={i.id}
                  className={'design' + (i.id === id ? ' active' : '')}
                >
                  {(can('edit') || can('visibility')) && (
                    <label className="check">
                      <input
                        type="checkbox"
                        aria-label={t('select') + ' ' + i.sku}
                        checked={selected.includes(i.id)}
                        onChange={() =>
                          select(
                            selected.includes(i.id)
                              ? selected.filter((k) => k !== i.id)
                              : [...selected, i.id],
                          )
                        }
                      />
                    </label>
                  )}
                  <button
                    className="tile"
                    onClick={() => {
                      open(i.id);
                      requestAnimationFrame(() =>
                        document.getElementById('detail')?.focus(),
                      );
                    }}
                  >
                    {tab === 'catalogue' && (
                      <span className="photo">
                        {i.photo ? (
                          <img src={i.photo} alt="" />
                        ) : (
                          <svg
                            aria-hidden="true"
                            width="60"
                            height="60"
                            viewBox="0 0 64 64"
                            stroke="currentColor"
                            strokeWidth="1.6"
                            fill="none"
                          >
                            <circle cx="32" cy="37" r="18" />
                            <circle cx="32" cy="37" r="14" />
                            <path d="M20 14l6-7h12l6 7-12 14zM20 14h24m-18-7 6 21 6-21" />
                          </svg>
                        )}
                      </span>
                    )}
                    <span className="caption">
                      <strong>{i.name}</strong>
                      <small>
                        {[i.article, i.colour, i.details.category]
                          .filter(Boolean)
                          .join(' · ')}
                      </small>
                      <small>{i.sku}</small>
                    </span>
                    {tab === 'inventory' && (
                      <span>
                        {t('physical')} {i.physical} · {t('held')} {i.held}
                      </span>
                    )}
                    <span className="pair">
                      <b>{money(i.rate)}</b>
                      <span className="quantity">
                        {i.available} {t('available')}
                      </span>
                    </span>
                    <small>
                      {t(i.classification)}
                      {!i.shown ? ' · ' + t('hidden') : ''}
                    </small>
                  </button>
                </article>
              ))}
            </section>
            {item && (
              <aside tabIndex={-1} id="detail" key={item.id + item.version}>
                <Detail
                  item={item}
                  v={v}
                  run={run}
                  done={() => open('')}
                  write={write}
                />
                <Ledger product={item.product} url={url} v={v} />
              </aside>
            )}
          </div>
          <div className="bar">
            {filters.after && (
              <button
                onClick={() => {
                  open('');
                  select([]);
                  set({ ...filters, after: undefined });
                }}
              >
                {t('first')}
              </button>
            )}
            {v.next && (
              <button
                onClick={() => {
                  open('');
                  select([]);
                  set({ ...filters, after: v.next });
                }}
              >
                {t('next')}
              </button>
            )}
          </div>
        </>
      )}
    </main>
  );
}
