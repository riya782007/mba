import type { BillingView } from '@mba/billing';
import type { BillingSettings } from '@mba/contracts';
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
export function Settings({ v, run }: { v: BillingView; run: Run }) {
  const t = useTranslations('pos'),
    c = v.config;
  const [methods, edit] = useState(c.methods),
    [aliases, map] = useState(c.aliases),
    [prices, price] = useState(c.prices),
    [taxes, tax] = useState(c.taxes);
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
