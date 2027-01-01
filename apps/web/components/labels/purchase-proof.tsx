import {
  blankProduct,
  type Job,
  LabelView,
  layout,
  type Profile,
  PROFILE_SHOW_FIELD_KEYS,
  validateLabelBitmapJob,
  validateLabelPrint,
} from '@mba/labels';
import { useLocale, useTranslations } from 'next-intl';
import { useState } from 'react';

import { QueueAlignment } from './batch-tools';
import type { checkRow, Row } from './model';

type Props = {
  lines: Row[];
  checks: ReturnType<typeof checkRow>[];
  shop: string;
  counter: string;
  saved: Profile;
  save?: (p: Profile) => void;
  settings?: () => void;
};

// This is a layout sample only. Real SKU, code and cost markings come from
// the saved purchase and are checked again when claiming a print job.
export function PurchaseProof({
  lines,
  checks,
  shop,
  counter,
  saved,
  save,
  settings,
}: Props) {
  const hi = useLocale() === 'hi',
    t = useTranslations('labels');
  const bi = (en: string, h: string) => (hi ? h : en);
  const [selected, pick] = useState(0),
    [changes, set] = useState<Profile>();
  const draft = changes ?? saved;
  const index = Math.min(selected, lines.length - 1),
    line = lines[index],
    check = checks[index],
    r = check?.result;
  const cfg = layout(shop, draft);
  const fields = {
    item: t('name'),
    style: t('article'),
    color: t('colour'),
    rate: bi('Price', 'दाम'),
    qty: t('pack'),
    line: t('sr'),
    code: bi('SKU', 'SKU'),
    shop: bi('Shop', 'दुकान'),
  };
  const active = PROFILE_SHOW_FIELD_KEYS.filter((k) => cfg.show[k]);
  const changed = !!changes;
  const jobs: Job[] = [];
  if (r && !check?.bad.size && r.stickers) {
    const p = {
      ...blankProduct(),
      id: '00000000-0000-7000-8000-000000000001',
      item: r.name,
      style: r.article,
      color: r.colour,
      type: 'PCS',
      rate: r.rate,
      code: cfg.symbology === 'ean13' ? '8901234567890' : '000000000000',
      pack: r.pack,
    };
    const odd =
      r.stickers === Math.ceil(r.pieces / r.pack) ? r.pieces % r.pack : 0;
    for (const qtyOnLabel of [r.stickers > Number(!!odd) ? r.pack : 0, odd]) {
      if (qtyOnLabel)
        jobs.push({ p, qtyOnLabel, copies: 1, line: r.sr || index + 1 });
    }
  }
  let problem = '';
  if (jobs.length) {
    try {
      validateLabelPrint(cfg, jobs);
      if (cfg.transport !== 'browser') validateLabelBitmapJob(cfg, jobs);
    } catch {
      problem = bi(
        'Check the paper size, margins and code format in printer settings.',
        'प्रिंटर सेटिंग में माप, मार्जिन और कोड जाँचें।',
      );
    }
  }
  return (
    <section className="purchase-proof">
      <div className="flexLine">
        <select
          aria-label={bi('Preview row', 'लेबल पंक्ति')}
          value={index}
          onChange={(e) => pick(Number(e.target.value))}
        >
          {lines.map((l, i) => (
            <option key={i} value={i}>
              {i + 1} · {l.article || l.name || '—'}
            </option>
          ))}
        </select>
        <strong>
          {counter} · {cfg.symbology?.toUpperCase()} · {cfg.w} × {cfg.h} mm ·{' '}
          {cfg.dpi} DPI
        </strong>
        {settings && (
          <button type="button" onClick={settings}>
            {bi('Printer settings', 'प्रिंटर सेटिंग')}
          </button>
        )}
      </div>
      {save && (
        <div className="flexLine">
          {PROFILE_SHOW_FIELD_KEYS.map((k) =>
            !(k in fields) ? null : (
              <button
                type="button"
                key={k}
                aria-pressed={!!cfg.show[k]}
                onClick={() => {
                  const enabled = PROFILE_SHOW_FIELD_KEYS.filter((f) =>
                    f === k ? !active.includes(f) : active.includes(f),
                  );
                  set({
                    ...draft,
                    showFields: enabled,
                    showShop: enabled.includes('shop'),
                  });
                }}
              >
                {fields[k as keyof typeof fields]}
              </button>
            ),
          )}
        </div>
      )}
      {problem ? (
        <p role="alert">{problem}</p>
      ) : jobs.length ? (
        <>
          <div className="proof">
            {jobs.map((job) => (
              <div key={job.qtyOnLabel}>
                <LabelView {...job} cfg={cfg} />
                <b>
                  {job.qtyOnLabel} {t('pieces')}
                </b>
              </div>
            ))}
          </div>
          <small>
            {bi(
              'Layout sample. Scan the actual test print after saving.',
              'डिज़ाइन का नमूना। सहेजने के बाद असली टेस्ट लेबल स्कैन करें।',
            )}
          </small>
        </>
      ) : (
        <p>
          {r?.stickers === 0
            ? bi('This row skips printing.', 'यह पंक्ति नहीं छपेगी।')
            : bi(
                'Finish the highlighted cells on this row to see a sample.',
                'नमूना देखने के लिए चिह्नित खाने भरें।',
              )}
        </p>
      )}
      {changed && save ? (
        <div className="flexLine">
          <button type="button" onClick={() => set(undefined)}>
            {bi('Discard preview', 'पूर्वावलोकन हटाएँ')}
          </button>
          <button
            type="button"
            disabled={!!problem || !jobs.length || !active.length}
            onClick={() => save(draft)}
          >
            {bi('Save fields for ', 'फ़ील्ड सहेजें · ')}
            {counter}
          </button>
        </div>
      ) : save && jobs.length > 0 && line ? (
        <QueueAlignment
          key={index}
          showProof={false}
          saved={saved}
          shop={shop}
          save={save}
          job={{
            id: 'sample',
            state: 'ready',
            version: 0,
            total: jobs.length,
            confirmed: 0,
            sent: 0,
            snapshot: jobs,
          }}
        />
      ) : null}
    </section>
  );
}
