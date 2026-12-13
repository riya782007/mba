import type { BillingView, DocumentRow } from '@mba/billing';
import { useTranslations } from 'next-intl';

import { decimal, rupees } from './common';

function words(n: number): string {
  const units =
    'zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen'.split(
      ' ',
    );
  const tens =
    '- - twenty thirty forty fifty sixty seventy eighty ninety'.split(' ');
  if (n < 20) return units[n] ?? '';
  for (const [k, name] of [
    [10000000, 'crore'],
    [100000, 'lakh'],
    [1000, 'thousand'],
    [100, 'hundred'],
    [10, ''],
  ] as const) {
    if (n >= k)
      return (
        (k === 10
          ? tens[Math.floor(n / k)]
          : words(Math.floor(n / k)) + ' ' + name) +
        (n % k ? ' ' + words(n % k) : '')
      );
  }
  return '';
}
export function Paper({
  d,
  v,
  packing,
  size,
  duplicate,
}: {
  d: DocumentRow;
  v: BillingView;
  packing: boolean;
  size: string;
  duplicate: boolean;
}) {
  const t = useTranslations('pos'),
    a = d.snapshot,
    b = a.buyer,
    s = a.seller,
    c = a.totals;
  const groups = new Map<string, number[]>();
  const taxed = a.tax !== 'none' && d.kind !== 'order';
  const thermal = size.endsWith('mm');
  const source = v.documents.find((x) => x.id === d.source);
  const entries = v.entries.filter(
    (e) =>
      e.bill === d.id &&
      ['receipt', 'apply', 'transfer', 'refund'].includes(e.kind),
  );
  return (
    <section
      className={'paper box' + (thermal ? ' thermal' : '')}
      style={{ maxWidth: thermal ? size : undefined }}
    >
      <style>
        {'@media print { @page { size: ' +
          (thermal ? 'auto' : size) +
          '; margin: ' +
          (thermal ? '0' : '10mm') +
          ' } }'}
      </style>
      <div className="bar">
        <h1>{s.name}</h1>
        <b>
          {t(packing ? 'pack' : d.kind)}{' '}
          {duplicate && !packing && t('duplicate')}
        </b>
      </div>
      <p>
        {s.address} {s.phone} {taxed && 'GSTIN ' + s.gstin}
      </p>
      <div className="pair">
        <b>
          {d.number} · {t(d.state)}
        </b>
        <span>
          {new Date(d.date).toLocaleString('en-IN', {
            timeZone: 'Asia/Kolkata',
          })}
        </span>
      </div>
      {source && (
        <p>
          {t('source')} · {source.number}
        </p>
      )}
      <p>
        <b>{b?.name ?? t('walk')}</b> {b?.address} {b?.phone} {b?.gstin}
      </p>
      {taxed && (
        <p>
          {t('place')} · {a.place || b?.state} · {t('reverse')}
        </p>
      )}
      <p>
        {a.counter} · {a.salesperson} {a.mode && t(a.mode)}
      </p>
      {d.reason && <p>{d.reason}</p>}
      {d.dispatch && (
        <p>
          {d.dispatch.carrier} · {d.dispatch.tracking} ·{' '}
          {t(d.dispatch.delivered ? 'delivered' : 'dispatch')}
        </p>
      )}
      {a.lines.map((l, i) => {
        const line = c.lines[i];
        if (!line) return null;
        const key = l.hsn + ' · ' + decimal(l.bps) + '%';
        const sums = groups.get(key) ?? [];
        groups.set(
          key,
          [line.base, line.cgst, line.sgst, line.igst].map(
            (n, j) => n + (sums[j] ?? 0),
          ),
        );
        return (
          <div key={i} className="pair">
            <span>
              <b>
                {packing ? '☐ ' : ''}
                {i + 1}. {l.name}
              </b>{' '}
              · {l.article} · {l.colour}
              <small>
                {l.sku} · {l.location}
                {taxed && !packing ? ' · ' + key : ''}
                {!packing && (l.off || l.discount || a.discount)
                  ? ' · ' +
                    (l.off
                      ? t('off') + ' ' + rupees(l.off)
                      : t('discount') + ' ' + decimal(l.discount ?? a.discount))
                  : ''}
              </small>
            </span>
            <span>
              {l.pieces} {packing ? t('pieces') : ' × ' + rupees(l.rate)}
            </span>
            {!packing && <strong>{rupees(line.net)}</strong>}
          </div>
        );
      })}
      {!packing && (
        <>
          <div className="pair">
            <span>
              {a.lines.reduce((sum, l) => sum + l.pieces, 0)} {t('pieces')} ·{' '}
              {t('subtotal')}
            </span>
            <strong>{rupees(c.subtotal)}</strong>
          </div>
          {(['fixed', 'packing', 'courier', 'adjustment', 'tcs'] as const)
            .filter((k) => a[k])
            .map((k) => (
              <div className="pair" key={k}>
                <span>{t(k)}</span>
                <b>{rupees(k === 'fixed' ? -a[k] : a[k])}</b>
              </div>
            ))}
          {taxed && (
            <table>
              <thead>
                <tr>
                  {['hsn', 'base', 'cgst', 'sgst', 'igst'].map((k) => (
                    <th key={k}>{t(k)}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {[...groups].map(([hsn, values]) => (
                  <tr key={hsn}>
                    <td>{hsn}</td>
                    {values.map((n, i) => (
                      <td key={i}>{rupees(n)}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          <div className="pair">
            <span>{t('round')}</span>
            <span>{rupees(c.round)}</span>
          </div>
          <div className="grand">
            <span>{t('total')}</span>
            <strong>{rupees(d.total)}</strong>
          </div>
          <p lang="en">
            INR {words(Math.floor(d.total / 100))}
            {d.total % 100
              ? ' and ' + words(d.total % 100) + ' paise'
              : ''}{' '}
            only
          </p>
          {entries.map((e) => (
            <div className="pair" key={e.id}>
              <span>
                {t(e.kind)} · {e.account}
              </span>
              <b>{rupees(Math.abs(e.amount))}</b>
            </div>
          ))}
          {d.state === 'final' && ['cash', 'gst'].includes(d.kind) && (
            <div className="pair">
              <span>{t('due')}</span>
              <b>{rupees(d.due)}</b>
            </div>
          )}
          <p>{t('terms')}</p>
        </>
      )}
    </section>
  );
}
