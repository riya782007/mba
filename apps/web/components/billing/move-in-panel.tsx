import { useTranslations } from 'next-intl';
import { useState } from 'react';

import { parseCsvRows } from '../catalogue/migration';
import { type Run, rupees } from './common';
import { partyColumns, type PartyRow, partyRows } from './move-in';

/**
 * Billing settings > Move in: a party list from Vyapar, Busy or Tally, and
 * the next bill numbers so numbering carries on from the old software. The
 * inputs carry no names, so the settings form never sends them.
 */
export function MoveIn({ run }: { run: Run }) {
  const t = useTranslations('pos');
  const [file, setFile] = useState(''),
    [rows, setRows] = useState<string[][]>([]),
    [fallback, setFallback] = useState<PartyRow['type']>('customer'),
    [done, setDone] = useState(''),
    [counter, setCounter] = useState('Main'),
    [next, setNext] = useState<Record<string, string>>({});
  const [head = [], ...body] = rows;
  const columns = partyColumns(head);
  const { parties, problems } = partyRows(body, columns, fallback);
  const customers = parties.filter((p) => p.type === 'customer').length;
  return (
    <>
      <fieldset className="box" data-draft>
        <legend>{t('moveParties')}</legend>
        <p>{t('movePartiesHint')}</p>
        <label>
          {t('moveFile')}
          <input
            type="file"
            accept=".csv,.txt,.tsv,text/csv,text/plain"
            onChange={async (e) => {
              const f = e.target.files?.[0];
              setDone('');
              setFile(f?.name ?? '');
              setRows(f ? parseCsvRows(await f.text()).slice(0, 5001) : []);
            }}
          />
        </label>
        {file && columns.name < 0 && <p role="alert">{t('moveNoName')}</p>}
        {file && columns.name >= 0 && (
          <>
            {columns.type < 0 && (
              <label>
                {t('moveType')}
                <select
                  value={fallback}
                  onChange={(e) =>
                    setFallback(e.target.value as PartyRow['type'])
                  }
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
                problems,
              })}
            </p>
            <table>
              <thead>
                <tr>
                  <th>{t('name')}</th>
                  <th>{t('customerCode')}</th>
                  <th>{t('moveType')}</th>
                  <th>{t('moveOpening')}</th>
                </tr>
              </thead>
              <tbody>
                {parties.slice(0, 5).map((p, i) => (
                  <tr key={i}>
                    <td>{p.name}</td>
                    <td>{p.code}</td>
                    <td>
                      {t(p.type === 'customer' ? 'customer' : 'moveSupplier')}
                    </td>
                    <td>{rupees(p.opening)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <small>{t('moveSupplierBalance')}</small>
            <button
              type="button"
              disabled={!parties.length}
              onClick={async () => {
                for (let i = 0; i < parties.length; i += 1000)
                  await run({
                    action: 'importParties',
                    rows: parties.slice(i, i + 1000),
                  });
                setDone(t('moveDone'));
              }}
            >
              {t('moveImport', { count: parties.length })}
            </button>
            {done && <p role="status">{done}</p>}
          </>
        )}
      </fieldset>
      <fieldset className="box" data-draft>
        <legend>{t('moveNumbers')}</legend>
        <p>{t('moveNumbersHint')}</p>
        <label>
          {t('counter')}
          <input
            value={counter}
            maxLength={24}
            onChange={(e) => setCounter(e.target.value)}
          />
        </label>
        {(['gst', 'cash', 'estimate'] as const).map((kind) => (
          <div className="fields" key={kind}>
            <label>
              {t('moveNext', { kind: t(kind) })}
              <input
                type="number"
                min={2}
                max={999999}
                value={next[kind] ?? ''}
                onChange={(e) => setNext({ ...next, [kind]: e.target.value })}
              />
            </label>
            <button
              type="button"
              disabled={
                !(Number(next[kind]) >= 2 && Number(next[kind]) <= 999999) ||
                !/^[\p{L}\p{N} _-]{1,24}$/u.test(counter)
              }
              onClick={() =>
                void run(
                  {
                    action: 'seriesStart',
                    kind,
                    counter,
                    next: Math.round(Number(next[kind])),
                  },
                  () => setNext({ ...next, [kind]: '' }),
                )
              }
            >
              {t('moveSetNext')}
            </button>
          </div>
        ))}
      </fieldset>
    </>
  );
}
