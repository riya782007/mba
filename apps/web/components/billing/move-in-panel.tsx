import { useTranslations } from 'next-intl';
import { useMemo, useRef, useState } from 'react';

import { parseCsvRows } from '../catalogue/migration';
import { type Run, rupees } from './common';
import { partyColumns, type PartyRow, partyRows } from './move-in';

export function MoveIn({ run, pakka }: { run: Run; pakka: boolean }) {
  const t = useTranslations('pos');
  const request = useRef(0);
  const [file, setFile] = useState(''),
    [rows, setRows] = useState<string[][]>([]),
    [fallback, setFallback] = useState<PartyRow['type']>('customer'),
    [done, setDone] = useState(''),
    [error, setError] = useState(''),
    [reading, read] = useState(false),
    [sending, send] = useState(false),
    [progress, update] = useState(''),
    [counter, setCounter] = useState('Main'),
    [next, setNext] = useState<Record<string, string>>({}),
    [series, setSeries] = useState('');
  const { columns, parties, rejected, problems } = useMemo(() => {
    const [head = [], ...body] = rows;
    const columns = partyColumns(head);
    return { columns, ...partyRows(body, columns, fallback) };
  }, [rows, fallback]);
  const customers = parties.filter((p) => p.type === 'customer').length;
  const amount = parties.reduce((sum, p) => sum + p.opening, 0);
  const loadFile = async (f?: File) => {
    const id = ++request.current;
    setDone('');
    setError('');
    setRows([]);
    setFile(f?.name ?? '');
    update('');
    read(false);
    if (!f) return;
    if (f.size > 5 * 1024 * 1024) {
      setError(t('fileLimit'));
      return;
    }
    read(true);
    try {
      const contents = await f.text();
      if (request.current !== id) return;
      const csv = parseCsvRows(contents);
      if (csv.length > 5001) {
        setError(t('fileLimit'));
        return;
      }
      if (
        csv.length < 2 ||
        contents.includes('\uFFFD') ||
        contents.includes('\u0000') ||
        csv.some((row) => row.length !== csv[0]?.length)
      ) {
        setError(t('fileInvalid'));
        return;
      }
      setRows(csv);
    } catch {
      if (request.current === id) setError(t('fileInvalid'));
    } finally {
      if (request.current === id) read(false);
    }
  };
  const save = async () => {
    if (!parties.length || sending || done || problems) return;
    send(true);
    setError('');
    let saved = 0,
      skipped = 0,
      codes = 0;
    try {
      for (let i = 0; i < parties.length; i += 100) {
        const batch = parties.slice(i, i + 100);
        let confirmed = false;
        await run(
          { action: 'importParties', rows: batch },
          (_id, _view, result) => {
            const added = (result.customers ?? 0) + (result.suppliers ?? 0);
            if (added + (result.skipped ?? 0) !== batch.length) return;
            saved += added;
            skipped += result.skipped ?? 0;
            codes += result.droppedCodes ?? 0;
            confirmed = true;
          },
        );
        if (!confirmed) {
          setError(t('moveStopped', { count: i }));
          return;
        }
        update(
          t('batchProgress', { count: saved + skipped, total: parties.length }),
        );
      }
      setDone(t('moveDone', { saved, skipped, codes }));
    } finally {
      send(false);
      update('');
    }
  };
  return (
    <div className="move-grid" data-draft>
      <fieldset disabled={sending} className="move-panel">
        <legend>{t('moveParties')}</legend>
        <p>{t('movePartiesHint')}</p>
        <label className="csv-pick">
          {t('moveFile')}
          <input
            type="file"
            accept=".csv,.txt,.tsv,text/csv,text/plain"
            onChange={(e) => void loadFile(e.target.files?.[0])}
          />
        </label>
        {reading && <p role="status">{t('working')}</p>}
        {file &&
          rows.length > 0 &&
          (columns.name < 0 ? (
            <p role="alert">{t('moveNoName')}</p>
          ) : (
            <>
              {columns.type < 0 && (
                <label>
                  {t('moveType')}
                  <select
                    value={fallback}
                    disabled={!!done}
                    onChange={(e) => {
                      setFallback(e.target.value as PartyRow['type']);
                      setError('');
                    }}
                  >
                    <option value="customer">{t('moveCustomers')}</option>
                    <option value="supplier">{t('moveSuppliers')}</option>
                  </select>
                </label>
              )}
              <p role="status">
                {t('moveReady', {
                  customers,
                  suppliers: parties.length - customers,
                })}
              </p>
              {!!problems && (
                <p role="alert">
                  {t('moveRejected', {
                    count: problems,
                    rows: rejected.slice(0, 8).join(', '),
                  })}
                </p>
              )}
              {!!parties.length && (
                <>
                  <div className="move-table">
                    <table>
                      <thead>
                        <tr>
                          <th>{t('name')}</th>
                          <th>{t('moveType')}</th>
                          <th>{t('moveOpening')}</th>
                        </tr>
                      </thead>
                      <tbody>
                        {parties.map((p, i) => (
                          <tr key={i}>
                            <td>
                              {p.name}
                              <small>{p.code}</small>
                            </td>
                            <td>
                              {t(
                                p.type === 'customer'
                                  ? 'customer'
                                  : 'moveSupplier',
                              )}
                            </td>
                            <td>
                              {p.type === 'supplier' ? '—' : rupees(p.opening)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  <div className="pair">
                    <span>{t('customerNet')}</span>
                    <strong>{rupees(amount)}</strong>
                  </div>
                </>
              )}
              <small>{t('moveSupplierBalance')}</small>
              {!done && (
                <button
                  type="button"
                  className="primary"
                  disabled={!parties.length || !!problems || sending}
                  onClick={() => void save()}
                >
                  {t('moveImport', { count: parties.length })}
                </button>
              )}
              {(done || progress) && (
                <p className="tax-help" role="status">
                  {done || progress}
                </p>
              )}
            </>
          ))}
        {error && <p role="alert">{error}</p>}
      </fieldset>
      <fieldset className="move-panel" disabled={sending}>
        <legend>{t('moveNumbers')}</legend>
        <p>{t('moveNumbersHint')}</p>
        <label>
          {t('counter')}
          <input
            value={counter}
            maxLength={24}
            onChange={(e) => {
              setCounter(e.target.value);
              setSeries('');
            }}
          />
        </label>
        {(['gst', 'cash', 'estimate'] as const)
          .filter((k) => !pakka || k !== 'estimate')
          .map((kind) => {
            const n = Number(next[kind]);
            return (
              <div className="series-row" key={kind}>
                <label>
                  {t('moveNext', { kind: t(kind) })}
                  <input
                    type="number"
                    min={2}
                    max={999999}
                    value={next[kind] ?? ''}
                    onChange={(e) => {
                      setNext({ ...next, [kind]: e.target.value });
                      setSeries('');
                    }}
                  />
                </label>
                <button
                  type="button"
                  disabled={
                    !Number.isInteger(n) ||
                    n < 2 ||
                    n > 999999 ||
                    !/^\d+$/.test(next[kind] ?? '') ||
                    !/^[\p{L}\p{N} _-]{1,24}$/u.test(counter.trim())
                  }
                  onClick={() => {
                    if (
                      window.confirm(
                        t('seriesConfirm', {
                          kind: t(kind),
                          counter: counter.trim(),
                          n: String(n),
                        }),
                      )
                    )
                      void run(
                        {
                          action: 'seriesStart',
                          kind,
                          counter: counter.trim(),
                          next: n,
                        },
                        (_id, _v, r) => {
                          setNext({ ...next, [kind]: '' });
                          if (r.next)
                            setSeries(
                              t('seriesResult', {
                                kind: t(kind),
                                n: String(r.next),
                              }),
                            );
                        },
                      );
                  }}
                >
                  {t('moveSetNext')}
                </button>
              </div>
            );
          })}
        {series && (
          <p role="status" className="tax-help">
            {series}
          </p>
        )}
      </fieldset>
    </div>
  );
}
