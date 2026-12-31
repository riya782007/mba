'use client';
import './pos.css';

import {
  type BillingView,
  type DocumentRow,
  legacySticker,
  quote,
  type RackStock,
  scan,
} from '@mba/billing';
import { billingCommand, type BillInput } from '@mba/contracts';
import { useLocale, useTranslations } from 'next-intl';
import { useCallback, useEffect, useRef, useState } from 'react';
import { z } from 'zod';

import { isSfxEnabled, playSfx, setSfxEnabled } from '../../lib/sfx';
import { accountRequest, AccountRequestError } from '../account/client';
import { ThemeToggle } from '../theme-toggle';
import {
  Amount,
  blank,
  BuyerForm,
  Customer,
  type Line,
  methodOptions,
  PayQR,
  ref,
  type Run,
  rupees,
} from './common';
import { useHidWedge } from './hid-wedge';
import { History, Khata, Receipt } from './history';
import { KachhaButton, KachhaSummary, useKachha } from './kachha';
import { LinkSticker } from './link-sticker';
import { type Pending, pending } from './outbox';
import { Camera } from './scanner';
import { type Section, Settings } from './settings';
import { itemMatches } from './suggestions';
import { SymbolIcon } from './symbol';
import { VoiceSearch } from './voice-search';

type Kind = 'cash' | 'gst' | 'estimate' | 'order' | 'openReturn';
type Edit = { action: 'convert' | 'replace' | 'edit'; doc: DocumentRow };
const errorMessages: Record<string, string> = {
  STOCK_SHORT: 'stockError',
  LABEL_MISMATCH: 'mismatch',
  GST_DETAILS: 'gstError',
  VERSION_CONFLICT: 'conflict',
  FORBIDDEN: 'noPermission',
  OWNER_REQUIRED: 'noPermission',
  CUSTOMER_REQUIRED: 'needParty',
  ESTIMATES_OFF: 'estimatesOff',
  STYLE_NOT_BOTH: 'kachhaSaveFirst',
  DUPLICATE: 'codeTaken',
  feature_locked: 'expired',
};
export function Counter({ org }: { org: string }) {
  const t = useTranslations('pos'),
    locale = useLocale();
  const [view, set] = useState<BillingView>(),
    [tab, go] = useState('counter'),
    [large, scale] = useState(false),
    [added, markAdded] = useState(''),
    [notice, say] = useState(''),
    [doc, select] = useState<string>(),
    [busy, wait] = useState(false);
  const [section, openSection] = useState<Section>('seller'),
    [dirty, mark] = useState(false),
    [sound, setSound] = useState(false),
    [highlight, highlightItem] = useState(-1);
  useEffect(() => setSound(isSfxEnabled()), []);
  // A short glow on the bill line a scan just added or increased, so the
  // cashier sees it landed without reading the list.
  useEffect(() => {
    if (!added) return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    document
      .querySelector<HTMLElement>('.pos .row.just-added')
      ?.animate(
        [
          { backgroundColor: 'var(--pos-added, #d8efe1)' },
          { backgroundColor: 'transparent' },
        ],
        { duration: 700, easing: 'ease-out' },
      );
  }, [added]);
  useEffect(() => {
    if (!dirty) return;
    const guard = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = true;
    };
    window.addEventListener('beforeunload', guard);
    return () => window.removeEventListener('beforeunload', guard);
  }, [dirty]);
  const url = '/api/me/billing/' + org;
  const [input, edit] = useState(blank),
    [current, link] = useState<Edit>(),
    [kind, type] = useState<Kind>('cash'),
    [mode, order] = useState('cod'),
    [refund, payout] = useState(''),
    [reason, explain] = useState('');
  const [bundle, chooseRack] = useState<{
    sku: string;
    raw: string;
    pieces: number;
    rate: number;
  } | null>(null);
  const [buyer, addBuyer] = useState(false),
    [q, search] = useState(''),
    [camera, video] = useState(false),
    [payments, pay] = useState<{ method: string; amount: number }[]>([]),
    [epoch, bump] = useState(0);
  const [online, status] = useState(true),
    [queue, list] = useState<Pending[]>([]),
    [lastFailedScan, setLastFailedScan] = useState('');
  const lock = useRef(false),
    retry = useRef<{ data: string; key: string } | null>(null),
    wedgeLookupRef = useRef<(raw: string) => void>(() => {});
  const kachha = useKachha(view, url);
  const paused =
    (kachha.hidden || view?.config.style === 'pakka') &&
    (kind === 'estimate' || current?.doc.kind === 'estimate');
  useHidWedge(
    (code) => wedgeLookupRef.current(code),
    !!view?.active && tab === 'counter' && !paused && !camera,
  );
  const refresh = useCallback(
    async (query = '', before?: string) => {
      const data = (await accountRequest(url, 'POST', {
        action: 'view',
        query,
        before,
      })) as BillingView;
      set(data);
      return data;
    },
    [url],
  );
  const scope = org + '/' + (view?.user ?? '') + '/' + input.counter;
  const reset = () => {
    edit({
      ...blank(),
      counter: input.counter,
      salesperson: input.salesperson,
    });
    link(undefined);
    pay([]);
    type('cash');
    order('cod');
    search('');
    highlightItem(-1);
    setLastFailedScan('');
    chooseRack(null);
    explain('');
    payout('');
    addBuyer(false);
    bump((v) => v + 1);
  };
  const show = (id: string) => {
    select(id);
    go('history');
  };
  const sync = useCallback(async () => {
    if (!navigator.onLine || !view?.user || lock.current) return;
    lock.current = true;
    try {
      const tasks = await pending(scope);
      list(tasks);
      if (!tasks.length) return;
      wait(true);
      let failed = false;
      for (const p of tasks) {
        try {
          await accountRequest(url, 'POST', p.command, p.key);
          list(await pending(scope, p.key));
        } catch (err) {
          failed = true;
          if (
            err instanceof AccountRequestError &&
            err.status >= 400 &&
            err.status < 500
          )
            continue;
          break;
        }
      }
      await refresh();
      say(t(failed ? 'attention' : 'saved'));
    } catch {
      say(t('attention'));
    } finally {
      lock.current = false;
      wait(false);
    }
  }, [scope, url, refresh, t, view?.user]);
  useEffect(() => {
    void refresh()
      .then((v) => {
        if (
          !v.active ||
          !v.actions.some((a) => a === 'sell' || a === 'estimate')
        )
          go('history');
      })
      .catch(() => say(t('locked')));
  }, [refresh, t]);
  useEffect(() => {
    const update = () => {
      status(navigator.onLine);
      if (navigator.onLine) void sync();
      else if (view?.user)
        void pending(scope)
          .then(list)
          .catch(() => say(t('attention')));
    };
    update();
    window.addEventListener('online', update);
    window.addEventListener('offline', update);
    return () => {
      window.removeEventListener('online', update);
      window.removeEventListener('offline', update);
    };
  }, [scope, sync, t, view?.user]);
  const run: Run = async (x, onDone) => {
    if (lock.current) return;
    const parsed = billingCommand.safeParse(x);
    if (!parsed.success) {
      say(t('invalid'));
      return;
    }
    lock.current = true;
    wait(true);
    say('');
    const data = JSON.stringify(parsed.data);
    const key =
      retry.current?.data === data ? retry.current.key : crypto.randomUUID();
    retry.current = { data, key };
    try {
      if (
        !navigator.onLine &&
        parsed.data.action === 'save' &&
        ['cash', 'gst', 'estimate'].includes(parsed.data.kind)
      ) {
        list(
          await pending(scope, {
            scope,
            key,
            created: Date.now(),
            command: parsed.data,
          }),
        );
        retry.current = null;
        reset();
        say(t('provisional'));
        return;
      }
      const response = z
        .object({
          id: z.uuid(),
          customers: z.int().optional(),
          suppliers: z.int().optional(),
          skipped: z.int().optional(),
          droppedCodes: z.int().optional(),
          next: z.int().optional(),
        })
        .parse(await accountRequest(url, 'POST', parsed.data, key));
      if (parsed.data.action === 'kachhaCode') kachha.hide();
      const next = await refresh();
      retry.current = null;
      say(t('saved'));
      onDone?.(response.id, next, response);
    } catch (e) {
      if (e instanceof AccountRequestError && e.status < 500) {
        retry.current = null;
        say(t(errorMessages[e.code] ?? 'invalid'));
      } else say(t('unsure'));
    } finally {
      lock.current = false;
      wait(false);
    }
  };
  const shortcut = (e: React.KeyboardEvent) => {
    if (e.target instanceof HTMLInputElement && e.target.type === 'password')
      return;
    const el = (id: string) => document.getElementById(id);
    if (e.key === 'F2') {
      e.preventDefault();
      el('scan')?.focus();
    }
    if (e.key === 'F3') {
      e.preventDefault();
      el('buyer')?.focus();
    }
    if (e.key === 'F4') {
      e.preventDefault();
      el('staff')?.focus();
    }
    if (e.key === 'F8') {
      e.preventDefault();
      el('payfull')?.click();
    }
    if (e.key === 'F9') {
      e.preventDefault();
      el('splitpay')?.click();
    }
    if (e.key === 'F10') {
      e.preventDefault();
      el('finish')?.click();
    }
    if (e.key === 'Escape') {
      search('');
      highlightItem(-1);
      setLastFailedScan('');
      chooseRack(null);
      video(false);
    }
  };
  if (!view)
    return (
      <main className="pos">
        <p role="status">{notice || t('working')}</p>
        <a href="/plans">Newvora</a>
      </main>
    );
  const v = kachha.apply(view),
    can = (a: string) => v.actions.includes(a),
    cfg = v.config;
  const patch = (change: Partial<BillInput>) =>
    edit((old) => ({ ...old, ...change }));
  const products = v.stock;
  const picked = v.documents.find((d) => d.id === doc);
  function start(d: DocumentRow, action: Edit['action'], target: Kind) {
    const a = d.snapshot;
    const data = {
      ...blank(),
      counter: a.counter,
      salesperson: a.salesperson,
      tier: a.tier,
      tax:
        a.tax === 'exclusive' ? ('exclusive' as const) : ('inclusive' as const),
      place: a.place,
      customer: a.customer,
      discount: a.discount,
      fixed: a.fixed,
      packing: a.packing,
      courier: a.courier,
      adjustment: a.adjustment,
      tcs: a.tcs,
      lines: a.lines.map(
        ({ variant, rack, pieces, rate, off, discount, scan, pack }) => ({
          variant,
          rack,
          pieces,
          rate,
          off,
          discount,
          scan,
          pack,
        }),
      ),
    };
    edit(data);
    link({ doc: d, action });
    type(target);
    order(a.mode ?? 'cod');
    explain('');
    payout('');
    search('');
    highlightItem(-1);
    setLastFailedScan('');
    select(undefined);
    go('counter');
    pay([]);
    bump((i) => i + 1);
    say('');
  }
  const find = (l: Line) =>
    products.find((s) => s.variant === l.variant && s.rack === l.rack);
  const matches = bundle
    ? products.filter((p) => p.sku === bundle.sku)
    : itemMatches(products, q);
  const suggested = q.trim() ? matches.slice(0, 6) : [];
  const change = (i: number, p: Partial<Line>) =>
    patch({ lines: input.lines.map((l, j) => (i === j ? { ...l, ...p } : l)) });
  const add = (p: RackStock, raw?: string, pack = 1, price?: number) => {
    const rate =
      price ??
      (input.tier === 'wholesale'
        ? (cfg.prices[p.variant] ?? p.wholesale)
        : p.rate);
    if (!rate) {
      say(t('mismatch'));
      return;
    }
    edit((old) => {
      const index = old.lines.findIndex(
        (l) =>
          l.variant === p.variant &&
          l.rack === p.rack &&
          l.rate === rate &&
          l.scan === raw,
      );
      const lines =
        index < 0
          ? [
              ...old.lines,
              {
                variant: p.variant,
                rack: p.rack,
                pieces: pack,
                rate,
                scan: raw,
                pack,
              },
            ]
          : old.lines.map((l, i) =>
              index === i ? { ...l, pieces: l.pieces + pack } : l,
            );
      return { ...old, lines };
    });
    markAdded([p.variant, p.rack, raw ?? ''].join('|') + '|' + Date.now());
    search('');
    highlightItem(-1);
    setLastFailedScan('');
    chooseRack(null);
    say('');
    document.getElementById('scan')?.focus();
  };
  const priceOf = (p: RackStock) =>
    input.tier === 'wholesale'
      ? (cfg.prices[p.variant] ?? p.wholesale ?? p.rate)
      : p.rate;
  const lookup = (raw: string) => {
    try {
      const key = raw.trim();
      if (!key) return;
      const alias = Object.hasOwn(cfg.aliases, key)
        ? cfg.aliases[key]
        : undefined;
      const tag = scan(
        key,
        (cfg.scanPatterns ?? []) as Parameters<typeof scan>[1],
      );
      const hit = products.filter((p) => {
        if (alias) return alias.variant === p.variant;
        if (p.sku.toUpperCase() === tag.code) return true;
        return (p.aliases ?? []).some((a) => a.toUpperCase() === tag.code);
      });
      const match = hit[0];
      const supplierCode =
        match && !alias && match.sku.toUpperCase() !== tag.code;
      if (
        (supplierCode &&
          tag.rate !== undefined &&
          tag.rate !== priceOf(match)) ||
        tag.kind === 'location' ||
        tag.kind === 'carton' ||
        hit.some((p) => p.variant !== match?.variant)
      ) {
        setLastFailedScan('');
        search('');
        chooseRack(null);
        say(t('mismatch'));
        playSfx('warn');
        return;
      }
      if (hit.length === 1 && match) {
        const aliasHit = (match.aliases ?? []).some(
          (a) => a.toUpperCase() === tag.code,
        );
        const resolvedRate = alias?.rate ?? tag.rate ?? priceOf(match);
        const resolvedPieces = alias?.pieces ?? tag.pieces;
        if (
          alias ||
          tag.rate ||
          tag.kind === 'box' ||
          aliasHit ||
          tag.pieces === 1
        ) {
          const carryScan =
            alias || tag.rate || tag.kind === 'box' || aliasHit
              ? key
              : undefined;
          add(match, carryScan, resolvedPieces, resolvedRate);
          setLastFailedScan('');
          playSfx('scan');
        } else {
          setLastFailedScan(key);
          say(t('mismatch'));
          playSfx('warn');
        }
      } else if (
        !hit.length &&
        matches.length === 1 &&
        matches[0] &&
        raw === q &&
        itemMatches([matches[0]], q, false).length === 1 &&
        tag.rate === undefined &&
        tag.pieces === 1 &&
        tag.kind === 'item' &&
        /^[\p{L}\p{M} ]+$/u.test(key)
      ) {
        add(matches[0]);
        setLastFailedScan('');
        playSfx('scan');
      } else if (match) {
        chooseRack({
          sku: match.sku,
          raw:
            alias || supplierCode || tag.rate || tag.kind === 'box' ? key : '',
          pieces: alias?.pieces ?? tag.pieces,
          rate: alias?.rate ?? tag.rate ?? priceOf(match),
        });
        setLastFailedScan('');
        search(match.sku);
        say(t('rack'));
        playSfx('warn');
      } else {
        search(raw);
        setLastFailedScan(key);
        say(t('mismatch'));
        playSfx('warn');
      }
    } catch {
      setLastFailedScan('');
      say(t('mismatch'));
      playSfx('warn');
    }
  };
  wedgeLookupRef.current = lookup;
  function pickItem(p: RackStock) {
    if (bundle && p.sku === bundle.sku)
      add(p, bundle.raw || undefined, bundle.pieces, bundle.rate);
    else add(p);
  }
  // Items never stocked sell from "no rack yet"; a count below zero shows as the shortfall.
  const where = (location: string) =>
    location === '~UNASSIGNED' ? t('noRack') : location;
  const onHand = (pieces: number) =>
    pieces < 0 ? t('shortBy', { n: -pieces }) : String(pieces);
  const client = v.customers.find((c) => c.id === input.customer);
  const taxed = kind === 'gst' || kind === 'order';
  const totals = (() => {
    try {
      return quote(
        input.lines.map((l) => ({
          ...l,
          ...(cfg.taxes[l.variant] ?? cfg.tax ?? { hsn: '', bps: 0 }),
        })),
        {
          ...input,
          tax: taxed ? input.tax : 'none',
          interstate:
            !!(input.place || client?.state) &&
            (input.place || client?.state) !== cfg.seller.state,
          trade: mode === 'trade',
        },
      );
    } catch {
      return null;
    }
  })();
  const paid = payments.reduce((s, p) => s + p.amount, 0);
  const due = (totals?.grand ?? 0) - paid;
  function submit() {
    if (!totals) return;
    if (current?.action === 'replace' && !window.confirm(t('voidAsk'))) return;
    const tenders = payments.map((p) => ({ ...p }));
    if (due < 0) {
      const cash = tenders.find((p) =>
        cfg.methods.some((m) => m.kind === 'cash' && m.name === p.method),
      );
      if (!cash || cash.amount + due < 0) {
        say(t('invalid'));
        return;
      }
      cash.amount += due;
    }
    const command = current
      ? {
          action: current.action,
          ...ref(current.doc),
          input,
          ...(current.action === 'edit' ? {} : { kind }),
          ...(current.action === 'replace'
            ? { reason }
            : current.action === 'convert'
              ? { payments: tenders.filter((p) => p.amount) }
              : {}),
        }
      : {
          action: 'save',
          kind,
          input,
          mode: kind === 'order' ? mode : undefined,
          payments: tenders.filter((p) => p.amount),
          reason: kind === 'openReturn' ? reason : undefined,
          refund: kind === 'openReturn' ? refund || undefined : undefined,
          settingsVersion: v.version,
        };
    void run(command, (id, next) => {
      playSfx('success');
      reset();
      if (next.documents.some((d) => d.id === id)) show(id);
    });
  }
  const title = current ? current.doc.number : t('new');
  const action = current
    ? { edit: 'save', convert: 'convertSave', replace: 'replace' }[
        current.action
      ]
    : kind === 'estimate'
      ? 'saveEstimate'
      : kind === 'order'
        ? mode === 'backorder'
          ? 'saveBack'
          : 'reserve'
        : kind === 'openReturn'
          ? 'issue'
          : 'finish';
  const nextTab = (k: string) => {
    if (busy || (tab === k && !doc)) return;
    if (dirty && !window.confirm(t('leavePrefs'))) return;
    mark(false);
    openSection('seller');
    select(undefined);
    go(k);

    say('');
  };
  return (
    <main className={'pos' + (large ? ' big' : '')} onKeyDown={shortcut}>
      <header>
        <div className="pos-inner">
          <span className="wordmark">
            <SymbolIcon name="seller" size={22} />
            {v.shop}
          </span>
          <div className="tools">
            <KachhaButton k={kachha} can={view.actions.includes('estimate')} />
            <span className="online" data-online={online}>
              {t(online ? 'connected' : 'offline')}
            </span>
            <button
              aria-label={t('sound')}
              title={t('sound')}
              aria-pressed={sound}
              onClick={() => {
                setSfxEnabled(!sound);
                setSound(!sound);
                if (!sound) playSfx('tap');
              }}
            >
              <SymbolIcon name={sound ? 'sound' : 'muted'} />
            </button>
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
                '/billing?shop=' +
                encodeURIComponent(org)
              }
            >
              {locale === 'hi' ? 'EN' : 'हिंदी'}
            </a>
            <ThemeToggle initialTheme="light" />
          </div>
        </div>
      </header>
      <nav>
        <div className="pos-inner">
          {(['counter', 'history', 'orders', 'khata', 'settings'] as const)
            .filter((k) =>
              k === 'counter'
                ? v.active && (can('sell') || can('estimate'))
                : k === 'settings'
                  ? v.active && can(k)
                  : can('history'),
            )
            .map((k) => (
              <button
                disabled={busy}
                key={k}
                aria-pressed={tab === k}
                onClick={() => nextTab(k)}
              >
                <SymbolIcon name={k} />
                {t(k)}
                {k === 'counter' && !paused && input.lines.length > 0 && (
                  <span aria-hidden="true">{input.lines.length}</span>
                )}
              </button>
            ))}
        </div>
      </nav>
      {queue.length > 0 && (
        <div className="notice">
          {t('waiting')} · {queue.length}{' '}
          <button disabled={busy} onClick={() => void sync()}>
            {t('sync')}
          </button>
          {queue
            .filter((p) => p.scope === scope)
            .map(
              (p) =>
                p.command.action === 'save' &&
                !(kachha.hidden && p.command.kind === 'estimate') && (
                  <details key={p.key}>
                    <summary>
                      {new Date(p.created).toLocaleString()} ·{' '}
                      {t(p.command.kind)} · {p.command.input.salesperson}
                    </summary>
                    {p.command.input.lines.map((l, i) => (
                      <p key={i}>
                        {find(l)?.name} · {l.pieces} × {rupees(l.rate)}
                      </p>
                    ))}
                    <button
                      disabled={busy || !online}
                      onClick={() => {
                        if (!lock.current && window.confirm(t('discardAsk')))
                          void pending(scope, p.key).then(list);
                      }}
                    >
                      {t('discard')}
                    </button>
                  </details>
                ),
            )}
        </div>
      )}
      {(!v.active || notice || busy) && (
        <p
          role="status"
          className="notice"
          data-level={
            busy ? 'pending' : notice === t('saved') ? 'ok' : 'attention'
          }
        >
          {!v.active ? t('onlyHistory') : busy ? t('working') : notice}
        </p>
      )}
      <fieldset disabled={busy}>
        {tab === 'counter' && v.active && paused && (
          <section className="box paused-quote">
            <p role="status">
              {t(kachha.hidden ? 'quotePaused' : 'estimatesOff')}
            </p>
            <button
              type="button"
              onClick={() => {
                if (window.confirm(t('newConfirm'))) reset();
              }}
            >
              {t('cancel')}
            </button>
          </section>
        )}
        {tab === 'counter' && v.active && !paused && (
          <div className="work sale" key={epoch}>
            <article>
              <div className="bar">
                <h1>{title}</h1>
                <div className="seg" data-kind={kind}>
                  {(['cash', 'gst', 'estimate', 'order', 'openReturn'] as const)
                    .filter((k) =>
                      current?.action === 'edit'
                        ? kind === k
                        : k === 'openReturn'
                          ? can('openReturn') && !current
                          : k === 'estimate'
                            ? can('estimate') && !current
                            : k === 'order'
                              ? can('hold') && current?.action !== 'replace'
                              : can('sell'),
                    )
                    .map((k) => (
                      <button
                        data-style={kachha.both ? k : undefined}
                        key={k}
                        aria-pressed={kind === k}
                        onClick={() => {
                          type(k);
                          if (!current) order('cod');
                          pay([]);
                        }}
                      >
                        {kachha.both && k === 'estimate'
                          ? t('estimateMode')
                          : kachha.both && k === 'gst'
                            ? t('invoiceMode')
                            : t(k)}
                      </button>
                    ))}
                </div>
              </div>
              <div className="box basket">
                <div className="fields buyer-fields">
                  <Customer
                    v={v}
                    value={input.customer}
                    set={(customer) =>
                      patch({ customer: customer || undefined })
                    }
                  />
                  <button
                    type="button"
                    className="plus"
                    aria-label={t('addCustomer')}
                    onClick={() => addBuyer(!buyer)}
                  >
                    +
                  </button>
                  <label>
                    {t('staff')}
                    <input
                      id="staff"
                      value={input.salesperson}
                      placeholder={t('staff')}
                      onChange={(e) => patch({ salesperson: e.target.value })}
                    />
                  </label>
                  <label>
                    {t('tier')}
                    <select
                      value={input.tier}
                      onChange={(e) =>
                        patch({
                          tier:
                            e.target.value === 'retail'
                              ? 'retail'
                              : 'wholesale',
                        })
                      }
                    >
                      <option value="retail">{t('retail')}</option>
                      <option value="wholesale">{t('wholesale')}</option>
                    </select>
                  </label>
                  <label>
                    {t('counter')}
                    <input
                      value={input.counter}
                      onChange={(e) => patch({ counter: e.target.value })}
                    />
                  </label>
                </div>
                {buyer && (
                  <BuyerForm
                    run={run}
                    onDone={(customer) => {
                      patch({ customer });
                      addBuyer(false);
                    }}
                  />
                )}
                {taxed && (
                  <div className="fields">
                    {kind === 'order' && (
                      <label>
                        {t('mode')}
                        <select
                          disabled={!!current}
                          value={mode}
                          onChange={(e) => order(e.target.value)}
                        >
                          {['cod', 'backorder', 'online', 'trade'].map((k) => (
                            <option value={k} key={k}>
                              {t(k)}
                            </option>
                          ))}
                        </select>
                      </label>
                    )}
                    <label>
                      {t('tax')}
                      <select
                        value={input.tax}
                        onChange={(e) =>
                          patch({
                            tax:
                              e.target.value === 'exclusive'
                                ? 'exclusive'
                                : 'inclusive',
                          })
                        }
                      >
                        <option value="inclusive">{t('inclusive')}</option>
                        <option value="exclusive">{t('exclusive')}</option>
                      </select>
                    </label>
                    <label>
                      {t('place')}
                      <input
                        placeholder={client?.state}
                        value={input.place ?? ''}
                        onChange={(e) =>
                          patch({ place: e.target.value || undefined })
                        }
                      />
                    </label>
                  </div>
                )}
                <div className="search">
                  <svg
                    aria-hidden="true"
                    width="24"
                    height="24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.7"
                    viewBox="0 0 24 24"
                  >
                    <circle cx="10" cy="10" r="7" />
                    <path d="m15 15 6 6" />
                  </svg>
                  <input
                    id="scan"
                    value={q}
                    placeholder={t('searchHint')}
                    role="combobox"
                    aria-autocomplete="list"
                    autoComplete="off"
                    aria-expanded={!!suggested.length}
                    aria-controls={suggested.length ? 'pos-results' : undefined}
                    aria-activedescendant={
                      suggested[highlight] ? 'match-' + highlight : undefined
                    }
                    aria-label={t('search')}
                    onChange={(e) => {
                      chooseRack(null);
                      search(e.target.value);
                      highlightItem(-1);
                      setLastFailedScan('');
                    }}
                    onKeyDown={(e) => {
                      if (e.nativeEvent.isComposing) return;
                      if (
                        suggested.length &&
                        (e.key === 'ArrowDown' || e.key === 'ArrowUp')
                      ) {
                        e.preventDefault();
                        const next =
                          e.key === 'ArrowDown'
                            ? (highlight + 1) % suggested.length
                            : highlight <= 0
                              ? suggested.length - 1
                              : highlight - 1;
                        highlightItem(next);
                        document
                          .getElementById('match-' + next)
                          ?.scrollIntoView({
                            block: 'nearest',
                            behavior: 'instant',
                          });
                      }
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        const selected = suggested[highlight];
                        if (selected) pickItem(selected);
                        else lookup(e.currentTarget.value);
                      }
                    }}
                  />
                  <kbd>F2</kbd>
                  <VoiceSearch
                    hi={locale === 'hi'}
                    notice={say}
                    onQuery={(text) => {
                      chooseRack(null);
                      search(text);
                      highlightItem(-1);
                      setLastFailedScan('');
                      document.getElementById('scan')?.focus();
                    }}
                  />
                  <button onClick={() => video(!camera)}>
                    <SymbolIcon name="scanner" />
                    {t('scan')}
                  </button>
                </div>
                {!!suggested.length && (
                  <div role="listbox" id="pos-results" aria-label={t('stock')}>
                    {suggested.map((p, i) => (
                      <button
                        type="button"
                        tabIndex={-1}
                        id={'match-' + i}
                        role="option"
                        aria-selected={highlight === i}
                        key={p.variant + p.rack}
                        onClick={() => pickItem(p)}
                      >
                        <span>
                          <b>{p.name}</b> · {p.article} {p.colour}
                        </span>
                        <small>
                          {where(p.location)} · {onHand(p.pieces)}
                        </small>
                        <b>{rupees(priceOf(p))}</b>
                      </button>
                    ))}
                  </div>
                )}
                {lastFailedScan &&
                  can('settings') &&
                  online &&
                  !Object.hasOwn(cfg.aliases, lastFailedScan) && (
                    <LinkSticker
                      key={lastFailedScan}
                      raw={lastFailedScan}
                      stock={products}
                      hi={locale === 'hi'}
                      priceOf={priceOf}
                      tag={legacySticker(
                        lastFailedScan,
                        cfg.scanPatterns as Parameters<typeof scan>[1],
                      )}
                      save={(picked, pieces, rate) =>
                        void run(
                          {
                            action: 'settings',
                            version: v.version,
                            config: {
                              ...cfg,
                              aliases: {
                                ...cfg.aliases,
                                [lastFailedScan]: {
                                  variant: picked.variant,
                                  rate,
                                  pieces,
                                },
                              },
                            },
                          },
                          () => {
                            add(picked, lastFailedScan, pieces, rate);
                            playSfx('scan');
                          },
                        )
                      }
                    />
                  )}
                {camera && (
                  <Camera
                    done={(raw) => {
                      video(false);
                      if (raw) lookup(raw);
                    }}
                  />
                )}
                <div className="bar">
                  <h2>
                    <SymbolIcon name="cart" />
                    {t('cart')} · {input.lines.length}
                  </h2>
                  <b>
                    {input.lines.reduce((s, l) => s + l.pieces, 0)}{' '}
                    {t('pieces')}
                  </b>
                </div>
                {!input.lines.length && (
                  <p className="empty">
                    <SymbolIcon name="scanner" size={25} />
                    {t('empty')}
                  </p>
                )}
                <div className="rows">
                  {input.lines.map((l, i) => {
                    const p = find(l);
                    return (
                      <div
                        className={
                          added.startsWith(
                            [l.variant, l.rack, l.scan ?? ''].join('|') + '|',
                          )
                            ? 'row just-added'
                            : 'row'
                        }
                        key={[i, l.variant, l.rack, l.scan].join('-')}
                      >
                        <div className="item">
                          <strong>{p?.name ?? l.variant}</strong>
                          <small>
                            {p?.article} · {p?.colour} · {p?.location}
                          </small>
                        </div>
                        <label>
                          {t('pieces')}
                          <input
                            type="number"
                            min={1}
                            value={l.pieces || ''}
                            onChange={(e) =>
                              change(i, { pieces: Number(e.target.value) })
                            }
                          />
                        </label>
                        <Amount
                          name={t('rate')}
                          value={l.rate}
                          disabled={!can('override') || !!l.scan}
                          set={(rate) => change(i, { rate })}
                        />
                        <details>
                          <summary>{t('discount')}</summary>
                          <Amount
                            name={t('discount')}
                            value={l.discount ?? 0}
                            set={(discount) =>
                              change(i, {
                                discount: discount || undefined,
                              })
                            }
                          />
                          <Amount
                            name={t('off')}
                            value={l.off ?? 0}
                            set={(off) => change(i, { off })}
                          />
                        </details>
                        <strong>
                          {totals ? rupees(totals.lines[i]?.net ?? 0) : '—'}
                        </strong>
                        <button
                          aria-label={t('remove') + ' ' + (p?.name ?? '')}
                          onClick={() =>
                            patch({
                              lines: input.lines.filter((_, j) => i !== j),
                            })
                          }
                        >
                          ×
                        </button>
                      </div>
                    );
                  })}
                </div>
              </div>
              <div className="bar">
                <h2>{t('stock')}</h2>
                <small>{matches.length}</small>
              </div>
              <div className="tiles">
                {matches.slice(0, 30).map((p) => (
                  <button key={p.variant + p.rack} onClick={() => pickItem(p)}>
                    <i aria-hidden="true">+</i>
                    <b>{p.name}</b>
                    <small>
                      {p.article} · {p.colour}
                    </small>
                    <span>
                      {rupees(
                        input.tier === 'retail'
                          ? p.rate
                          : (cfg.prices[p.variant] ?? p.wholesale ?? 0),
                      )}{' '}
                      <small>
                        {where(p.location)} · {onHand(p.pieces)}
                      </small>
                    </span>
                  </button>
                ))}
              </div>
              {!matches.length && <p>{t('out')}</p>}
            </article>
            <a className="jump" href="#checkout">
              <span>
                {t('billReview')} · {input.lines.length}
              </span>
              <b>{rupees(totals?.grand ?? 0)} →</b>
            </a>
            <aside className="box checkout" id="checkout" tabIndex={-1}>
              <h2>
                <SymbolIcon name="history" />
                {t('summary')}
              </h2>
              <div className="pair">
                <span>{t('goods')}</span>
                <strong>{rupees(totals?.goods ?? 0)}</strong>
              </div>
              <details>
                <summary>{t('extras')}</summary>
                <div className="fields">
                  {(
                    [
                      'discount',
                      'fixed',
                      'packing',
                      'courier',
                      'adjustment',
                      'tcs',
                    ] as const
                  ).map((k) => (
                    <Amount
                      key={k}
                      name={t(k)}
                      value={input[k]}
                      set={(n) => patch({ [k]: n })}
                    />
                  ))}
                </div>
              </details>
              {totals &&
                (['cgst', 'sgst', 'igst', 'round'] as const)
                  .filter((k) => totals[k])
                  .map((k) => (
                    <div className="pair" key={k}>
                      <span>{t(k)}</span>
                      <b>{rupees(totals[k])}</b>
                    </div>
                  ))}
              <div className="grand">
                <span>{t('total')}</span>
                <strong>{rupees(totals?.grand ?? 0)}</strong>
              </div>
              {kind !== 'estimate' &&
                kind !== 'openReturn' &&
                (!current || current.action === 'convert') &&
                can('receive') && (
                  <>
                    <div className="bar">
                      <h2>{t('payment')}</h2>
                      <button
                        onClick={() =>
                          pay([
                            {
                              method: cfg.methods[0]?.name ?? '',
                              amount: totals?.grand ?? 0,
                            },
                          ])
                        }
                        id="payfull"
                      >
                        {t('full')} <kbd aria-hidden="true">F8</kbd>
                      </button>
                    </div>
                    {payments.map((p, i) => (
                      <div className="fields" key={i + '-' + payments.length}>
                        <label>
                          {t('method')}
                          <select
                            value={p.method}
                            onChange={(e) =>
                              pay(
                                payments.map((a, j) =>
                                  i === j
                                    ? { ...a, method: e.target.value }
                                    : a,
                                ),
                              )
                            }
                          >
                            {methodOptions(v)}
                          </select>
                        </label>
                        <Amount
                          name={t('paid')}
                          value={p.amount}
                          set={(amount) =>
                            pay(
                              payments.map((a, j) =>
                                i === j ? { ...a, amount } : a,
                              ),
                            )
                          }
                        />
                        <button
                          aria-label={t('remove')}
                          className="plus"
                          onClick={() =>
                            pay(payments.filter((_, j) => i !== j))
                          }
                        >
                          ×
                        </button>
                      </div>
                    ))}
                    <button
                      id="splitpay"
                      className="split"
                      onClick={() =>
                        pay([
                          ...payments,
                          { method: cfg.methods[0]?.name ?? '', amount: 0 },
                        ])
                      }
                    >
                      ＋ {t('split')} <kbd aria-hidden="true">F9</kbd>
                    </button>
                    <div className="pair">
                      <span>{t(due < 0 ? 'change' : 'due')}</span>
                      <b>
                        {Number.isSafeInteger(due)
                          ? rupees(Math.abs(due))
                          : '—'}
                      </b>
                    </div>
                    <PayQR
                      upi={cfg.methods.find((m) => m.kind === 'upi')?.upi}
                      name={cfg.seller.name}
                      amount={due}
                    />
                    {payments.length > 0 && (
                      <small>{t('permissionHint')}</small>
                    )}
                  </>
                )}
              {kind === 'openReturn' && (
                <label>
                  {t('refund')}
                  <select
                    value={refund}
                    onChange={(e) => payout(e.target.value)}
                  >
                    <option value="">{t('credit')}</option>
                    {methodOptions(v)}
                  </select>
                </label>
              )}
              {(kind === 'openReturn' || current?.action === 'replace') && (
                <label>
                  {t('reason')}
                  <input
                    value={reason}
                    onChange={(e) => explain(e.target.value)}
                  />
                </label>
              )}
              <div className="complete">
                {input.lines.length > 0 && !input.salesperson.trim() && (
                  <button
                    className="staff-link"
                    onClick={() => document.getElementById('staff')?.focus()}
                  >
                    {t('enterStaff')} <kbd>F4</kbd>
                  </button>
                )}
                <button
                  id="finish"
                  className="primary"
                  disabled={
                    !totals ||
                    !input.salesperson.trim() ||
                    !Number.isSafeInteger(paid)
                  }
                  onClick={submit}
                >
                  {t(action)} <kbd aria-hidden="true">F10</kbd>
                </button>
              </div>
              <details className="pos-keys">
                <summary>{t('keys')}</summary>
                <dl>
                  {(
                    [
                      ['F2', 'keyScan'],
                      ['F3', 'keyCustomer'],
                      ['F4', 'keyStaff'],
                      ['F8', 'full'],
                      ['F9', 'split'],
                      ['F10', 'keySave'],
                      ['Esc', 'keyClear'],
                    ] as const
                  ).map(([key, label]) => (
                    <div key={key}>
                      <dt>
                        <kbd>{key}</kbd>
                      </dt>
                      <dd>{t(label)}</dd>
                    </div>
                  ))}
                </dl>
              </details>
              {(current || input.lines.length > 0) && (
                <button
                  className="split"
                  onClick={() => {
                    if (window.confirm(t('newConfirm'))) reset();
                  }}
                >
                  {t('cancel')}
                </button>
              )}
            </aside>
          </div>
        )}
        {(tab === 'history' || tab === 'orders') &&
          (picked ? (
            <Receipt
              key={picked.id + picked.version}
              d={picked}
              v={v}
              run={run}
              start={start}
              show={show}
              back={() => select(undefined)}
            />
          ) : (
            <>
              {tab === 'history' && <KachhaSummary v={v} run={run} />}
              <History
                v={v}
                orders={tab === 'orders'}
                show={show}
                refresh={refresh}
              />
            </>
          ))}
        {tab === 'khata' && <Khata v={v} run={run} />}
        {tab === 'settings' && (
          <Settings
            org={org}
            key={v.version}
            v={v}
            run={run}
            active={section}
            open={openSection}
            dirty={dirty}
            mark={mark}
          />
        )}
      </fieldset>
    </main>
  );
}
