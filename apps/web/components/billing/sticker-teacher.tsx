'use client';

import {
  type Field,
  type Learned,
  learnFormat,
  parseLabel,
  type Pattern,
  toPattern,
} from '@mba/scan';
import { useRef, useState } from 'react';

// "Teach Newvora your stickers": scan three or four of the stickers the shop
// already uses, check the guess column by column, save. Billing then reads
// those stickers like Newvora's own.

const ROLES: { value: Field | ''; en: string; hi: string }[] = [
  { value: '', en: 'Not needed', hi: 'ज़रूरी नहीं' },
  { value: 'style', en: 'Article / design no.', hi: 'आर्टिकल / डिज़ाइन नं.' },
  {
    value: 'icode',
    en: 'Item no. (old software)',
    hi: 'आइटम नं. (पुराना सॉफ़्टवेयर)',
  },
  { value: 'code', en: 'Barcode / code', hi: 'बारकोड / कोड' },
  { value: 'item', en: 'Item name', hi: 'आइटम का नाम' },
  { value: 'rate', en: 'Selling rate ₹', hi: 'बिक्री रेट ₹' },
  { value: 'mrp', en: 'MRP ₹', hi: 'MRP ₹' },
  { value: 'qty', en: 'Pieces on the sticker', hi: 'स्टिकर पर पीस' },
  { value: 'color', en: 'Colour', hi: 'रंग' },
  { value: 'type', en: 'Unit (PCS, PAIR…)', hi: 'यूनिट (PCS, PAIR…)' },
  { value: 'tk', en: 'Cost code', hi: 'कॉस्ट कोड' },
];

export function StickerTeacher({
  hi,
  save,
}: {
  hi: boolean;
  save: (p: Pattern) => void;
}) {
  const bi = (en: string, h: string) => (hi ? h : en);
  const [samples, setSamples] = useState<string[]>([]),
    [typed, setTyped] = useState(''),
    [learned, setLearned] = useState<Learned | null>(null),
    [map, setMap] = useState<(Field | '')[]>([]),
    [name, setName] = useState(''),
    [done, setDone] = useState('');
  const input = useRef<HTMLInputElement>(null);

  const add = () => {
    const s = typed.trim();
    if (!s) return;
    setSamples((x) => (x.includes(s) ? x : [...x, s].slice(-6)));
    setTyped('');
    setLearned(null);
    setDone('');
    input.current?.focus();
  };
  const work = () => {
    const l = learnFormat(samples);
    setLearned(l);
    if (l.kind === 'pattern') setMap(l.columns.map((c) => c.guess));
  };
  const draft =
    learned?.kind === 'pattern'
      ? toPattern(learned, name || bi('Shop stickers', 'दुकान के स्टिकर'), map)
      : null;
  const hasKey = map.some(
    (f) => f === 'style' || f === 'icode' || f === 'code',
  );

  return (
    <div className="sticker-teacher">
      <h3>{bi('Teach Newvora your stickers', 'Newvora को अपने स्टिकर सिखाएँ')}</h3>
      <p className="hint">
        {bi(
          'Scan three or four stickers your shop already uses, of the same kind. Newvora works out what each part means; check it and save.',
          'दुकान में पहले से लगे एक ही तरह के तीन-चार स्टिकर स्कैन करें। Newvora हर हिस्से का मतलब निकालेगा; जाँचें और सेव करें।',
        )}
      </p>
      <div className="teacher-scan">
        <input
          ref={input}
          value={typed}
          aria-label={bi('Scan a sticker', 'स्टिकर स्कैन करें')}
          placeholder={bi('Scan a sticker here', 'यहाँ स्टिकर स्कैन करें')}
          onChange={(e) => setTyped(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              add();
            }
          }}
        />
        <button type="button" onClick={add} disabled={!typed.trim()}>
          {bi('Add', 'जोड़ें')}
        </button>
      </div>
      {samples.length > 0 && (
        <ol className="teacher-samples">
          {samples.map((s) => (
            <li key={s}>
              <code>{s}</code>
              <button
                type="button"
                aria-label={bi('Remove ' + s, s + ' हटाएँ')}
                onClick={() => {
                  setSamples((x) => x.filter((y) => y !== s));
                  setLearned(null);
                }}
              >
                ×
              </button>
            </li>
          ))}
        </ol>
      )}
      <button
        type="button"
        className="primary"
        disabled={samples.length < 1}
        onClick={work}
      >
        {bi('Work out the format', 'फ़ॉर्मेट पता करें')}
      </button>

      {learned?.kind === 'code' && (
        <p className="teacher-result" role="status">
          {learned.ean
            ? bi(
                'These are standard EAN barcodes. Billing already reads them: link each code to an item the first time it is scanned.',
                'ये सामान्य EAN बारकोड हैं। बिलिंग इन्हें पढ़ लेती है: पहली बार स्कैन होने पर हर कोड को आइटम से जोड़ दें।',
              )
            : bi(
                'Each sticker carries one code. Billing already reads these: link each code to an item the first time it is scanned.',
                'हर स्टिकर पर एक ही कोड है। बिलिंग इन्हें पढ़ लेती है: पहली बार स्कैन होने पर हर कोड को आइटम से जोड़ दें।',
              )}
        </p>
      )}
      {learned?.kind === 'mixed' && (
        <p className="teacher-result" role="alert">
          {bi(
            'These stickers are not all the same kind. Scan one kind at a time and teach each separately.',
            'ये स्टिकर एक तरह के नहीं हैं। एक बार में एक ही तरह के स्टिकर स्कैन करें और अलग-अलग सिखाएँ।',
          )}
        </p>
      )}
      {learned?.kind === 'pattern' && draft && (
        <div className="teacher-result">
          <p>
            {bi(
              `Each sticker has ${learned.columns.length} parts`,
              `हर स्टिकर में ${learned.columns.length} हिस्से हैं`,
            )}
            {learned.prefix &&
              bi(
                `, always starting with “${learned.prefix}”`,
                `, हमेशा “${learned.prefix}” से शुरू`,
              )}
            . {bi('Check what each part means:', 'हर हिस्से का मतलब जाँचें:')}
          </p>
          <table>
            <thead>
              <tr>
                <th scope="col">{bi('Part', 'हिस्सा')}</th>
                <th scope="col">{bi('On your stickers', 'आपके स्टिकर पर')}</th>
                <th scope="col">{bi('Means', 'मतलब')}</th>
              </tr>
            </thead>
            <tbody>
              {learned.columns.map((c, i) => (
                <tr key={i}>
                  <td>{i + 1}</td>
                  <td>
                    {c.values.map((v, j) => (
                      <code key={j}>{v || '—'}</code>
                    ))}
                  </td>
                  <td>
                    <select
                      aria-label={bi(
                        `Part ${i + 1} means`,
                        `हिस्सा ${i + 1} का मतलब`,
                      )}
                      value={map[i] ?? ''}
                      onChange={(e) => {
                        const next = [...map];
                        next[i] = e.target.value as Field | '';
                        setMap(next);
                      }}
                    >
                      {ROLES.map((r) => (
                        <option key={r.value} value={r.value}>
                          {hi ? r.hi : r.en}
                        </option>
                      ))}
                    </select>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <h4>{bi('How billing will read them', 'बिलिंग इन्हें ऐसे पढ़ेगी')}</h4>
          <ul className="teacher-preview">
            {samples.map((s) => {
              const p = parseLabel(s, [draft]);
              const parts = [
                p.style && bi('Article ', 'आर्टिकल ') + p.style,
                p.icode && bi('Item no. ', 'आइटम नं. ') + p.icode,
                p.code && bi('Code ', 'कोड ') + p.code,
                p.item,
                p.rate && '₹' + Number(p.rate).toLocaleString('en-IN'),
                p.qty && bi(`${p.qty} pcs`, `${p.qty} पीस`),
              ].filter(Boolean);
              return <li key={s}>{parts.join(' · ') || '—'}</li>;
            })}
          </ul>
          {!hasKey && (
            <p role="alert">
              {bi(
                'Choose which part is the article, item number or code, so billing knows which item it is.',
                'कौन-सा हिस्सा आर्टिकल, आइटम नं. या कोड है, चुनें ताकि बिलिंग आइटम पहचान सके।',
              )}
            </p>
          )}
          <label>
            {bi('Name for these stickers', 'इन स्टिकर का नाम')}
            <input
              value={name}
              maxLength={40}
              placeholder={bi('e.g. Old software QR', 'जैसे पुराने सॉफ़्टवेयर का QR')}
              onChange={(e) => setName(e.target.value)}
            />
          </label>
          <button
            type="button"
            className="primary"
            disabled={!hasKey}
            onClick={() => {
              save(draft);
              setDone(draft.name);
              setSamples([]);
              setLearned(null);
              setName('');
            }}
          >
            {bi('Save this sticker format', 'यह स्टिकर फ़ॉर्मेट सेव करें')}
          </button>
        </div>
      )}
      {done && (
        <p role="status" className="teacher-done">
          {bi(
            `Saved “${done}”. Save settings, then scan one at the counter to try it.`,
            `“${done}” सेव हुआ। सेटिंग्स सेव करें, फिर काउंटर पर एक स्कैन करके देखें।`,
          )}
        </p>
      )}
    </div>
  );
}
