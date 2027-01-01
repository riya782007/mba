import {
  expandJobs,
  type LabelCfg,
  LabelView,
  layout,
  numericDigits,
  type Profile,
  profile,
  purchasePrintRows,
  validateLabelBitmapJob,
  validateLabelPrint,
} from '@mba/labels';
import { useLocale, useTranslations } from 'next-intl';
import { useState } from 'react';

import type { Batch } from './model';

export function BatchProof({ job, cfg }: { job: Batch; cfg: LabelCfg }) {
  const hi = useLocale() === 'hi',
    t = useTranslations('labels');
  const cartons = job.snapshot[0]?.tag?.startsWith('CARTON|');
  const [from, show] = useState(job.state !== 'done' ? job.confirmed : 0);
  const page = expandJobs(job.snapshot).slice(from, from + 3);
  return (
    <div className="batch-proof">
      <div className="proof-heading">
        <span>{t('preview')}</span>
        {(cartons || job.total > 1) && (
          <>
            <strong aria-live="polite">
              {cartons ? (hi ? 'कार्टन' : 'Cartons') : hi ? 'स्टिकर' : 'Stickers'}{' '}
              {cartons ? page[0]?.line : from + 1} –{' '}
              {cartons ? page.at(-1)?.line : from + page.length}
            </strong>
            {job.total > 3 && (
              <>
                <button
                  type="button"
                  disabled={from === 0}
                  aria-label={
                    cartons
                      ? hi
                        ? 'पिछले कार्टन'
                        : 'Previous cartons'
                      : hi
                        ? 'पिछले स्टिकर'
                        : 'Previous stickers'
                  }
                  onClick={() => show(Math.max(0, from - 3))}
                >
                  ←
                </button>
                <button
                  type="button"
                  disabled={from + 3 >= job.total}
                  aria-label={
                    cartons
                      ? hi
                        ? 'अगले कार्टन'
                        : 'Next cartons'
                      : hi
                        ? 'अगले स्टिकर'
                        : 'Next stickers'
                  }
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
            labelIndex={from + i}
            sourceQr={j.tag ?? j.sourceQr}
          />
        ))}
      </div>
    </div>
  );
}

export function Reprint({
  job,
  tags,
  onQueue,
}: {
  job: Batch;
  tags?: number;
  onQueue: (recovered?: number, rowStart?: number) => void;
}) {
  const hi = useLocale() === 'hi',
    t = useTranslations('labels');
  const [count, edit] = useState('');
  const groups = job.state === 'done' ? purchasePrintRows(job.snapshot) : [];
  const [part, choose] = useState('');
  const chosen = groups.find((g) => String(g.first) === part);
  const stopped = job.state === 'stopped',
    pending = stopped ? job.sent - job.confirmed : 0;
  const valid =
    !pending || (/^\d{1,4}$/.test(count) && Number(count) <= pending);
  const left = stopped ? job.total - job.confirmed - Number(count) : job.total;
  return (
    <div className="recover-batch">
      {groups.length > 1 && (
        <label>
          {hi ? 'फिर छापने के लिए पंक्ति' : 'Reprint from saved bill'}
          <select value={part} onChange={(e) => choose(e.target.value)}>
            <option value="">{hi ? 'सभी पंक्तियाँ' : 'All rows'}</option>
            {groups.map((g) => (
              <option key={g.first} value={g.first}>
                {g.runs[0]?.line} · {g.runs[0]?.p.style || g.runs[0]?.p.item}{' '}
                {g.runs[0]?.p.color} · {g.copies}
              </option>
            ))}
          </select>
        </label>
      )}
      {pending > 0 && (
        <label>
          {hi
            ? 'रुकी पंक्ति जाँचें। शुरुआत से कितने सही निकले?'
            : 'Check the stopped run. How many printed correctly from the start?'}
          <span>
            {job.confirmed + 1}–{job.sent} ·{' '}
            {tags === undefined
              ? hi
                ? 'पूरे सेट (एक टैग हो तो सही स्टिकर)'
                : 'Complete sets from the stopped run (one tag per set for single labels)'
              : tags > 1
                ? hi
                  ? `${tags} वाले पूरे सेट`
                  : `Complete sets of ${tags}`
                : hi
                  ? 'सही स्टिकर'
                  : 'Usable stickers'}{' '}
            (0–{pending})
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
          onClick={() =>
            onQueue(pending ? Number(count) : undefined, chosen?.first)
          }
        >
          {chosen
            ? (hi ? 'केवल यह पंक्ति' : 'Reprint row') + ' (' + chosen.copies + ')'
            : stopped && (pending || job.confirmed)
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

// Keep draft adjustments separate so a click on Print always uses the saved
// profile. A saved change invalidates verification on the counter.
export function QueueAlignment({
  showProof = true,
  job,
  saved,
  shop,
  save,
}: {
  showProof?: boolean;
  job: Batch;
  saved: Profile;
  shop: string;
  save: (draft: Profile) => void;
}) {
  const hi = useLocale() === 'hi';
  const [draft, set] = useState(saved);
  const cfg = layout(shop, draft);
  const bi = (en: string, h: string) => (hi ? h : en);
  let warning = '';
  try {
    profile.parse(draft);
    validateLabelPrint(cfg, job.snapshot);
    if (cfg.transport !== 'browser') validateLabelBitmapJob(cfg, job.snapshot);
  } catch {
    warning = bi(
      'This position may clip the sticker. Undo the shift or check the media size.',
      'स्टिकर कट सकता है। बदलाव वापस लें या पेपर का माप जाँचें।',
    );
  }
  const changed =
    draft.offX !== saved.offX ||
    draft.offY !== saved.offY ||
    draft.density !== saved.density;
  return (
    <details className="queue-tune">
      <summary>
        {bi('Adjust alignment', 'प्रिंट ठीक करें')} · {cfg.cols} × {cfg.w} mm
      </summary>
      <p>
        {bi(
          'Move the print towards the centre. If the shift grows down the roll, check the gap and sensor in Printer setup.',
          'प्रिंट को बीच में लाएँ। हर पंक्ति में अंतर बढ़े तो प्रिंटर सेटअप में गैप और सेंसर जाँचें।',
        )}
      </p>
      <div className="flexLine">
        {(['offX', 'offY'] as const).map((axis, i) => (
          <div className="flexLine" key={axis}>
            <button
              type="button"
              aria-label={
                i
                  ? bi('Up 0.5 mm', 'ऊपर 0.5 mm')
                  : bi('Left 0.5 mm', 'बाएँ 0.5 mm')
              }
              onClick={() => set({ ...draft, [axis]: draft[axis] - 0.5 })}
            >
              {i ? '↑' : '←'}
            </button>
            <output>
              {i ? 'Y' : 'X'} {+draft[axis].toFixed(2)} mm
            </output>
            <button
              type="button"
              aria-label={
                i
                  ? bi('Down 0.5 mm', 'नीचे 0.5 mm')
                  : bi('Right 0.5 mm', 'दाएँ 0.5 mm')
              }
              onClick={() => set({ ...draft, [axis]: draft[axis] + 0.5 })}
            >
              {i ? '↓' : '→'}
            </button>
          </div>
        ))}
        {cfg.transport !== 'browser' && cfg.protocol !== 'prn' && (
          <label>
            {bi('Darkness', 'गहराई')} {draft.density}
            <input
              value={draft.density}
              type="range"
              min={0}
              max={15}
              onChange={(e) =>
                set({ ...draft, density: Number(e.target.value) })
              }
            />
          </label>
        )}
      </div>
      {warning ? (
        <p role="alert">{warning}</p>
      ) : (
        showProof && <BatchProof job={job} cfg={cfg} />
      )}
      <div className="flexLine">
        <button type="button" disabled={!changed} onClick={() => set(saved)}>
          {bi('Undo adjustments', 'बदलाव वापस लें')}
        </button>
        <button
          type="button"
          disabled={!changed || !!warning}
          onClick={() => save(draft)}
        >
          {bi('Save for this counter', 'इस काउंटर के लिए सहेजें')}
        </button>
        {changed && (
          <small>
            {bi(
              'Save before printing. Check the first row again.',
              'प्रिंट से पहले सहेजें। पहली पंक्ति फिर जाँचें।',
            )}
          </small>
        )}
      </div>
    </details>
  );
}
