import { type CatalogueSettings } from '@mba/contracts';
import {
  DEFAULT_FORMULA,
  formatPaise as money,
  isValidPriceSet,
  stages,
} from '@mba/pricing';
import { useTranslations } from 'next-intl';
import { useState } from 'react';

import { Amount } from '../billing/common';
import type { Props, Result } from './common';

export function PriceSettings({ v, run }: Props) {
  const t = useTranslations('catalogue');
  const [config, edit] = useState(v.config),
    [preview, show] = useState<Result>(),
    [base, sample] = useState(15000);
  const f = config.formula;
  const change = (values: Partial<CatalogueSettings>) => {
    edit({ ...config, ...values });
    show(undefined);
  };
  const update = (values: Partial<typeof f>) =>
    change({ formula: { ...f, ...values } });
  const figures = (() => {
    try {
      return stages(base, f);
    } catch {
      return null;
    }
  })();
  const numbers = f.useBuildup
    ? ([
        'shippingPct',
        'packingFlat',
        'promotionFlat',
        'resellerPct',
        'customerDiscountPct',
        'mrpPct',
      ] as const)
    : (['wholesaleMarkupPct', 'retailMultiplier', 'mrpMultiplier'] as const);
  const [role, choose] = useState<
    'manager' | 'accountant' | 'member' | 'viewer' | 'admin'
  >('manager');
  const grants = config.grants[role] ?? [];
  return (
    <div className="work price-studio">
      <section>
        <div className="box">
          <div className="bar">
            <h2>{t('formula')}</h2>
            <button onClick={() => update(DEFAULT_FORMULA)}>
              {t('reset')}
            </button>
          </div>
          <div className="seg">
            {['multipliers', 'buildup'].map((m, i) => (
              <button
                key={m}
                aria-pressed={f.useBuildup === !!i}
                onClick={() => update({ useBuildup: !!i })}
              >
                {t(m)}
              </button>
            ))}
          </div>
          <div className="fields">
            {numbers.map((k) =>
              k === 'packingFlat' || k === 'promotionFlat' ? (
                <Amount
                  key={k}
                  name={t(k)}
                  value={f[k]}
                  set={(n) => update({ [k]: n })}
                />
              ) : (
                <label key={k}>
                  {t(k)}
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={Number.isFinite(f[k]) ? f[k] : ''}
                    onChange={(e) => update({ [k]: e.target.valueAsNumber })}
                  />
                </label>
              ),
            )}
          </div>
          <div className="fields">
            <Amount
              name={t('roundToPaise')}
              value={f.roundToPaise}
              set={(n) => update({ roundToPaise: n })}
            />
            {(['retailEnding', 'mrpEnding'] as const).map((k) => (
              <label key={k}>
                <input
                  type="checkbox"
                  checked={f[k]}
                  onChange={() => update({ [k]: !f[k] })}
                />
                {t(k)}
              </label>
            ))}
          </div>
          <p>{t('formulaHelp')}</p>
        </div>
        <details className="box">
          <summary>{t('thresholds')}</summary>
          <div className="fields">
            {(['deadDays', 'lowQty'] as const).map((k) => (
              <label key={k}>
                {t(k)}
                <input
                  type="number"
                  min={k === 'lowQty' ? 0 : 1}
                  value={config[k]}
                  onChange={(e) => change({ [k]: Number(e.target.value) })}
                />
              </label>
            ))}
          </div>
        </details>
        <details className="box">
          <summary>{t('permissions')}</summary>
          <label>
            {t('role')}
            <select
              value={role}
              onChange={(e) => choose(e.target.value as typeof role)}
            >
              {['manager', 'admin', 'accountant', 'member', 'viewer'].map(
                (r) => (
                  <option value={r} key={r}>
                    {t(r)}
                  </option>
                ),
              )}
            </select>
          </label>
          <div className="grantgrid">
            {v.actions
              .filter((a) => !['settings', 'cancel', 'openReturn'].includes(a))
              .map((a) => (
                <label key={a}>
                  <input
                    type="checkbox"
                    checked={grants.includes(a)}
                    onChange={() =>
                      change({
                        grants: {
                          ...config.grants,
                          [role]: grants.includes(a)
                            ? grants.filter((g) => g !== a)
                            : [...grants, a],
                        },
                      })
                    }
                  />
                  {t(a)}
                </label>
              ))}
          </div>
        </details>
      </section>
      <aside className="box">
        <h2>{t('example')}</h2>
        <Amount name={t('base')} value={base} set={sample} />
        {figures && isValidPriceSet(figures.prices) ? (
          <>
            {f.useBuildup &&
              figures.breakdown.map((n, i) => (
                <div className="pair" key={i}>
                  <span>{t(numbers[i] ?? 'mrp')}</span>
                  <span>{money(n)}</span>
                </div>
              ))}
            {Object.entries(figures.prices).map(([k, n]) => (
              <div className="pair result" key={k}>
                <span>{t(k)}</span>
                <strong>{money(n)}</strong>
              </div>
            ))}
            <button
              className="primary"
              onClick={() => run({ action: 'preview', config }, show)}
            >
              {t('preview')}
            </button>
            {preview && (
              <div aria-live="polite">
                <p>
                  {t('affected')} · {preview.count}
                </p>
                {preview.examples.map((e) => (
                  <p key={e.sku}>
                    <b>{e.sku}</b>
                    {e.priorWholesale !== e.afterWholesale && (
                      <span className="pair">
                        {t('wholesaleRate')}{' '}
                        <span>
                          {money(e.priorWholesale ?? NaN)} →{' '}
                          {money(e.afterWholesale ?? NaN)}
                        </span>
                      </span>
                    )}
                    {e.before !== e.pricing.rate && (
                      <span className="pair">
                        {t('retailPrice')}{' '}
                        <span>
                          {money(e.before)} → {money(e.pricing.rate)}
                        </span>
                      </span>
                    )}
                    {e.priorMrp !== e.pricing.mrp && (
                      <span className="pair">
                        {t('mrp')}{' '}
                        <span>
                          {money(e.priorMrp ?? NaN)} → {money(e.pricing.mrp)}
                        </span>
                      </span>
                    )}
                  </p>
                ))}
                {preview.errors.length ? (
                  <p>
                    {t('invalidPrice')} · {preview.errors.join(', ')}
                  </p>
                ) : (
                  <button
                    className="primary"
                    onClick={() =>
                      run(
                        {
                          action: 'settings',
                          config,
                          token: preview.token,
                          version: v.version,
                        },
                        () => show(undefined),
                      )
                    }
                  >
                    {t('confirm')}
                  </button>
                )}
              </div>
            )}
          </>
        ) : (
          <p role="alert">{t('invalidPrice')}</p>
        )}
      </aside>
    </div>
  );
}
