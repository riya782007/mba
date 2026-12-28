import { type LabelCfg, LabelView, numericDigits } from '@mba/labels';
import { useLocale, useTranslations } from 'next-intl';
import { useState } from 'react';

import type { Batch } from './model';

export function BatchProof({ job, cfg }: { job: Batch; cfg: LabelCfg }) {
  const hi = useLocale() === 'hi',
    t = useTranslations('labels');
  const cartons = job.snapshot[0]?.tag?.startsWith('CARTON|');
  const [from, show] = useState(
    cartons && job.state !== 'done' ? job.confirmed : 0,
  );
  const page = job.snapshot.slice(from, from + 3);
  return (
    <div className="batch-proof">
      <div className="proof-heading">
        <span>{t('preview')}</span>
        {cartons && (
          <>
            <strong aria-live="polite">
              {hi ? 'कार्टन' : 'Cartons'} {page[0]?.line} – {page.at(-1)?.line}
            </strong>
            {job.total > 3 && (
              <>
                <button
                  type="button"
                  disabled={from === 0}
                  aria-label={hi ? 'पिछले कार्टन' : 'Previous cartons'}
                  onClick={() => show(Math.max(0, from - 3))}
                >
                  ←
                </button>
                <button
                  type="button"
                  disabled={from + 3 >= job.total}
                  aria-label={hi ? 'अगले कार्टन' : 'Next cartons'}
                  onClick={() => show(from + 3)}
                >
                  →
                </button>
              </>
            )}
          </>
        )}
      </div>
      <div className="proof">
        {page.map((j, i) => (
          <LabelView
            key={from + i}
            cfg={cfg}
            {...j}
            sourceQr={j.tag ?? j.sourceQr}
          />
        ))}
      </div>
    </div>
  );
}

export function Reprint({
  job,
  onQueue,
}: {
  job: Batch;
  onQueue: (recovered?: number) => void;
}) {
  const hi = useLocale() === 'hi',
    t = useTranslations('labels');
  const [count, edit] = useState('');
  const stopped = job.state === 'stopped',
    pending = stopped ? job.sent - job.confirmed : 0;
  const valid =
    !pending || (/^\d{1,4}$/.test(count) && Number(count) <= pending);
  const left = stopped ? job.total - job.confirmed - Number(count) : job.total;
  return (
    <div className="recover-batch">
      {pending > 0 && (
        <label>
          {hi
            ? 'रुकी पंक्ति जाँचें। शुरुआत से कितने सही निकले?'
            : 'Check the stopped run. How many printed correctly from the start?'}
          <span>
            {job.confirmed + 1}–{job.sent} ·{' '}
            {hi ? 'सही स्टिकर' : 'Usable stickers'} (0–{pending})
          </span>
          <input
            inputMode="numeric"
            value={count}
            maxLength={4}
            aria-invalid={!!count && !valid}
            onChange={(e) => edit(numericDigits(e.target.value))}
          />
        </label>
      )}
      {stopped && !pending && !job.confirmed && (
        <small>
          {hi
            ? 'कोई पुष्टि नहीं। पूरा बैच फिर बनेगा।'
            : 'None confirmed. This queues the full batch.'}
        </small>
      )}
      {valid && left === 0 ? (
        <strong role="status">
          {hi ? 'सभी स्टिकर निकल गए।' : 'All stickers accounted for.'}
        </strong>
      ) : (
        <button
          type="button"
          disabled={!valid}
          onClick={() => onQueue(pending ? Number(count) : undefined)}
        >
          {stopped && (pending || job.confirmed)
            ? (hi ? 'बाकी फिर छापें' : 'Reprint remaining') +
              (valid ? ' (' + left + ')' : '')
            : stopped
              ? t('reprint')
              : (hi ? 'सभी फिर छापें' : 'Reprint all') + ' (' + left + ')'}
        </button>
      )}
    </div>
  );
}
