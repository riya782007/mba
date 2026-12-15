import type { BillingView } from '@mba/billing';
import type { BillingSettings } from '@mba/contracts';
import {
  cutterTestJob,
  isWebSerialSupported,
  listQzPrinters,
  printQzRaw,
  printWebSerialRaw,
} from '@mba/labels';
import { useTranslations } from 'next-intl';
import { useState } from 'react';

import {
  Amount,
  decimal,
  details,
  paise,
  PartyFields,
  type Run,
} from './common';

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

export function Settings({ v, run }: { v: BillingView; run: Run }) {
  const t = useTranslations('pos'),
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
    [patDiv, setPatDiv] = useState('1');
  const stock = [...new Map(v.stock.map((p) => [p.variant, p])).values()];
  const [variant, choose] = useState(stock[0]?.variant ?? ''),
    [alias, code] = useState(''),
    [rate, set] = useState(0),
    [pieces, count] = useState(1);
  const roles = ['manager', 'member', 'admin', 'viewer', 'accountant'] as const;
  const patch = (
    i: number,
    change: Partial<BillingSettings['methods'][number]>,
  ) => edit(methods.map((m, j) => (i === j ? { ...m, ...change } : m)));
  return (
    <form
      className="box prefs"
      onSubmit={(e) => {
        e.preventDefault();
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
          scanPatterns,
          receipt,
          tax: hsn ? { hsn, bps: paise(String(bps)) } : undefined,
          grants: Object.fromEntries(
            roles.map((role) => [role, form.getAll(role)]),
          ),
        };
        void run({ action: 'settings', version: v.version, config });
      }}
    >
      <h1>{t('seller')}</h1>
      <p>{t('rules')}</p>
      <div className="fields">
        <PartyFields party={c.seller} />
      </div>
      <div className="fields">
        {(['hsn', 'bps', 'limit', 'holdDays'] as const).map((k, i) => (
          <label key={k}>
            {t(k === 'bps' ? 'gstRate' : k)}
            <input
              name={k}
              defaultValue={
                [
                  c.tax?.hsn,
                  c.tax && decimal(c.tax.bps),
                  decimal(c.limit),
                  c.holdDays,
                ][i]
              }
            />
          </label>
        ))}
      </div>
      <h2>{t('methods')}</h2>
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
                patch(i, { kind: e.target.value as typeof m.kind, upi: '' })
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
            onClick={() => edit(methods.filter((_, j) => i !== j))}
          >
            {t('remove')}
          </button>
        </div>
      ))}
      <button
        type="button"
        onClick={() => edit([...methods, { name: '', kind: 'cash', upi: '' }])}
      >
        ＋ {t('add')}
      </button>
      <details>
        <summary>
          {t('pricing')} · {t('aliases')}
        </summary>
        <label>
          {t('item')}
          <select value={variant} onChange={(e) => choose(e.target.value)}>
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
                  if (!e.target.value) Reflect.deleteProperty(next, variant);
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
        <div className="fields">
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
            disabled={!variant || !alias.trim() || !(rate > 0) || !(pieces > 0)}
            onClick={() => {
              map({ ...aliases, [alias.trim()]: { variant, pieces, rate } });
              code('');
            }}
          >
            {t('add')}
          </button>
        </div>
        {Object.entries(aliases).map(([key, m]) => (
          <div key={key} className="pair">
            {key} · {m.pieces} × {decimal(m.rate)}
            <button
              type="button"
              onClick={() => {
                const next = { ...aliases };
                Reflect.deleteProperty(next, key);
                map(next);
              }}
            >
              {t('remove')}
            </button>
          </div>
        ))}
      </details>
      <details>
        <summary>Scanner &amp; Migration Rules</summary>
        <label style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
          <input
            type="checkbox"
            checked={strictIssuedLabels}
            onChange={(e) => setStrictIssuedLabels(e.target.checked)}
          />
          Require printed-by-MBA label verification (uncheck to accept external
          / migrated QRs)
        </label>
        <div className="fields">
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
            <input value={patMap} onChange={(e) => setPatMap(e.target.value)} />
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
        {scanPatterns.map((p) => (
          <div key={p.id} className="pair">
            {p.name} ({p.prefix || 'no prefix'} · {p.sep} · {p.map.join(',')})
            <button
              type="button"
              onClick={() =>
                setScanPatterns(scanPatterns.filter((x) => x.id !== p.id))
              }
            >
              {t('remove')}
            </button>
          </div>
        ))}
      </details>
      <details>
        <summary>Thermal Receipt Printer (ESC/POS)</summary>
        <div className="fields">
          <label>
            Transport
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
                      setReceiptStatus(`Found ${names.length} QZ printer(s).`);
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
                  widthCols: Number(e.target.value) as ReceiptCfg['widthCols'],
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
                    setReceiptStatus('Cutter test slip sent over USB Serial.'),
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
                      err instanceof Error ? err.message : 'QZ print failed.',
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
      </details>
      <details>
        <summary>{t('grants')}</summary>
        {roles.map((role) => (
          <fieldset key={role}>
            <legend>{t(role)}</legend>
            <div className="fields">
              {v.actions
                .filter(
                  (k) => !['settings', 'openReturn', 'writeOff'].includes(k),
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
      </details>
      <button className="primary">{t('save')}</button>
    </form>
  );
}
