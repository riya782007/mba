import { useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';

import { accountRequest } from '../account/client';
import { Field, field, type Props, readFile, type Result } from './common';

export function Import({ run }: Props) {
  const t = useTranslations('catalogue');
  const [preview, show] = useState<Result>();
  return (
    <form
      className="box"
      onChange={() => show(undefined)}
      onSubmit={async (e) => {
        e.preventDefault();
        const f = new FormData(e.currentTarget);
        const file = f.get('file');
        const upload = file instanceof File && file.size > 0;
        const excel = upload && file.name.toLowerCase().endsWith('.xlsx');
        await run(
          {
            action: 'import',
            mode: field(f, 'mode'),
            reason: field(f, 'reason'),
            data: upload
              ? excel
                ? await readFile(file)
                : await file.text()
              : field(f, 'paste'),
            format: excel ? 'xlsx' : 'csv',
            token: preview?.token,
          },
          (r) => show(r.token ? r : undefined),
        );
      }}
    >
      <h2>{t('import')}</h2>
      <p>{t('counts')}</p>
      <div className="fields">
        <label>
          {t('action')}
          <select name="mode">
            <option value="count">{t('count')}</option>
            <option value="opening">{t('opening')}</option>
          </select>
        </label>
        <Field name="reason" />
      </div>
      <label>
        {t('file')}
        <input name="file" type="file" accept=".csv,.xlsx" />
      </label>
      <a
        download="count.csv"
        href="data:text/csv;charset=utf-8,sku%2Crack%2Cpieces%0A"
      >
        {t('template')}
      </a>
      <label>
        {t('paste')}
        <textarea
          rows={4}
          name="paste"
          placeholder={'sku,rack,pieces\nABC1,A1,20'}
        />
      </label>
      {preview && (
        <table>
          <thead>
            <tr>
              {['sku', 'rack', 'physical', 'held', 'delta'].map((k) => (
                <th key={k}>{t(k)}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {preview.rows.map((r, i) => (
              <tr key={i}>
                <td>{r.sku}</td>
                <td>{r.rack}</td>
                <td>{r.pieces}</td>
                <td>{r.held}</td>
                <td>{r.delta}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <button className="primary">{t(preview ? 'confirm' : 'preview')}</button>
    </form>
  );
}
type Movement = {
  seq: number;
  date: string;
  sku: string;
  kind: string;
  delta: number;
  balance: number;
  available: number;
  code: string;
  reason?: string;
  source: string;
};
function download(rows: Movement[]) {
  const data = [
    'date,sku,rack,kind,delta,available,balance,source',
    ...rows.map((r) =>
      [r.date, r.sku, r.code, r.kind, r.delta, r.available, r.balance, r.source]
        .map((v) =>
          typeof v === 'number'
            ? v
            : '"' +
              String(v)
                .replace(/^[=+@-]/, "'$&")
                .replaceAll('"', '""') +
              '"',
        )
        .join(','),
    ),
  ];
  const link = document.createElement('a');
  link.download = 'movements.csv';
  link.href = URL.createObjectURL(
    new Blob([data.join('\n')], { type: 'text/csv' }),
  );
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}
export function Ledger({
  url,
  v,
  product,
}: {
  url: string;
  v: Props['v'];
  product?: string;
}) {
  const t = useTranslations('catalogue');
  const [filter, apply] = useState<Record<string, unknown>>({}),
    [rows, show] = useState<Movement[]>(),
    [error, setError] = useState(false);
  useEffect(() => {
    let active = true;
    show(undefined);
    setError(false);
    void accountRequest(url, 'POST', { action: 'ledger', product, ...filter })
      .then((result) => {
        if (active) show((result as { rows: Movement[] }).rows);
      })
      .catch(() => {
        if (active) setError(true);
      });
    return () => {
      active = false;
    };
  }, [filter, product, url]);
  return (
    <section className="box">
      <h2>{t('history')}</h2>
      <form
        className="fields"
        onSubmit={(e) => {
          e.preventDefault();
          const f = new FormData(e.currentTarget);
          apply(
            Object.fromEntries([...f.entries()].filter(([, value]) => !!value)),
          );
        }}
      >
        <label>
          {t('kind')}
          <select name="kind">
            <option value="">{t('all')}</option>
            {[
              'opening',
              'purchase',
              'sale',
              'reserve',
              'release',
              'return',
              'supplier_return',
              'adjust',
              'correction',
              'move',
              'cancel',
            ].map((k) => (
              <option key={k} value={k}>
                {t(k)}
              </option>
            ))}
          </select>
        </label>
        <label>
          {t('rack')}
          <select name="rack">
            <option value="">{t('all')}</option>
            {v.racks.map((r) => (
              <option key={r.id} value={r.id}>
                {r.code}
              </option>
            ))}
          </select>
        </label>
        <Field name="from" type="date" optional />
        <Field name="to" type="date" optional />
        <button>{t('filter')}</button>
      </form>
      {error ? (
        <p role="alert">{t('error')}</p>
      ) : !rows ? (
        <p>{t('loading')}</p>
      ) : !rows.length ? (
        <p className="empty">{t('empty')}</p>
      ) : (
        <>
          {rows.map((r) => (
            <div className="movement" key={r.seq}>
              <div>
                <b>{t(r.kind)}</b> · {r.sku} · {r.code}
                <p>
                  {new Date(r.date).toLocaleString('en-IN', {
                    timeZone: 'Asia/Kolkata',
                  })}{' '}
                  · {r.reason ?? r.source.slice(0, 8)}
                </p>
              </div>
              <strong>
                {r.delta > 0 ? '+' : ''}
                {r.delta}
              </strong>
              <div>
                {t('rack')} · {r.available}
                <p>
                  {t('balance')} · {r.balance}
                </p>
              </div>
            </div>
          ))}
          <div className="bar">
            {rows.length === 50 && (
              <button
                onClick={() => apply({ ...filter, before: rows.at(-1)?.seq })}
              >
                {t('next')}
              </button>
            )}
            {v.actions.includes('export') && (
              <button
                onClick={async () => {
                  try {
                    const all: Movement[] = [];
                    let before;
                    do {
                      const page = (await accountRequest(url, 'POST', {
                        ...filter,
                        action: 'ledger',
                        product,
                        export: true,
                        before,
                      })) as { rows: Movement[] };
                      all.push(...page.rows);
                      before =
                        page.rows.length === 5000
                          ? page.rows.at(-1)?.seq
                          : undefined;
                    } while (before);
                    download(all);
                  } catch {
                    setError(true);
                  }
                }}
              >
                {t('export')}
              </button>
            )}
          </div>
        </>
      )}
    </section>
  );
}
