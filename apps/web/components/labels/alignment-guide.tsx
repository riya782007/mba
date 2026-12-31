import {
  alignmentCorrection,
  type Job,
  type LabelCfg,
  layout,
  mediaSize,
  numericDigits,
  PRESETS,
  type Profile,
  profile,
  stickerProof,
} from '@mba/labels';
import { useState } from 'react';

export function AlignmentGuide({
  cfg,
  draft,
  patch,
  locale,
  print,
  sample,
}: {
  cfg: LabelCfg;
  draft: Profile;
  patch: (v: Partial<Profile>) => void;
  locale: string;
  print: () => void;
  sample: Job;
}) {
  const bi = (en: string, hi: string) => (locale === 'hi' ? hi : en);
  const sheet = cfg.mode === 'sheet',
    browser = cfg.transport === 'browser',
    size = mediaSize(cfg);
  const [widthText, setWidthText] = useState(String(draft.rollLimitMm ?? ''));
  const tooNarrow =
    cfg.rollLimitMm !== undefined && size.width > cfg.rollLimitMm + 0.001;
  const preset = PRESETS.find((p) => p.key === draft.preset)?.cfg;
  const [values, set] = useState(['', '', '', '']);
  const [applied, mark] = useState(false);
  const x = sheet && cfg.cols > 1,
    y = sheet && cfg.rows > 1;
  const entered = values.some((v) => v !== '');
  const [dx, dy, extraX, extraY] = values.map((v) =>
    /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(v.trim())
      ? Number(v)
      : v === ''
        ? 0
        : NaN,
  );
  const correction = alignmentCorrection(
    cfg,
    dx ?? 0,
    dy ?? 0,
    x ? (extraX ?? 0) : 0,
    y ? (extraY ?? 0) : 0,
  );
  const candidate = profile.safeParse({ ...draft, ...correction });
  let safe = !!correction && candidate.success;
  if (safe && candidate.success) {
    try {
      stickerProof(layout(cfg.shop, candidate.data), sample);
    } catch {
      safe = false;
    }
  }
  function clear() {
    set(['', '', '', '']);
  }
  return (
    <div className="paper-guide">
      <div className="media-strip">
        <strong>
          {bi('Printer paper', 'प्रिंटर पेपर')} · {size.width} × {size.height} mm
        </strong>
        <span>
          {sheet
            ? cfg.cols + ' × ' + cfg.rows
            : bi('One row per page', 'एक पेज पर एक पंक्ति')}{' '}
          ·{' '}
          {browser
            ? bi('100% · No margins', '100% · मार्जिन बंद')
            : cfg.dpi + ' DPI'}
        </span>
      </div>
      <details>
        <summary id="label-align">
          {bi('Check margins & correct drift', 'मार्जिन जाँचें और खिसकाव सुधारें')}
        </summary>
        {!sheet && (
          <div className="roll-check">
            <label>
              {bi('Usable width (mm, optional)', 'उपयोगी चौड़ाई (मिमी, वैकल्पिक)')}
              <input
                inputMode="decimal"
                value={widthText}
                placeholder={String(size.width)}
                maxLength={6}
                aria-invalid={
                  tooNarrow ||
                  (widthText !== '' && !profile.safeParse(draft).success)
                }
                aria-describedby="roll-help"
                onChange={(e) => {
                  const next = numericDigits(e.target.value)
                    .trim()
                    .replace(',', '.');
                  if (!/^\d{0,3}(?:\.\d{0,2})?$/.test(next)) return;
                  setWidthText(next);
                  patch({
                    rollLimitMm: next === '' ? undefined : Number(next) || 0,
                  });
                }}
              />
            </label>
            <small id="roll-help">
              {bi(
                'Use the smaller of roll width and printer print width.',
                'रोल और प्रिंटर की प्रिंट चौड़ाई में जो कम हो, वह लिखें।',
              )}
            </small>
            {widthText !== '' && (
              <p role="status" data-tone={tooNarrow ? 'warn' : 'ok'}>
                {!draft.rollLimitMm ||
                draft.rollLimitMm < 10 ||
                draft.rollLimitMm > 300
                  ? bi('Enter 10 to 300 mm.', '10 से 300 मिमी भरें।')
                  : tooNarrow
                    ? bi(
                        'Row needs ' +
                          size.width +
                          ' mm. Reduce columns or change paper. Do not shrink the print.',
                        'पंक्ति को ' +
                          size.width +
                          ' मिमी चाहिए। कॉलम घटाएँ या रोल बदलें। प्रिंट छोटा न करें।',
                      )
                    : bi(
                        'Row fits the width. Check both edges on a test print.',
                        'चौड़ाई सही है। टेस्ट प्रिंट में दोनों किनारे जाँचें।',
                      )}
              </p>
            )}
          </div>
        )}
        <ol>
          <li>
            {browser
              ? bi(
                  'Match this paper size in the printer driver. Use actual size, no fit, no headers or footers.',
                  'ड्राइवर में यही पेपर आकार रखें। असली आकार चुनें। पेज पर फ़िट, हेडर और फ़ुटर बंद रखें।',
                )
              : bi(
                  'Check the printer model, print width, DPI and sensor. Run media calibration on the printer before testing.',
                  'मॉडल, प्रिंट चौड़ाई, DPI और सेंसर मिलाएँ। पहले प्रिंटर पर मीडिया कैलिब्रेशन करें।',
                )}
          </li>
          <li>
            {sheet
              ? bi(
                  'Print the grid on plain paper. Hold it behind a fresh sheet against light. Check the first and last crosses.',
                  'सादे कागज़ पर ग्रिड प्रिंट करें। नई शीट के पीछे रोशनी में पहला और आखिरी निशान मिलाएँ।',
                )
              : bi(
                  'Check the first and last sticker in a row. If rows drift or skip, match the gap or black mark and recalibrate the feed.',
                  'पंक्ति का पहला और आखिरी स्टिकर जाँचें। पंक्ति छूटे तो गैप या काला निशान चुनकर फीड फिर सेट करें।',
                )}
          </li>
          <li>
            {bi(
              'If the ruler is scaled, fix the driver first. Test one sticker, scan it and save this counter only after checking the edges.',
              'स्केल गलत हो तो पहले ड्राइवर ठीक करें। एक स्टिकर छापें और स्कैन करें। किनारे जाँचकर काउंटर सेटिंग सहेजें।',
            )}
          </li>
        </ol>
        {browser && (
          <button type="button" onClick={print}>
            {bi('Print alignment grid', 'ग्रिड प्रिंट करें')}
          </button>
        )}
        <p>
          {bi(
            'Enter where the print landed in mm. Right or down is positive. Left or up is negative. Leave unchanged directions blank.',
            'प्रिंट का खिसकाव mm में भरें। दाएँ या नीचे धनात्मक है। बाएँ या ऊपर ऋणात्मक है। बाकी खाली रखें।',
          )}
        </p>
        <div className="adjustments">
          {[
            bi('First label · right + / left −', 'पहला · दाएँ + / बाएँ −'),
            bi('First label · down + / up −', 'पहला · नीचे + / ऊपर −'),
            x && bi('Extra drift at last column', 'अंतिम कॉलम में अतिरिक्त अंतर'),
            y && bi('Extra drift at last row', 'अंतिम पंक्ति में अतिरिक्त अंतर'),
          ].map(
            (label, i) =>
              label && (
                <label key={i}>
                  {label}
                  <input
                    type="text"
                    placeholder="0 mm"
                    value={values[i]}
                    maxLength={7}
                    onChange={(e) => {
                      mark(false);
                      set(
                        values.map((v, index) =>
                          index === i
                            ? numericDigits(e.target.value).replace('−', '-')
                            : v,
                        ),
                      );
                    }}
                  />
                </label>
              ),
          )}
        </div>
        <p role="status">
          {entered && correction && safe
            ? bi('Proposed', 'सुझाव') +
              ' · X ' +
              correction.offX +
              ' · Y ' +
              correction.offY +
              ' mm' +
              (sheet
                ? ' · ' +
                  bi('Gaps', 'अंतर') +
                  ' ' +
                  (correction.customGapX ?? cfg.gapX) +
                  ' × ' +
                  (correction.customGapY ?? cfg.gapY) +
                  ' mm'
                : '')
            : entered
              ? bi(
                  'Cannot apply safely. Check the measurements, sticker size, gaps and sample code.',
                  'सुधार सुरक्षित नहीं है। माप, स्टिकर आकार, अंतर और कोड जाँचें।',
                )
              : applied
                ? bi(
                    'Preview updated. Test again before saving.',
                    'प्रिव्यू बदला। सहेजने से पहले दोबारा जाँचें।',
                  )
                : null}
        </p>
        <div className="guide-buttons">
          <button
            type="button"
            disabled={!entered || !safe}
            onClick={() => {
              if (correction && safe) {
                patch(correction);
                clear();
                mark(true);
              }
            }}
          >
            {bi('Apply to preview', 'प्रिव्यू में लगाएँ')}
          </button>
          <button
            type="button"
            onClick={() => {
              patch({
                offX: preset?.offX ?? 0,
                offY: preset?.offY ?? 0,
                customGapX: undefined,
                customGapY: undefined,
              });
              clear();
              mark(false);
            }}
          >
            {bi('Reset offsets & gaps', 'ऑफसेट और अंतर रीसेट')}
          </button>
        </div>
      </details>
    </div>
  );
}
