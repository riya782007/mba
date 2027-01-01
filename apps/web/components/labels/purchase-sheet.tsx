import {
  type Costing,
  costing,
  isPlain,
  normalize,
  numericDigits,
} from '@mba/labels';
import { useLocale, useTranslations } from 'next-intl';
import { useEffect, useMemo, useState } from 'react';

import { playSfx } from '../../lib/sfx';
import {
  type checkRow,
  empty,
  fields,
  type Row,
  rupees,
  type State,
} from './model';
import {
  applyOwnCodes,
  billCosts,
  costRows,
  goods,
  missingSerials,
  oddRates,
  ownPrefixes,
  packetPlan,
  parseColours,
  pastedRows,
  positions,
  proposal,
  quickPurchaseLine,
  splitColours,
  splitLine,
  suggestItemCode,
  suggestSupplierCode,
  supplierNumbers,
} from './worksheet';

const units = ['piece', 'packet', 'box', 'dozen'] as const;
const basic = [
  'article',
  'name',
  'quantity',
  'cost',
  'amount',
  'rate',
  'pack',
  'stickers',
] as const;
const expanded = [
  'sr',
  'name',
  'article',
  'colour',
  'unit',
  'quantity',
  'cost',
  'amount',
  'rate',
  'pack',
  'stickers',
] as const;
type Props = {
  lines: Row[];
  supplier: string;
  stock: State['stock'];
  checks: ReturnType<typeof checkRow>[];
  update: (lines: Row[]) => void;
  pending: (flag: boolean) => void;
  adjustExpected: (before: number, after: number) => void;
  wide: boolean;
  expand: (v: boolean) => void;
  details: (i: number, key: keyof Row) => void;
  // The supplier's saved terms, and the owner's way to save new ones.
  terms?: Costing;
  saveTerms?: (c: Costing) => Promise<void>;
  /** Show a photo button per row; photos go to the catalogue on save. */
  photos?: boolean;
  processPhoto: (task: () => Promise<void>) => Promise<void>;
  /** The shop's own article codes (supplier code + item code + number). */
  ownCodes?: OwnCodesProps;
  /** AI: a suggested count per colour from a photo of the goods. */
  countColours?: (
    data: string,
    expected?: number,
  ) => Promise<{ text: string; unsure: boolean } | string>;
};

/** A row photo as a JPEG data URL small enough for the catalogue (≤ ~540 KB). */
async function rowPhoto(file: File) {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, 1400 / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  try {
    const ctx = canvas.getContext('2d');
    if (!ctx || !canvas.width || !canvas.height)
      throw new Error('INVALID_PHOTO');
    ctx.fillStyle = 'white';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  } finally {
    bitmap.close();
  }
  for (const q of [0.82, 0.7, 0.55, 0.4]) {
    const url = canvas.toDataURL('image/jpeg', q);
    if (url.length - url.indexOf(',') - 1 <= 740000) return url;
  }
  throw new Error('PHOTO_TOO_LARGE');
}
export function PurchaseSheet({
  lines,
  supplier,
  stock,
  checks,
  update,
  pending,
  adjustExpected,
  wide,
  expand,
  details,
  terms,
  saveTerms,
  photos,
  processPhoto,
  countColours,
  ownCodes,
}: Props) {
  const t = useTranslations('labels'),
    hi = useLocale() === 'hi';
  const bi = (en: string, h: string) => (hi ? h : en);
  const [common, name] = useState(''),
    [codes, useCodes] = useState(false),
    [percent, mark] = useState(''),
    [selected, select] = useState<Set<number>>(new Set()),
    [range, setRange] = useState(''),
    [bulk, setBulk] = useState<
      'pack' | 'copies' | 'colour' | 'unit' | 'rate' | 'split' | 'colours'
    >('pack'),
    [value, setValue] = useState(''),
    [counting, setCounting] = useState(false),
    [error, warn] = useState(''),
    [previous, remember] = useState<{
      before: Row[];
      after: Row[];
      split?: boolean;
    }>(),
    [paste, setPaste] = useState(''),
    [unit, pick] = useState('');
  const columns = wide ? expanded : basic;
  const titles: Record<string, string> = {
    ...Object.fromEntries(fields.map((k) => [k, t(k)])),
    quantity: bi('Qty', 'मात्रा'),
    cost: bi('Cost ₹', 'लागत ₹'),
    amount: bi('Total ₹', 'जोड़ ₹'),
    rate: bi('Sell ₹', 'बिक्री ₹'),
    pack: bi('Pack ×', 'पैक ×'),
    stickers: bi('Labels', 'लेबल'),
  };
  const preview = useMemo(
    () => proposal(lines, stock, supplier, common, percent, codes, selected),
    [lines, stock, supplier, common, percent, codes, selected],
  );
  useEffect(() => {
    pending(preview.invalid || !!preview.prices);
    return () => pending(false);
  }, [preview.invalid, preview.prices, pending]);
  const extras = missingSerials(lines);
  const blank =
    lines.length === 1 && !Object.values(lines[0] ?? {}).some(Boolean);
  const [quick, typeQuick] = useState('');
  const parsed = quickPurchaseLine(quick, lines.at(-1));
  function addQuick() {
    if (!parsed || lines.length >= 250) return;
    commit(blank ? [parsed.line] : [...lines, parsed.line]);
    typeQuick('');
  }
  const incoming = pastedRows(paste, unit, 250 - (blank ? 0 : lines.length));
  const scope = selected.size || lines.length;
  const sums = lines.map(goods);
  const plans = lines.map(packetPlan);
  const ready = checks.every((c) => c.result && !c.bad.size);
  const amount = sums.every((n) => n !== undefined)
    ? rupees(sums.reduce((s, n) => s + n, 0))
    : '';
  const message = bi(
    'Check the value and packet sizes. No lines changed.',
    'मान और पैक आकार जाँचें। पंक्तियाँ नहीं बदलीं।',
  );
  function commit(next: Row[], split = false) {
    remember({ before: lines, after: next, split });
    if (split) adjustExpected(lines.length, next.length);
    update(next);
    select(new Set());
    setRange('');
    warn('');
    mark('');
    name('');
    useCodes(false);
    setValue('');
    playSfx('tap');
  }
  function change(i: number, key: keyof Row, v: string) {
    update(lines.map((r, j) => (j === i ? { ...r, [key]: v } : r)));
    warn('');
  }
  function apply() {
    const v = numericDigits(value).trim(),
      n = Number(v);
    if (bulk === 'colours') {
      const index = selected.size === 1 ? ([...selected][0] ?? -1) : -1;
      const parts = parseColours(value);
      const split =
        parts && index >= 0 ? splitColours(lines, index, parts) : undefined;
      if (!split || !Array.isArray(split))
        return warn(
          split && !Array.isArray(split)
            ? bi(
                `The colours add up to ${split.counted}, the bill row has ${split.billed}. Check the counts.`,
                `रंगों का जोड़ ${split.counted} है, बिल की पंक्ति में ${split.billed}। गिनती जाँचें।`,
              )
            : bi(
                'Select one row, then type colours with counts, like "green 2, maroon 4".',
                'एक पंक्ति चुनें, फिर रंग और गिनती लिखें, जैसे "हरा 2, मैरून 4"।',
              ),
        );
      return commit(split, true);
    }
    if (bulk === 'split') {
      const split =
        selected.size === 1 && /^\d+$/.test(v)
          ? splitLine(lines, [...selected][0] ?? -1, n)
          : undefined;
      if (!split)
        return warn(
          bi(
            'Select one row with an article, matching amount and enough packets. Clear custom label counts first.',
            'आर्टिकल, सही जोड़ और पर्याप्त पैकेट वाली एक पंक्ति चुनें। पहले लेबल की अपनी गिनती हटाएँ।',
          ),
        );
      if (
        !window.confirm(
          bi(
            'Split into ' +
              n +
              ' designs? Check the new article codes. A matching expected count will follow the new rows.',
            n +
              ' डिज़ाइन बनाएँ? नए आर्टिकल कोड जाँचें। यदि पंक्तियों की गिनती मिलती है तो वह भी बदलेगी।',
          ),
        )
      )
        return;
      return commit(split, true);
    }
    const next = lines.slice();
    for (const [i, r] of lines.entries()) {
      if (selected.size && !selected.has(i)) continue;
      if (bulk === 'copies') {
        const plan = packetPlan(r);
        if (!plan || !/^([0-5])$/.test(v) || n * plan.packets > 5000)
          return warn(message);
        if (n > 1 && plan.last)
          return warn(
            bi(
              'An odd packet needs its own quantity. Use one label per packet, then reprint the saved row.',
              'अधूरे पैकेट की मात्रा अलग है। हर पैकेट पर एक लेबल रखें और फिर पंक्ति दोबारा छापें।',
            ),
          );
        next[i] = { ...r, stickers: String(n * plan.packets) };
      } else {
        if (
          !v ||
          (bulk === 'pack' &&
            (!/^[1-9]\d{0,4}$/.test(v) || (r.unit === 'dozen' && n !== 12))) ||
          (bulk === 'rate' &&
            (!/^\d+(\.\d{1,2})?$/.test(v) || n <= 0 || n > 9999999.99))
        )
          return warn(message);
        next[i] = { ...r, [bulk]: bulk === 'colour' ? value.trim() : v };
      }
    }
    const overwrite = lines.some(
      (r, i) => r !== next[i] && !!r[bulk === 'copies' ? 'stickers' : bulk],
    );
    if (
      overwrite &&
      !window.confirm(
        bi(
          'Replace existing values in this column?',
          'इस कॉलम के पुराने मान बदलें?',
        ),
      )
    )
      return;
    commit(next);
  }
  function focus(i: number, k: keyof Row) {
    const cell = document.getElementById('purchase-' + i + '-' + k);
    cell?.focus();
    if (cell instanceof HTMLInputElement) cell.select();
  }
  return (
    <div className="purchase-sheet">
      <div className="sheet-tools">
        <strong>
          {bi('Fill blanks', 'खाली स्थान भरें')} · {scope}
        </strong>
        <button
          type="button"
          aria-pressed={codes}
          onClick={() => useCodes(!codes)}
        >
          {bi('Use article codes', 'आर्टिकल कोड लें')}
        </button>
        {!codes && (
          <input
            aria-label={bi('Common item name', 'एक नाम')}
            placeholder={bi('Same item name', 'एक नाम')}
            value={common}
            maxLength={80}
            onChange={(e) => name(e.target.value)}
          />
        )}
        <input
          aria-label={bi('Markup on cost %', 'लागत पर बढ़त %')}
          inputMode="numeric"
          aria-invalid={preview.invalid}
          value={percent}
          placeholder={bi('+ Markup %', '+ बढ़त %')}
          onChange={(e) => mark(e.target.value)}
        />
        <button
          className="strong"
          type="button"
          disabled={preview.invalid || !(preview.names + preview.prices)}
          onClick={() => commit(preview.next)}
        >
          {bi('Apply', 'लागू करें')}
        </button>
        {previous?.after === lines && (
          <button
            type="button"
            onClick={() => {
              if (previous.split)
                adjustExpected(lines.length, previous.before.length);
              update(previous.before);
              remember(undefined);
              select(new Set());
            }}
          >
            {bi('Undo', 'वापस')}
          </button>
        )}
        <button
          type="button"
          className="sheet-expand"
          aria-pressed={wide}
          onClick={() => expand(!wide)}
        >
          {wide ? bi('Show photo', 'फ़ोटो देखें') : bi('All columns', 'सभी कॉलम')}
        </button>
      </div>
      {preview.invalid ? (
        <p role="alert">
          {bi(
            'Use a whole percentage from 0 to 1000.',
            '0 से 1000 तक पूर्ण प्रतिशत भरें।',
          )}
        </p>
      ) : codes || percent || common ? (
        <p className="sheet-hint" role="status">
          {bi('Preview', 'पूर्वावलोकन')} · {preview.names} {bi('names', 'नाम')} ·{' '}
          {preview.prices} {bi('prices', 'दाम')}
          {codes &&
            bi(
              ' · Recent supplier match first, otherwise article.',
              ' · पहले सप्लायर का मिला नाम, फिर आर्टिकल।',
            )}
          {percent && bi(' Rounded per piece.', ' प्रति पीस राउंड करके।')}
        </p>
      ) : null}
      <BillCosting
        lines={lines}
        selected={selected}
        supplier={supplier}
        terms={terms}
        saveTerms={saveTerms}
        commit={commit}
        bi={bi}
      />
      {ownCodes && (
        <OwnCodesBox
          lines={lines}
          supplier={supplier}
          commit={commit}
          bi={bi}
          {...ownCodes}
        />
      )}
      <div className="sheet-bar">
        <label>
          <input
            type="checkbox"
            checked={selected.size === lines.length}
            onChange={(e) =>
              select(e.target.checked ? new Set(lines.keys()) : new Set())
            }
          />
          {selected.size
            ? selected.size + ' ' + bi('selected', 'चुनीं')
            : bi('Select all', 'सभी चुनें')}
        </label>
        <input
          aria-label={bi('Row numbers', 'पंक्ति क्रम')}
          placeholder="1–5, 8"
          value={range}
          onChange={(e) => setRange(e.target.value)}
        />
        <button
          type="button"
          disabled={!positions(range, lines.length)}
          onClick={() => select(positions(range, lines.length) ?? new Set())}
        >
          {bi('Select', 'चुनें')}
        </button>
        <details>
          <summary>{bi('Edit in bulk', 'एक साथ बदलें')}</summary>
          <div className="sheet-edit">
            <select
              aria-label={bi('Change field', 'फ़ील्ड बदलें')}
              value={bulk}
              onChange={(e) => {
                setBulk(e.target.value as typeof bulk);
                setValue('');
                warn('');
              }}
            >
              {(
                [
                  'pack',
                  'copies',
                  'colour',
                  'colours',
                  'unit',
                  'rate',
                  'split',
                ] as const
              ).map((k) => (
                <option key={k} value={k}>
                  {k === 'copies'
                    ? bi('Labels per packet (0–5)', 'हर पैकेट के लेबल (0–5)')
                    : k === 'split'
                      ? bi('Split into designs', 'डिज़ाइन में बाँटें')
                      : k === 'colours'
                        ? bi('Split by colour', 'रंग से बाँटें')
                        : t(k)}
                </option>
              ))}
            </select>
            {bulk === 'unit' ? (
              <select
                aria-label={t('unit')}
                value={value}
                onChange={(e) => setValue(e.target.value)}
              >
                <option value="">{t('select')}</option>
                {units.map((u) => (
                  <option key={u} value={u}>
                    {t(u)}
                  </option>
                ))}
              </select>
            ) : (
              <input
                aria-label={bi('New value', 'नया मान')}
                maxLength={bulk === 'colours' ? 200 : 80}
                placeholder={
                  bulk === 'colours'
                    ? bi('green 2, maroon 4', 'हरा 2, मैरून 4')
                    : bi('Value', 'मान')
                }
                value={value}
                onChange={(e) => setValue(e.target.value)}
              />
            )}
            {bulk === 'colours' && countColours && (
              <label className="colour-photo">
                <input
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  capture="environment"
                  aria-label={bi(
                    'Count colours from a photo of the goods',
                    'माल की फ़ोटो से रंग गिनें',
                  )}
                  onChange={async (e) => {
                    const file = e.target.files?.[0];
                    e.target.value = '';
                    if (!file) return;
                    const row =
                      selected.size === 1
                        ? lines[[...selected][0] ?? -1]
                        : undefined;
                    if (!row)
                      return warn(
                        bi('Select the bill row first.', 'पहले बिल की पंक्ति चुनें।'),
                      );
                    setCounting(true);
                    warn('');
                    try {
                      const photo = await rowPhoto(file);
                      const billed = Number(numericDigits(row.quantity));
                      const r = await countColours(
                        photo.slice(photo.indexOf(',') + 1),
                        billed > 0 ? billed : undefined,
                      );
                      if (typeof r === 'string') warn(r);
                      else {
                        setValue(r.text);
                        if (r.unsure)
                          warn(
                            bi(
                              'AI is not sure about these counts. Count the pieces and correct them before applying.',
                              'AI को इस गिनती पर भरोसा नहीं। पीस गिनें और लागू करने से पहले ठीक करें।',
                            ),
                          );
                      }
                    } catch {
                      warn(
                        bi('That photo could not be used.', 'वह फ़ोटो नहीं लगी।'),
                      );
                    } finally {
                      setCounting(false);
                    }
                  }}
                />
                {counting
                  ? bi('Counting…', 'गिन रहे हैं…')
                  : bi('📷 Count from photo', '📷 फ़ोटो से गिनें')}
              </label>
            )}
            {bulk === 'colours' &&
              value &&
              (() => {
                const parts = parseColours(value);
                const row =
                  selected.size === 1
                    ? lines[[...selected][0] ?? -1]
                    : undefined;
                const billed = row ? Number(numericDigits(row.quantity)) : 0;
                const counted = parts?.reduce((a, p) => a + p.quantity, 0) ?? 0;
                return (
                  <small
                    className={
                      parts && row && counted === billed
                        ? 'colour-ok'
                        : 'colour-wait'
                    }
                    role="status"
                  >
                    {!parts
                      ? bi(
                          'Colour and count, like green 2',
                          'रंग और गिनती, जैसे हरा 2',
                        )
                      : !row
                        ? bi('Select the bill row first', 'पहले बिल की पंक्ति चुनें')
                        : parts
                            .map((p) => p.colour + ' ' + p.quantity)
                            .join(' · ') +
                          ` = ${counted} / ${billed}` +
                          (counted === billed ? ' ✓' : '')}
                  </small>
                );
              })()}
            <button type="button" disabled={!value} onClick={apply}>
              {bi('Apply to', 'लागू करें')} {scope}
            </button>
            <button
              type="button"
              disabled={!selected.size}
              onClick={() => {
                if (
                  window.confirm(
                    bi('Remove selected draft rows?', 'चुनी गई पंक्तियाँ हटाएँ?'),
                  )
                )
                  commit(
                    selected.size === lines.length
                      ? [empty]
                      : lines.filter((_, i) => !selected.has(i)),
                  );
              }}
            >
              {bi('Remove selected', 'चुनीं हटाएँ')}
            </button>
            <button
              type="button"
              onClick={() =>
                commit(
                  [...lines].sort((a, b) =>
                    numericDigits(a.sr || '~').localeCompare(
                      numericDigits(b.sr || '~'),
                      'en',
                      { numeric: true },
                    ),
                  ),
                )
              }
            >
              {bi('Sort by bill Sr.', 'क्रमांक से लगाएँ')}
            </button>
          </div>
        </details>
        <details>
          <summary>{bi('Quick entry', 'जल्दी भरें')}</summary>
          <div className="sheet-edit">
            <input
              className="quick-line"
              value={quick}
              maxLength={200}
              aria-label={bi('Type a bill line', 'बिल की पंक्ति लिखें')}
              placeholder="TIKA 19430 4×12 53"
              onChange={(e) => typeQuick(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  addQuick();
                }
              }}
            />
            <button
              type="button"
              disabled={!parsed || lines.length >= 250}
              onClick={addQuick}
            >
              ＋ {t('add')}
            </button>
            <small role="status">
              {parsed
                ? [
                    parsed.line.name +
                      (parsed.carried ? bi(' (from above)', ' (ऊपर से)') : ''),
                    parsed.line.article,
                    parsed.line.quantity +
                      ' × ₹' +
                      parsed.line.cost +
                      ' = ₹' +
                      rupees(parsed.total),
                    parsed.stickers + ' ' + t('stickers'),
                  ]
                    .filter(Boolean)
                    .join(' · ')
                : bi(
                    'Item, article, pieces or packs × pieces, cost per piece. Enter adds the row.',
                    'नाम, आर्टिकल, पीस या पैकेट × पीस और प्रति पीस लागत। Enter से जोड़ें।',
                  )}
            </small>
          </div>
        </details>
        <details>
          <summary>{bi('Paste lines', 'पंक्तियाँ पेस्ट करें')}</summary>
          <div className="sheet-edit">
            <small>
              {bi(
                'Copy from Excel without a header. Use one row per item, separated by tabs.',
                'Excel से बिना शीर्षक कॉपी करें। एक सामान प्रति पंक्ति, टैब से अलग करें।',
              )}{' '}
              {t('name')} · {t('article')} · {t('quantity')} · {t('cost')} ·{' '}
              {bi('optional total', 'वैकल्पिक जोड़')}
            </small>
            <textarea
              aria-label={bi('Paste from Excel', 'Excel से पेस्ट करें')}
              value={paste}
              onChange={(e) => setPaste(e.target.value)}
              placeholder={'Stud\t1069\t30\t9.45\t283.50'}
            />
            <select
              aria-label={bi('Pasted unit', 'पेस्ट की इकाई')}
              value={unit}
              onChange={(e) => pick(e.target.value)}
            >
              <option value="">{t('unit')}</option>
              {units.map((u) => (
                <option key={u} value={u}>
                  {t(u)}
                </option>
              ))}
            </select>
            <button
              type="button"
              disabled={!incoming}
              onClick={() => {
                if (incoming) {
                  commit(blank ? incoming : [...lines, ...incoming]);
                  setPaste('');
                }
              }}
            >
              {bi('Append', 'जोड़ें')} {incoming?.length}
            </button>
            {unit && paste && !incoming && (
              <small role="alert">
                {bi(
                  'Check columns, quantities, prices and the 250-line limit.',
                  'कॉलम, मात्रा, दाम और 250 पंक्तियों की सीमा जाँचें।',
                )}
              </small>
            )}
          </div>
        </details>
        <small>
          {bi('Enter ↓ · Ctrl+D copies above', 'Enter ↓ · Ctrl+D ऊपर से कॉपी')}
        </small>
      </div>
      {error && <p role="alert">{error}</p>}
      {extras.slice(0, 5).map((n) => (
        <button
          key={n}
          type="button"
          disabled={lines.length >= 250}
          onClick={() => {
            const i = lines.findIndex((l) => Number(numericDigits(l.sr)) > n);
            commit([
              ...lines.slice(0, i),
              { ...empty, sr: String(n) },
              ...lines.slice(i),
            ]);
            requestAnimationFrame(() => focus(i, 'name'));
          }}
        >
          + {bi('Missing Sr.', 'छूटा क्रमांक')} {n}
        </button>
      ))}
      <div className="sheet-grid" data-wide={wide} data-photos={!!photos}>
        <div className="sheet-line sheet-head" aria-hidden="true">
          <span>#</span>
          {columns.map((k) => (
            <b key={k}>{titles[k]}</b>
          ))}
          {photos && <span>{bi('Photo', 'फ़ोटो')}</span>}
          <span />
        </div>
        {lines.map((line, i) => {
          const check = checks[i],
            plan = plans[i],
            suggested = preview.next[i] ?? line;
          if (!check) return null;
          const hidden = fields.find(
            (k) => check.bad.has(k) && !columns.some((col) => col === k),
          );
          const mismatch = check.bad.has('amount') && sums[i] !== undefined;
          const row = i + 1;
          return (
            <div key={i} className="sheet-entry" data-picked={selected.has(i)}>
              <div className="sheet-line">
                <label className="sheet-no">
                  <input
                    type="checkbox"
                    aria-label={bi('Select row ', 'पंक्ति चुनें ') + row}
                    checked={selected.has(i)}
                    onChange={(e) => {
                      const chosen = new Set(selected);
                      if (e.target.checked) chosen.add(i);
                      else chosen.delete(i);
                      select(chosen);
                    }}
                  />
                  {row}
                </label>
                {columns.map((k) => {
                  const id = 'purchase-' + i + '-' + k;
                  const invalid = !blank && check.bad.has(k);
                  const hint =
                    k === 'name'
                      ? suggested.name || bi('Name', 'नाम')
                      : k === 'rate'
                        ? suggested.rate ||
                          rupees(check.result?.rate) ||
                          bi('Price', 'दाम')
                        : k === 'amount'
                          ? rupees(sums[i])
                          : k === 'stickers'
                            ? String(plan?.packets ?? '')
                            : k === 'pack'
                              ? String(plan?.pack ?? '')
                              : '';
                  const title = t(k) + ' · ' + row;
                  return (
                    <label key={k} className="sheet-cell" data-field={k}>
                      <span>{titles[k]}</span>
                      {k === 'unit' ? (
                        <select
                          id={id}
                          aria-label={title}
                          aria-invalid={invalid}
                          value={line.unit}
                          onChange={(e) => change(i, k, e.target.value)}
                        >
                          <option value="">{t('select')}</option>
                          {units.map((u) => (
                            <option key={u} value={u}>
                              {t(u)}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <input
                          id={id}
                          aria-label={title}
                          aria-invalid={invalid}
                          title={title}
                          value={line[k]}
                          placeholder={hint}
                          data-preview={line[k] !== suggested[k]}
                          inputMode={
                            ['sr', 'name', 'colour', 'article'].includes(k)
                              ? 'text'
                              : 'decimal'
                          }
                          onChange={(e) => change(i, k, e.target.value)}
                          onKeyDown={(e) => {
                            if (e.nativeEvent.isComposing) return;
                            if (
                              (e.ctrlKey || e.metaKey) &&
                              e.key.toLowerCase() === 'd'
                            ) {
                              e.preventDefault();
                              const above = lines[i - 1]?.[k];
                              if (
                                above &&
                                above !== line[k] &&
                                (!line[k] ||
                                  window.confirm(
                                    bi(
                                      'Replace this value with the one above?',
                                      'ऊपर का मान यहाँ डालें?',
                                    ),
                                  ))
                              )
                                change(i, k, above);
                              return;
                            }
                            if (
                              e.key === 'Enter' ||
                              e.key === 'ArrowDown' ||
                              e.key === 'ArrowUp'
                            ) {
                              e.preventDefault();
                              const next =
                                i +
                                (e.key === 'ArrowUp' ||
                                (e.key === 'Enter' && e.shiftKey)
                                  ? -1
                                  : 1);
                              if (
                                next === lines.length &&
                                next < 250 &&
                                e.key === 'Enter' &&
                                Object.values(line).some(Boolean)
                              ) {
                                update([...lines, empty]);
                                requestAnimationFrame(() => focus(next, k));
                              } else focus(next, k);
                            }
                          }}
                        />
                      )}
                    </label>
                  );
                })}
                {photos && (
                  <span className="sheet-photo">
                    <label
                      title={bi('Photo for the catalogue', 'कैटलॉग के लिए फ़ोटो')}
                    >
                      <input
                        type="file"
                        accept="image/jpeg,image/png,image/webp"
                        capture="environment"
                        aria-label={bi('Photo for row ', 'पंक्ति की फ़ोटो ') + row}
                        onChange={async (e) => {
                          const file = e.target.files?.[0];
                          e.target.value = '';
                          if (!file) return;
                          await processPhoto(async () => {
                            try {
                              const photo = await rowPhoto(file);
                              update(
                                lines.map((l, j) =>
                                  j === i ? { ...l, photo } : l,
                                ),
                              );
                              warn('');
                            } catch {
                              warn(
                                bi(
                                  'That photo could not be used. Try another.',
                                  'वह फ़ोटो नहीं लगी। दूसरी आज़माएँ।',
                                ),
                              );
                            }
                          });
                        }}
                      />
                      {line.photo ? (
                        <img src={line.photo} alt="" />
                      ) : (
                        <span aria-hidden="true">📷</span>
                      )}
                    </label>
                    {line.photo && (
                      <button
                        type="button"
                        aria-label={
                          bi('Remove photo for row ', 'फ़ोटो हटाएँ, पंक्ति ') + row
                        }
                        onClick={() =>
                          update(
                            lines.map((l, j) =>
                              j === i ? { ...l, photo: undefined } : l,
                            ),
                          )
                        }
                      >
                        ×
                      </button>
                    )}
                  </span>
                )}
                <button
                  type="button"
                  className="sheet-open"
                  aria-label={bi('Details for row ', 'पंक्ति का विवरण ') + row}
                  title={bi('Details', 'विवरण')}
                  onClick={() => details(i, hidden ?? 'name')}
                >
                  <span aria-hidden="true">›</span>
                  <span className="mobile-details">
                    {bi('Details', 'विवरण')}
                  </span>
                </button>
              </div>
              {(hidden ||
                mismatch ||
                !!plan?.last ||
                (!wide &&
                  (line.colour ||
                    (line.sr && line.sr !== String(row)) ||
                    line.unit !== 'piece'))) && (
                <div className="sheet-meta">
                  {!wide && line.sr && line.sr !== String(row) && (
                    <span>
                      {t('sr')} {line.sr}
                    </span>
                  )}
                  {!wide && line.colour && <span>{line.colour}</span>}
                  {!wide &&
                    units.map((u) =>
                      u === line.unit && u !== 'piece' ? (
                        <span key={u}>
                          {t(u)} · {plan?.pieces ?? '—'} {t('pieces')}
                        </span>
                      ) : null,
                    )}
                  {hidden && (
                    <button type="button" onClick={() => details(i, hidden)}>
                      {bi('Check', 'जाँचें')} {t(hidden)} →
                    </button>
                  )}
                  {mismatch && (
                    <b>
                      {line.quantity} × ₹{line.cost} = ₹{rupees(sums[i])} ≠ ₹
                      {line.amount}
                    </b>
                  )}
                  {!!plan?.last && (
                    <span>
                      {plan.full} × {plan.pack} + 1 × {plan.last} {t('pieces')}
                    </span>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>
      <div className="sheet-foot">
        <strong>
          {bi('Goods', 'माल')} {amount ? '₹' + amount : '—'}
        </strong>
        {ready && (
          <span>
            {checks.reduce((sum, c) => sum + (c.result?.pieces ?? 0), 0)}{' '}
            {t('pieces')} ·{' '}
            {checks.reduce((sum, c) => sum + (c.result?.stickers ?? 0), 0)}{' '}
            {t('stickers')}
          </span>
        )}
        <small>
          {bi(
            'Blank labels = one per pack · 0 skips',
            'खाली = प्रति पैक एक लेबल · 0 छोड़ें',
          )}
        </small>
        {photos && lines.some((l) => l.photo) && (
          <small>
            {bi(
              `📷 ${lines.filter((l) => l.photo).length === 1 ? '1 photo goes' : lines.filter((l) => l.photo).length + ' photos go'} to the catalogue when you save the bill. Drafts do not keep photos.`,
              `📷 ${lines.filter((l) => l.photo).length} फ़ोटो बिल सेव करने पर कैटलॉग में जाएँगी। ड्राफ़्ट में फ़ोटो नहीं रहतीं।`,
            )}
          </small>
        )}
      </div>
    </div>
  );
}

/* Rungnna's "Bill costing" and vendor terms: this supplier's way of writing
   rates. Cost = printed rate × multiply, less %. The printed rate stays on the
   row, so changing the terms recalculates from the bill and Undo is exact. */
function BillCosting({
  lines,
  selected,
  supplier,
  terms,
  saveTerms,
  commit,
  bi,
}: {
  lines: Row[];
  selected: Set<number>;
  supplier: string;
  terms?: Costing;
  saveTerms?: (c: Costing) => Promise<void>;
  commit: (next: Row[]) => void;
  bi: (en: string, hi: string) => string;
}) {
  const [mult, setMult] = useState(''),
    [less, setLess] = useState(''),
    [note, say] = useState(''),
    [busy, wait] = useState(false);
  // A supplier's saved terms fill the boxes when that supplier is chosen.
  useEffect(() => {
    setMult(terms && terms.mult !== 1 ? String(terms.mult) : '');
    setLess(terms?.less ? String(terms.less) : '');
  }, [supplier, terms]);
  useEffect(() => say(''), [supplier]);
  const num = (v: string, fallback: number) => {
    const entry = numericDigits(v.trim());
    if (!entry) return fallback;
    return /^(?:\d+(?:\.\d*)?|\.\d+)$/.test(entry) ? Number(entry) : Number.NaN;
  };
  const c = costing(num(mult, 1), num(less, 0));
  const costed = lines.filter((r) => r.printed !== undefined).length;
  // Opens by itself for a supplier with terms or a costed bill; otherwise it
  // stays as the trader left it.
  const [open, setOpen] = useState(!!terms || costed > 0);
  useEffect(() => {
    if (terms || costed > 0) setOpen(true);
  }, [terms, costed]);
  const rounding = lines.findIndex(
    (r) =>
      r.printed !== undefined &&
      !!r.amount &&
      !!goods(r) &&
      Number(numericDigits(r.amount)) !== Number(rupees(goods(r))),
  );
  const roundedLine = lines[rounding];
  const odd = oddRates(lines);
  const sample = lines.find(
    (r, i) =>
      (!selected.size || selected.has(i)) &&
      Number(numericDigits(r.printed ?? r.cost)) > 0,
  );
  const example = sample && c ? costRows([sample], c).next[0]?.cost : undefined;
  const scope = selected.size || lines.length;
  const saved =
    !!terms && !!c && terms.mult === c.mult && terms.less === c.less;
  function apply() {
    if (!c) return;
    const r = costRows(lines, c, selected);
    if (!r.changed) return say(bi('No costs changed.', 'कोई लागत नहीं बदली।'));
    commit(r.next);
    say(
      r.priced
        ? bi(
            'Selling prices typed earlier stay. Use Markup or Sell ₹ to price again.',
            'पहले भरे बिक्री दाम वही रहेंगे। दोबारा दाम के लिए बढ़त या बिक्री ₹ बदलें।',
          )
        : '',
    );
  }
  return (
    <details
      className="bill-costing"
      open={open}
      onToggle={(e) => setOpen(e.currentTarget.open)}
    >
      <summary>
        {bi('Bill costing', 'बिल लागत')}
        <span className="sheet-hint">
          {' '}
          {bi(
            "· this supplier's way of writing rates",
            '· इस सप्लायर का दाम लिखने का तरीका',
          )}
          {costed > 0 &&
            ' · ' + costed + ' ' + bi('rows costed', 'पंक्तियों पर लागू')}
        </span>
      </summary>
      <div className="sheet-tools">
        <label>
          {bi('Multiply ×', 'गुणा ×')}
          <input
            inputMode="decimal"
            placeholder="1"
            value={mult}
            maxLength={8}
            aria-invalid={!c}
            onChange={(e) => setMult(e.target.value)}
          />
        </label>
        <label>
          {bi('Less %', 'कम %')}
          <input
            inputMode="decimal"
            placeholder="0"
            value={less}
            maxLength={5}
            aria-invalid={!c}
            onChange={(e) => setLess(e.target.value)}
          />
        </label>
        <button
          className="strong"
          type="button"
          disabled={!c || (isPlain(c) && !costed)}
          onClick={apply}
        >
          {bi('Apply to', 'लागू करें')} {scope}
        </button>
        {costed > 0 && (
          <button
            type="button"
            onClick={() => {
              commit(billCosts(lines).next);
              say('');
            }}
          >
            {bi("Put the bill's costs back", 'बिल की लागत वापस')}
          </button>
        )}
        {saveTerms && supplier.trim() && c && !saved && (
          <button
            type="button"
            disabled={busy}
            onClick={async () => {
              wait(true);
              try {
                await saveTerms(c);
                say(
                  bi(
                    'Saved for ' + supplier.trim() + '. Next bill fills these.',
                    supplier.trim() + ' के लिए सहेजा। अगला बिल ये भरेगा।',
                  ),
                );
              } finally {
                wait(false);
              }
            }}
          >
            {bi('Save for this supplier', 'इस सप्लायर के लिए सहेजें')}
          </button>
        )}
      </div>
      {!c ? (
        <p role="alert">
          {bi(
            'Multiply must be above 0 and up to 1000. Less must be 0–90%.',
            'गुणा 0 से ज़्यादा और 1000 तक, कम 0–90% हो।',
          )}
        </p>
      ) : sample && !isPlain(c) ? (
        <p className="sheet-hint" role="status">
          {bi('e.g. printed ₹', 'जैसे छपा ₹')}
          {sample.printed ?? sample.cost}
          {c.mult !== 1 ? ' × ' + c.mult : ''}
          {c.less ? ' − ' + c.less + '%' : ''} = <b>₹{example}</b>{' '}
          {bi('cost', 'लागत')}
        </p>
      ) : null}
      {note && (
        <p className="sheet-hint" role="status">
          {note}
        </p>
      )}
      {roundedLine && (
        <p role="alert">
          {bi(
            `Row ${rounding + 1} · Rounded unit cost gives ₹${rupees(goods(roundedLine))}. Check the line total against the supplier bill before saving.`,
            `पंक्ति ${rounding + 1} · राउंड की हुई लागत का जोड़ ₹${rupees(goods(roundedLine))} है। सेव करने से पहले बिल से मिलाएँ।`,
          )}
        </p>
      )}
      {odd.length > 0 && (
        <p role="alert">
          {bi('Check rows ', 'पंक्तियाँ जाँचें: ')}
          {odd.join(', ')}
          {bi(
            ': the selling price is over 10× the cost. A cost may be misread.',
            ' — बिक्री दाम लागत के 10 गुना से ज़्यादा है। लागत ग़लत पढ़ी हो सकती है।',
          )}
        </p>
      )}
    </details>
  );
}

export type OwnCodesProps = {
  /** The supplier's saved short code, if any. */
  supplierCode?: string;
  /** Item codes saved by the owner, by normalized item name. */
  itemCodes: Record<string, string>;
  lookup: (
    supplier: string,
    articles: string[],
    prefixes: string[],
  ) => Promise<{ known: Record<string, string>; next: Record<string, number> }>;
  /** Owner: remember the supplier code and item codes for the next bills. */
  save?: (
    supplierCode: string,
    itemCodes: Record<string, string>,
  ) => Promise<void>;
};

/**
 * Own codes (Yogendra): BS + KN + 001. Codes are suggested from the names,
 * every one is editable, and a supplier number bought before keeps its code.
 */
function OwnCodesBox({
  lines,
  supplier,
  commit,
  bi,
  supplierCode,
  itemCodes,
  lookup,
  save,
}: OwnCodesProps & {
  lines: Row[];
  supplier: string;
  commit: (next: Row[]) => void;
  bi: (en: string, hi: string) => string;
}) {
  const names = [
    ...new Map(
      lines
        .filter((l) => l.name.trim())
        .map((l) => [normalize(l.name), l.name.trim()] as const),
    ),
  ];
  const [code, setCode] = useState(''),
    [items, setItems] = useState<Record<string, string>>({}),
    [note, say] = useState(''),
    [busy, wait] = useState(false),
    [open, setOpen] = useState(
      lines.some((l) => l.supplierArticle !== undefined),
    );
  useEffect(() => {
    setCode(supplierCode || suggestSupplierCode(supplier));
    say('');
  }, [supplier, supplierCode]);
  const itemCode = (key: string, label: string) =>
    items[key] ?? itemCodes[key] ?? suggestItemCode(label);
  const clean = (v: string, max: number) =>
    v
      .toUpperCase()
      .replace(/[^A-Z0-9]/g, '')
      .slice(0, max);
  const filled = Object.fromEntries(
    names
      .map(([key, label]) => [key, itemCode(key, label)] as const)
      .filter(([, v]) => v),
  );
  const coded = lines.filter((l) => l.supplierArticle !== undefined).length;
  const first = names[0];
  const sample = code + ((first && filled[first[0]]) || 'KN') + '001';
  return (
    <details
      className="bill-costing own-codes"
      open={open}
      onToggle={(e) => setOpen(e.currentTarget.open)}
    >
      <summary>
        {bi('Our codes', 'अपने कोड')}
        <small>
          {' · '}
          {bi(
            'supplier code + item code + number',
            'विक्रेता कोड + आइटम कोड + नंबर',
          )}
        </small>
      </summary>
      <div className="own-codes-grid">
        <label>
          {bi('Supplier code', 'विक्रेता कोड')}
          <input
            value={code}
            maxLength={6}
            autoCapitalize="characters"
            placeholder="BS"
            onChange={(e) => setCode(clean(e.target.value, 6))}
          />
        </label>
        {names.map(([key, label]) => (
          <label key={key}>
            <span>{label}</span>
            <input
              value={itemCode(key, label)}
              maxLength={4}
              autoCapitalize="characters"
              placeholder="KN"
              aria-label={bi('Item code for ', 'आइटम कोड: ') + label}
              onChange={(e) =>
                setItems({ ...items, [key]: clean(e.target.value, 4) })
              }
            />
          </label>
        ))}
      </div>
      <p className="bill-costing-status">
        {bi('Example: ', 'उदाहरण: ')}
        <b>{sample}</b>
        {bi(
          ". A number this supplier sent before keeps its old code. The supplier's own number stays with the row.",
          '। इस विक्रेता का पहले आया नंबर अपना पुराना कोड रखेगा। विक्रेता का नंबर पंक्ति के साथ रहता है।',
        )}
      </p>
      <div className="flexLine">
        <button
          type="button"
          className="strong"
          disabled={busy || !code || !supplier.trim() || !names.length}
          onClick={async () => {
            wait(true);
            say('');
            try {
              const articles = [
                ...new Set(
                  lines
                    .map((l) => (l.supplierArticle ?? l.article).trim())
                    .filter(Boolean),
                ),
              ];
              const { known, next } = await lookup(
                supplier,
                articles,
                ownPrefixes(lines, code, filled),
              );
              const r = applyOwnCodes(lines, {
                supplier: code,
                items: filled,
                known,
                next,
              });
              if (r.changed) commit(r.lines);
              say(
                (r.changed
                  ? bi(
                      `${r.changed} rows now carry your codes.`,
                      `${r.changed} पंक्तियों पर आपके कोड लगे।`,
                    )
                  : bi('Nothing to change.', 'बदलने को कुछ नहीं।')) +
                  (r.missing.length
                    ? bi(' Give an item code for: ', ' इनका आइटम कोड दें: ') +
                      r.missing.join(', ')
                    : ''),
              );
            } catch {
              say(
                bi(
                  'Could not check earlier codes. Try again.',
                  'पुराने कोड जाँच नहीं पाए। फिर कोशिश करें।',
                ),
              );
            } finally {
              wait(false);
            }
          }}
        >
          {bi('Fill our codes', 'अपने कोड भरें')}
        </button>
        {coded > 0 && (
          <button
            type="button"
            onClick={() => {
              commit(supplierNumbers(lines));
              say('');
            }}
          >
            {bi("Put the supplier's numbers back", 'विक्रेता के नंबर वापस')}
          </button>
        )}
        {save && (
          <button
            type="button"
            disabled={busy || !code}
            onClick={async () => {
              wait(true);
              try {
                await save(code, { ...itemCodes, ...filled });
                say(
                  bi(
                    'Saved. The next bill fills these codes.',
                    'सेव हुआ। अगले बिल में ये कोड अपने-आप भरेंगे।',
                  ),
                );
              } catch {
                say(
                  bi(
                    'Not saved. Each supplier needs its own code, and a new supplier is known after its first saved bill.',
                    'सेव नहीं हुआ। हर विक्रेता का कोड अलग हो, और नया विक्रेता पहला बिल सेव होने के बाद जुड़ता है।',
                  ),
                );
              } finally {
                wait(false);
              }
            }}
          >
            {bi('Remember these codes', 'ये कोड याद रखें')}
          </button>
        )}
      </div>
      {note && <p role="status">{note}</p>}
    </details>
  );
}
