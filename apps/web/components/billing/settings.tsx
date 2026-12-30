import { type BillingView, legacySticker, matchesSticker } from '@mba/billing';
import type { BillingSettings } from '@mba/contracts';
import {
  cutterTestJob,
  isWebSerialSupported,
  listQzPrinters,
  printQzRaw,
  printWebSerialRaw,
} from '@mba/labels';
import { useLocale, useTranslations } from 'next-intl';
import { useRef, useState } from 'react';

import { ManualLink } from '../manual-link';
import { NEWVORA_CONTACT } from '../trader-model';
import {
  Amount,
  decimal,
  details,
  initials,
  paise,
  PartyFields,
  type Run,
  rupees,
} from './common';
import { MoveIn } from './move-in-panel';
import { StickerTeacher } from './sticker-teacher';
import { SymbolIcon } from './symbol';

type ReceiptCfg = NonNullable<BillingSettings['receipt']>;

const DEFAULT_RECEIPT: ReceiptCfg = {
  transport: 'browser',
  printer: '',
  widthCols: 48,
  dpi: 203,
  cut: 'partial',
  baudRate: 9600,
  footer: '',
};

const sections = [
  'seller',
  'style',
  'methods',
  'pricing',
  'scanner',
  'printer',
  'grants',
  'movein',
] as const;
export type Section = (typeof sections)[number];

export function Settings({
  org,
  v,
  run,
  active,
  open,
  dirty,
  mark,
}: {
  org: string;
  v: BillingView;
  run: Run;
  active: Section;
  open: (key: Section) => void;
  dirty: boolean;
  mark: (value: boolean) => void;
}) {
  const t = useTranslations('pos'),
    hi = useLocale() === 'hi',
    c = v.config;
  const [methods, edit] = useState(c.methods),
    [aliases, map] = useState(c.aliases),
    [prices, price] = useState(c.prices),
    [taxes, tax] = useState(c.taxes),
    [strictIssuedLabels, setStrictIssuedLabels] = useState(
      c.strictIssuedLabels !== false,
    ),
    [scanPatterns, setScanPatterns] = useState(c.scanPatterns ?? []),
    [receipt, setReceipt] = useState<ReceiptCfg>(() => ({
      ...DEFAULT_RECEIPT,
      ...(c.receipt ?? {}),
    })),
    [qzPrinters, setQzPrinters] = useState<string[]>([]),
    [receiptStatus, setReceiptStatus] = useState(''),
    [patName, setPatName] = useState(''),
    [patPrefix, setPatPrefix] = useState(''),
    [patSep, setPatSep] = useState('|'),
    [patMap, setPatMap] = useState('style,rate,qty'),
    [patDiv, setPatDiv] = useState('1'),
    [style, setStyle] = useState(c.style ?? 'quotation'),
    [estimatePrint, setEstimatePrint] = useState(
      c.estimatePrint ?? { initials: false, divisor: 1, hideGst: false },
    ),
    [kachhaCode, setKachhaCode] = useState(''),
    [kachhaMinutes, setKachhaMinutes] = useState(
      String(v.kachhaLock?.minutes ?? 10),
    );
  const stock = [...new Map(v.stock.map((p) => [p.variant, p])).values()];
  const [variant, choose] = useState(''),
    [alias, code] = useState(''),
    [rate, set] = useState(0),
    [pieces, count] = useState(1);
  const tag = legacySticker(
    alias,
    scanPatterns as Parameters<typeof legacySticker>[1],
  );
  const roles = ['manager', 'member', 'admin', 'viewer', 'accountant'] as const;
  const patch = (
    i: number,
    change: Partial<BillingSettings['methods'][number]>,
  ) => edit(methods.map((m, j) => (i === j ? { ...m, ...change } : m)));
  const [preview, setPreview] = useState(c.seller);
  const formRef = useRef<HTMLFormElement>(null);
  const summary = {
    seller: t('shopHint'),
    style: t('style_' + style),
    methods: methods
      .map((m) => m.name)
      .filter(Boolean)
      .join(' · '),
    pricing: t('pricingHint'),
    scanner: t(strictIssuedLabels ? 'verifiedLabels' : 'otherLabels'),
    printer:
      (receipt.transport === 'browser'
        ? t('browser')
        : receipt.transport === 'qz'
          ? 'QZ Tray'
          : 'USB') +
      ' · ' +
      { 32: 58, 42: 76, 48: 80 }[receipt.widthCols] +
      ' mm',
    grants: t('rolesHint'),
    movein: t('moveinHint'),
  };
  const changeSection = (key: Section) => {
    open(key);
    const form = formRef.current;
    if (form && form.getBoundingClientRect().top < 0)
      form.scrollIntoView({ block: 'start', behavior: 'instant' });
  };
  return (
    <form
      ref={formRef}
      className="prefs"
      noValidate
      onChange={(e) => {
        const target = e.target;
        if (
          target instanceof HTMLInputElement &&
          Object.hasOwn(c.seller, target.name)
        )
          setPreview({ ...preview, [target.name]: target.value });
        if (
          target instanceof HTMLElement &&
          target.closest('[data-section]') &&
          !target.closest('[data-draft]')
        )
          mark(true);
      }}
      onKeyDown={(e) => {
        if (
          e.key === 'Enter' &&
          e.target instanceof HTMLInputElement &&
          e.target.closest('[data-draft]')
        )
          e.preventDefault();
      }}
      onSubmit={(e) => {
        e.preventDefault();
        // Hidden sections stay mounted so one save includes every role and setting.
        // Reveal invalid inputs before asking the browser to focus them.
        const bad = e.currentTarget.querySelector<HTMLInputElement>(
          'input:invalid:not([data-draft] *),select:invalid:not([data-draft] *)',
        );
        if (bad) {
          const section = bad.closest<HTMLElement>('[data-section]')?.dataset
            .section as Section | undefined;
          if (section) changeSection(section);
          requestAnimationFrame(() => bad.reportValidity());
          return;
        }
        const form = new FormData(e.currentTarget),
          { name, address, phone, state, gstin, hsn, bps, holdDays, limit } =
            details(form);
        const config = {
          seller: { name, address, phone, state, gstin },
          limit: paise(String(limit)),
          holdDays: Number(holdDays),
          methods,
          aliases,
          prices,
          taxes,
          strictIssuedLabels,
          style,
          estimatePrint:
            style === 'pakka' ||
            (!estimatePrint.initials &&
              estimatePrint.divisor === 1 &&
              !estimatePrint.hideGst &&
              !estimatePrint.customerCode)
              ? undefined
              : estimatePrint,
          scanPatterns,
          receipt,
          tax: hsn ? { hsn, bps: paise(String(bps)) } : undefined,
          grants: Object.fromEntries(
            roles.map((role) => [role, form.getAll(role)]),
          ),
        };
        void run({ action: 'settings', version: v.version, config }, () =>
          mark(false),
        );
      }}
    >
      <div className="prefs-actions">
        <h1>{t('billingSettings')}</h1>
        <ManualLink shop={org} topic="billing" />
        {dirty && <small role="status">{t('unsaved')}</small>}
        {(active !== 'movein' || dirty) && (
          <button type="submit" className="primary">
            <SymbolIcon name="check" />
            {t('save')}
          </button>
        )}
      </div>
      <div className="prefs-layout">
        <div className="prefs-nav">
          <select
            aria-label={t('billingSettings')}
            value={active}
            onChange={(e) => changeSection(e.target.value as Section)}
          >
            {sections.map((key) => (
              <option value={key} key={key}>
                {t(key)}
              </option>
            ))}
          </select>
          <div className="box" role="group" aria-label={t('billingSettings')}>
            {sections.map((key) => (
              <button
                type="button"
                key={key}
                aria-pressed={active === key}
                onClick={() => changeSection(key)}
              >
                <SymbolIcon name={key} />
                <span>
                  {t(key)}
                  <small>{summary[key]}</small>
                </span>
                <SymbolIcon name="next" size={16} />
              </button>
            ))}
          </div>
          <a
            className="setup-call"
            href={NEWVORA_CONTACT.bookingHref}
            target="_blank"
            rel="noreferrer"
          >
            <SymbolIcon name="help" size={18} />
            {t('contactExpert')} <SymbolIcon name="next" size={16} />
          </a>
        </div>
        <div className="prefs-body">
          <section
            data-section="seller"
            hidden={active !== 'seller'}
            className="shop-grid"
          >
            <div className="box shop-form">
              <h2>
                <SymbolIcon name="seller" />
                {t('seller')}
              </h2>
              <div className="fields shop-fields">
                <PartyFields party={c.seller} identityOnly />
              </div>
              <h2>
                <SymbolIcon name="tax" />
                {t('taxDefaults')}
              </h2>
              <div className="fields tax-fields">
                <label>
                  {t('gstin')}
                  <input
                    name="gstin"
                    maxLength={15}
                    pattern="[0-9]{2}[a-zA-Z]{5}[0-9]{4}[a-zA-Z][a-zA-Z0-9][zZ][a-zA-Z0-9]"
                    placeholder="07ABCDE1234F1Z5"
                    defaultValue={c.seller.gstin}
                  />
                </label>
                <label>
                  {t('state')}
                  <input
                    name="state"
                    defaultValue={c.seller.state}
                    inputMode="numeric"
                    pattern="[0-9]{2}"
                    maxLength={2}
                    placeholder="07"
                  />
                </label>
                <label>
                  {t('hsn')}
                  <input
                    name="hsn"
                    defaultValue={c.tax?.hsn}
                    pattern="[0-9]{4,8}"
                    maxLength={8}
                    inputMode="numeric"
                    placeholder="7117"
                  />
                </label>
                <label>
                  {t('gstRate')}
                  <input
                    name="bps"
                    type="number"
                    min="0"
                    max="100"
                    step="0.01"
                    inputMode="decimal"
                    defaultValue={c.tax && decimal(c.tax.bps)}
                    placeholder="0.00"
                  />
                </label>
              </div>
              <h2>
                <SymbolIcon name="settings" />
                {t('billingRules')}
              </h2>
              <div className="fields">
                <label>
                  {t('limit')}
                  <input
                    name="limit"
                    type="number"
                    min="0"
                    max="100"
                    step="0.01"
                    inputMode="decimal"
                    defaultValue={decimal(c.limit)}
                    required
                  />
                </label>
                <label>
                  {t('holdDays')}
                  <input
                    name="holdDays"
                    type="number"
                    min="1"
                    max="365"
                    inputMode="numeric"
                    defaultValue={c.holdDays}
                    required
                  />
                </label>
              </div>
              <p className="tax-help">
                <SymbolIcon name="help" size={17} />
                {t('rules')}
              </p>
            </div>
            <aside className="bill-preview box">
              <h2>
                <SymbolIcon name="history" />
                {t('receiptHeader')}
              </h2>
              <div className="slip">
                <b>{preview.name}</b>
                <span>{preview.address}</span>
                <span>{preview.phone}</span>
                {preview.gstin && (
                  <span>GSTIN {preview.gstin.toUpperCase()}</span>
                )}
                <strong>{t('gst')}</strong>
                <div>
                  <span>{t('item')}</span>
                  <span>{t('amount')}</span>
                </div>
                <i />
                <i />
              </div>
              <small>{t('headerHelp')}</small>
            </aside>
          </section>
          <section
            data-section="methods"
            className="box"
            hidden={active !== 'methods'}
          >
            <h2>
              <SymbolIcon name="methods" />
              {t('methods')}
            </h2>
            {methods.map((m, i) => (
              <div key={i} className="fields">
                <label>
                  {t('method')}
                  <input
                    required
                    value={m.name}
                    onChange={(e) => patch(i, { name: e.target.value })}
                  />
                </label>
                <label>
                  {t('type')}
                  <select
                    value={m.kind}
                    onChange={(e) =>
                      patch(i, {
                        kind: e.target.value as typeof m.kind,
                        upi: '',
                      })
                    }
                  >
                    {['cash', 'upi', 'bank'].map((k) => (
                      <option value={k} key={k}>
                        {t(k === 'cash' ? 'cashAccount' : k)}
                      </option>
                    ))}
                  </select>
                </label>
                {m.kind === 'upi' && (
                  <label>
                    {t('vpa')}
                    <input
                      required
                      value={m.upi}
                      onChange={(e) => patch(i, { upi: e.target.value })}
                    />
                  </label>
                )}
                <button
                  type="button"
                  disabled={methods.length === 1}
                  className="remove"
                  onClick={() => {
                    mark(true);
                    edit(methods.filter((_, j) => i !== j));
                  }}
                >
                  {t('remove')}
                </button>
              </div>
            ))}
            <button
              type="button"
              disabled={methods.length >= 30}
              onClick={() => {
                mark(true);
                edit([...methods, { name: '', kind: 'cash', upi: '' }]);
                requestAnimationFrame(() =>
                  formRef.current
                    ?.querySelector<HTMLInputElement>(
                      '[data-section="methods"] .fields:last-of-type input',
                    )
                    ?.focus(),
                );
              }}
            >
              ＋ {t('addAccount')}
            </button>
          </section>
          <section
            className="box"
            data-section="pricing"
            hidden={active !== 'pricing'}
          >
            <h2>
              <SymbolIcon name="pricing" />
              {t('pricing')} · {t('aliases')}
            </h2>
            {!stock.length && <p className="empty">{t('noItems')}</p>}
            <label data-draft>
              {t('item')}
              <select value={variant} onChange={(e) => choose(e.target.value)}>
                <option value="">{t('item')}</option>
                {stock.map((p) => (
                  <option key={p.variant} value={p.variant}>
                    {p.sku} · {p.name}
                  </option>
                ))}
              </select>
            </label>
            {variant && (
              <div className="fields" key={variant}>
                <Amount
                  name={t('wholesale')}
                  value={prices[variant] ?? 0}
                  set={(n) => {
                    const next = { ...prices };
                    if (n === 0) Reflect.deleteProperty(next, variant);
                    else next[variant] = n;
                    price(next);
                  }}
                />
                <label>
                  {t('hsn')}
                  <input
                    value={taxes[variant]?.hsn ?? ''}
                    onChange={(e) => {
                      const next = { ...taxes };
                      if (!e.target.value)
                        Reflect.deleteProperty(next, variant);
                      else
                        next[variant] = {
                          hsn: e.target.value,
                          bps: next[variant]?.bps ?? c.tax?.bps ?? 0,
                        };
                      tax(next);
                    }}
                  />
                </label>
                <Amount
                  name={t('gstRate')}
                  disabled={!taxes[variant]}
                  value={taxes[variant]?.bps ?? c.tax?.bps ?? 0}
                  set={(bps) =>
                    tax({
                      ...taxes,
                      [variant]: { hsn: taxes[variant]?.hsn ?? '', bps },
                    })
                  }
                />
              </div>
            )}
            <div className="fields" data-draft>
              <label>
                {t('alias')}
                <input value={alias} onChange={(e) => code(e.target.value)} />
              </label>
              <Amount name={t('rate')} value={rate} set={set} />
              <label>
                {t('pieces')}
                <input
                  type="number"
                  value={pieces}
                  onChange={(e) => count(Number(e.target.value))}
                />
              </label>
              <button
                type="button"
                disabled={
                  !variant ||
                  !tag ||
                  Object.hasOwn(aliases, alias.trim()) ||
                  !matchesSticker(tag, pieces, rate)
                }
                onClick={() => {
                  mark(true);
                  map({
                    ...aliases,
                    [alias.trim()]: { variant, pieces, rate },
                  });
                  code('');
                }}
              >
                {t('add')}
              </button>
            </div>
            {Object.entries(aliases).map(([key, m]) => (
              <div key={key} className="pair">
                {key} · {stock.find((p) => p.variant === m.variant)?.sku} ·{' '}
                {m.pieces} × {decimal(m.rate)}
                <button
                  type="button"
                  onClick={() => {
                    const next = { ...aliases };
                    Reflect.deleteProperty(next, key);
                    mark(true);
                    map(next);
                  }}
                >
                  {t('remove')}
                </button>
              </div>
            ))}
          </section>
          <section
            className="box"
            data-section="scanner"
            hidden={active !== 'scanner'}
          >
            <h2>
              <SymbolIcon name="scanner" />
              {t('scanner')}
            </h2>
            <label
              style={{ display: 'flex', gap: '8px', alignItems: 'center' }}
            >
              <input
                type="checkbox"
                checked={strictIssuedLabels}
                onChange={(e) => setStrictIssuedLabels(e.target.checked)}
              />
              {t('allowScan')}
            </label>
            <small>{t('allowHint')}</small>
            <StickerTeacher
              hi={hi}
              save={(p) => {
                mark(true);
                setScanPatterns([...scanPatterns, p]);
              }}
            />
            <details className="pattern-manual">
              <summary>{t('scanPattern')}</summary>
              <div className="fields" data-draft>
                <label>
                  Pattern name
                  <input
                    value={patName}
                    placeholder="Busy QR"
                    onChange={(e) => setPatName(e.target.value)}
                  />
                </label>
                <label>
                  Prefix
                  <input
                    value={patPrefix}
                    placeholder="BUSY|"
                    onChange={(e) => setPatPrefix(e.target.value)}
                  />
                </label>
                <label>
                  Separator
                  <input
                    value={patSep}
                    maxLength={4}
                    onChange={(e) => setPatSep(e.target.value)}
                  />
                </label>
                <label>
                  Columns (style,rate,qty)
                  <input
                    value={patMap}
                    onChange={(e) => setPatMap(e.target.value)}
                  />
                </label>
                <label>
                  Rate divisor
                  <input
                    type="number"
                    value={patDiv}
                    onChange={(e) => setPatDiv(e.target.value)}
                  />
                </label>
                <button
                  type="button"
                  disabled={!patName.trim() || !patMap.trim()}
                  onClick={() => {
                    const cols = patMap
                      .split(',')
                      .map((x) => x.trim())
                      .filter(Boolean);
                    if (!cols.length) return;
                    mark(true);
                    setScanPatterns([
                      ...scanPatterns,
                      {
                        id: `pat-${Date.now()}`,
                        name: patName.trim(),
                        sep: patSep || '|',
                        count: cols.length,
                        prefix: patPrefix,
                        map: cols,
                        rateDiv: Math.max(0.01, Number(patDiv) || 1),
                      },
                    ]);
                    setPatName('');
                    setPatPrefix('');
                  }}
                >
                  {t('add')}
                </button>
              </div>
            </details>
            {scanPatterns.map((p) => (
              <div key={p.id} className="pair">
                {p.name} ({p.prefix || 'no prefix'} · {p.sep} ·{' '}
                {p.map.join(',')})
                <button
                  type="button"
                  onClick={() => {
                    mark(true);
                    setScanPatterns(scanPatterns.filter((x) => x.id !== p.id));
                  }}
                >
                  {t('remove')}
                </button>
              </div>
            ))}
          </section>
          <section
            className="box"
            data-section="printer"
            hidden={active !== 'printer'}
          >
            <h2>
              <SymbolIcon name="printer" />
              {t('printer')} · ESC/POS
            </h2>
            <div className="fields devices">
              <label>
                {t('transport')}
                <select
                  value={receipt.transport}
                  onChange={(e) =>
                    setReceipt({
                      ...receipt,
                      transport: e.target.value as ReceiptCfg['transport'],
                    })
                  }
                >
                  <option value="browser">
                    Browser / Driver (58mm or 80mm PDF)
                  </option>
                  <option value="qz">QZ Tray (1-click silent cutter)</option>
                  <option value="serial" disabled={!isWebSerialSupported()}>
                    Direct USB Serial (Chrome/Edge)
                  </option>
                </select>
              </label>
              <label>
                Receipt QZ Printer
                <div className="fields">
                  <select
                    value={receipt.printer}
                    onChange={(e) =>
                      setReceipt({
                        ...receipt,
                        printer: e.target.value,
                        transport: e.target.value ? 'qz' : receipt.transport,
                      })
                    }
                  >
                    <option value="">Browser / Driver default</option>
                    {[...new Set([receipt.printer, ...qzPrinters])]
                      .filter(Boolean)
                      .map((p) => (
                        <option key={p} value={p}>
                          {p}
                        </option>
                      ))}
                  </select>
                  <button
                    type="button"
                    onClick={() =>
                      void listQzPrinters()
                        .then((names) => {
                          setQzPrinters(names);
                          setReceiptStatus(
                            `Found ${names.length} QZ printer(s).`,
                          );
                        })
                        .catch((err) =>
                          setReceiptStatus(
                            err instanceof Error
                              ? err.message
                              : 'QZ Tray not running.',
                          ),
                        )
                    }
                  >
                    Find QZ
                  </button>
                </div>
              </label>
              <label>
                Roll width
                <select
                  value={String(receipt.widthCols)}
                  onChange={(e) =>
                    setReceipt({
                      ...receipt,
                      widthCols: Number(
                        e.target.value,
                      ) as ReceiptCfg['widthCols'],
                    })
                  }
                >
                  <option value="32">58 mm (32 columns)</option>
                  <option value="42">76 mm (42 columns)</option>
                  <option value="48">80 mm (48 columns)</option>
                </select>
              </label>
              <label>
                Print DPI
                <select
                  value={String(receipt.dpi)}
                  onChange={(e) =>
                    setReceipt({
                      ...receipt,
                      dpi: Number(e.target.value) === 300 ? 300 : 203,
                    })
                  }
                >
                  <option value="203">203 DPI</option>
                  <option value="300">300 DPI</option>
                </select>
              </label>
              <label>
                Auto-cutter
                <select
                  value={receipt.cut}
                  onChange={(e) =>
                    setReceipt({
                      ...receipt,
                      cut: e.target.value as ReceiptCfg['cut'],
                    })
                  }
                >
                  <option value="partial">Partial cut</option>
                  <option value="full">Full cut</option>
                  <option value="manual">Manual tear</option>
                </select>
              </label>
              <label>
                Footer note
                <input
                  maxLength={200}
                  placeholder="Exchange within 7 days with bill"
                  value={receipt.footer ?? ''}
                  onChange={(e) =>
                    setReceipt({ ...receipt, footer: e.target.value })
                  }
                />
              </label>
            </div>
            <div className="fields">
              <button
                type="button"
                onClick={() => {
                  const bytes = cutterTestJob({
                    widthCols: receipt.widthCols,
                    dpi: receipt.dpi,
                    cut: receipt.cut,
                  });
                  if (receipt.transport === 'serial') {
                    void printWebSerialRaw(bytes, receipt.baudRate ?? 9600)
                      .then(() =>
                        setReceiptStatus(
                          'Cutter test slip sent over USB Serial.',
                        ),
                      )
                      .catch((err) =>
                        setReceiptStatus(
                          err instanceof Error
                            ? err.message
                            : 'Serial print failed.',
                        ),
                      );
                  } else if (receipt.transport === 'qz' && receipt.printer) {
                    void printQzRaw(receipt.printer, bytes, 'Cutter Test Slip')
                      .then(() =>
                        setReceiptStatus(
                          `Cutter test slip sent to ${receipt.printer}.`,
                        ),
                      )
                      .catch((err) =>
                        setReceiptStatus(
                          err instanceof Error
                            ? err.message
                            : 'QZ print failed.',
                        ),
                      );
                  } else {
                    setReceiptStatus(
                      'Choose QZ Tray + printer or USB Serial to print a raw cutter test slip.',
                    );
                  }
                }}
              >
                Print cutter test slip
              </button>
              {receiptStatus && <small>{receiptStatus}</small>}
            </div>
          </section>
          <section
            className="box"
            data-section="style"
            hidden={active !== 'style'}
          >
            <h2>
              <SymbolIcon name="style" />
              {t('style')}
            </h2>
            <div
              className="style-fields"
              role="radiogroup"
              aria-label={t('style')}
            >
              {(['quotation', 'pakka', 'both'] as const).map((k) => (
                <label key={k} data-selected={style === k}>
                  <input
                    type="radio"
                    name="style"
                    value={k}
                    checked={style === k}
                    onChange={() => setStyle(k)}
                  />
                  <span>
                    <b>{t('style_' + k)}</b>
                    <small>{t('styleHint_' + k)}</small>
                  </span>
                </label>
              ))}
            </div>
            {style === 'pakka' ? (
              <p className="tax-help">{t('pakkaHistory')}</p>
            ) : (
              <div className="estimate-options">
                <div>
                  <h3>{t('estimatePrint')}</h3>
                  {(['initials', 'customerCode', 'hideGst'] as const).map(
                    (k) => (
                      <label className="print-flag" key={k}>
                        <input
                          type="checkbox"
                          checked={!!estimatePrint[k]}
                          onChange={(e) =>
                            setEstimatePrint({
                              ...estimatePrint,
                              [k]: e.target.checked,
                            })
                          }
                        />
                        {k === 'initials'
                          ? t('estimateInitials', {
                              code: initials(preview.name),
                            })
                          : t(
                              k === 'hideGst'
                                ? 'estimateHideGst'
                                : 'estimateCustomerCode',
                            )}
                      </label>
                    ),
                  )}
                  <label className="print-divisor">
                    {t('estimateDivisor')}
                    <input
                      type="number"
                      min={1}
                      max={1000}
                      step={1}
                      required
                      value={estimatePrint.divisor || ''}
                      onChange={(e) =>
                        setEstimatePrint({
                          ...estimatePrint,
                          divisor: Number(e.target.value),
                        })
                      }
                    />
                  </label>
                </div>
                <aside className="quote-example" aria-label={t('samplePrint')}>
                  <small>{t('samplePrint')}</small>
                  <strong>
                    {estimatePrint.initials
                      ? initials(preview.name)
                      : preview.name}
                  </strong>
                  <div>
                    {estimatePrint.customerCode ? 'RK7' : t('sampleParty')} ·
                    EST/0001
                  </div>
                  <div className="pair">
                    <span>2 × {rupees(50000)}</span>
                    <b>{rupees(100000)}</b>
                  </div>
                  {Number.isInteger(estimatePrint.divisor) &&
                    estimatePrint.divisor > 1 &&
                    estimatePrint.divisor <= 1000 && (
                      <div>
                        {t('tradeRate', { factor: estimatePrint.divisor })} ·{' '}
                        {decimal(Math.round(50000 / estimatePrint.divisor))}
                      </div>
                    )}
                  {!estimatePrint.hideGst && <small>{t('sampleTax')}</small>}
                  <small>{t('quoteOnly')}</small>
                </aside>
              </div>
            )}
            {style === 'both' && (
              <div className="book-lock" data-draft>
                <h3>
                  {t('kachhaCode')}{' '}
                  <small>
                    {t(v.kachhaLock ? 'kachhaCodeSet' : 'kachhaCodeNone')}
                  </small>
                </h3>
                {c.style !== 'both' ? (
                  <p className="tax-help">{t('kachhaSaveFirst')}</p>
                ) : (
                  <>
                    <div className="fields">
                      <label>
                        {t('kachhaNewCode')}
                        <input
                          type="password"
                          inputMode="numeric"
                          autoComplete="new-password"
                          pattern="[0-9]{4,8}"
                          value={kachhaCode}
                          onChange={(e) =>
                            setKachhaCode(
                              e.target.value.replace(/\D/g, '').slice(0, 8),
                            )
                          }
                        />
                      </label>
                      <label>
                        {t('kachhaMinutes')}
                        <input
                          type="number"
                          min={1}
                          max={120}
                          value={kachhaMinutes}
                          onChange={(e) => setKachhaMinutes(e.target.value)}
                        />
                      </label>
                      <button
                        type="button"
                        disabled={
                          kachhaCode.length < 4 ||
                          !Number.isInteger(Number(kachhaMinutes)) ||
                          Number(kachhaMinutes) < 1 ||
                          Number(kachhaMinutes) > 120
                        }
                        onClick={() =>
                          void run(
                            {
                              action: 'kachhaCode',
                              code: kachhaCode,
                              minutes: Number(kachhaMinutes),
                            },
                            () => setKachhaCode(''),
                          )
                        }
                      >
                        {t('kachhaSetCode')}
                      </button>
                    </div>
                    <small>{t('kachhaKeep')}</small>
                  </>
                )}
              </div>
            )}
          </section>
          <section
            className="box"
            data-section="grants"
            hidden={active !== 'grants'}
          >
            <h2>
              <SymbolIcon name="grants" />
              {t('grants')}
            </h2>
            {roles.map((role) => (
              <fieldset key={role}>
                <legend>{t(role)}</legend>
                <div className="fields">
                  {v.actions
                    .filter(
                      (k) =>
                        !['settings', 'openReturn', 'writeOff'].includes(k),
                    )
                    .map((k) => (
                      <label key={k}>
                        <input
                          type="checkbox"
                          name={role}
                          value={k}
                          defaultChecked={c.grants[role]?.includes(k)}
                        />
                        {t(k)}
                      </label>
                    ))}
                </div>
              </fieldset>
            ))}
          </section>
          <section
            className="box"
            data-section="movein"
            hidden={active !== 'movein'}
          >
            <h2>
              <SymbolIcon name="movein" />
              {t('movein')}
            </h2>
            <MoveIn run={run} pakka={c.style === 'pakka'} />
          </section>
        </div>
      </div>
    </form>
  );
}
