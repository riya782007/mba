'use client';

import {
  type LabelCommand,
  LabelView,
  layout,
  PRESETS,
  type Profile,
  PROFILE_PRESET_KEYS,
  PROFILE_SHOW_FIELD_KEYS,
  type Settings,
} from '@mba/labels';
import { type Field, learnFormat, type Pattern, toPattern } from '@mba/scan';
import { useMemo, useState } from 'react';

import { accountRequest } from '../account/client';

/*
 * "Copy my label" (owner, 31 Dec): the trader photographs the labels they
 * already use. The device decodes the barcode or QR; the AI reads what is
 * printed and how. The trader confirms what a photo cannot tell (real size,
 * labels across, cost-code word), then Newvora saves (1) a scan format so
 * the counter bills those labels and (2) a label design that prints new
 * stock the same way, filled from each purchase bill.
 */

// The reply of the label reader (packages/ai label-look.ts).
type LabelRole =
  | 'shop'
  | 'item'
  | 'article'
  | 'code'
  | 'rate'
  | 'mrp'
  | 'size'
  | 'colour'
  | 'weight'
  | 'purity'
  | 'qty'
  | 'cost_code'
  | 'other';
type LabelLook = {
  shape: 'rect' | 'rat-tail' | 'dumbbell';
  aspect: number | null;
  code: 'qr' | 'code128' | 'ean13' | 'other' | 'none';
  fields: { role: LabelRole; text: string }[];
  currency: string | null;
};

type Detector = new (o?: { formats: string[] }) => {
  detect: (
    image: ImageBitmapSource,
  ) => Promise<{ format: string; rawValue: string }[]>;
};
type ShowKey = (typeof PROFILE_SHOW_FIELD_KEYS)[number];
type Code = 'qr' | 'code128' | 'ean13';
type Shape = 'rect' | 'rat-tail' | 'dumbbell';
type Row = { role: LabelRole; text: string; keep: boolean };

const SHOW: Partial<Record<LabelRole, ShowKey>> = {
  shop: 'shop',
  item: 'item',
  article: 'style',
  code: 'code',
  rate: 'rate',
  mrp: 'mrp',
  size: 'size',
  colour: 'color',
  weight: 'gross_wt',
  purity: 'purity',
  qty: 'qty',
  cost_code: 'cost_code',
};
const SCAN: Partial<Record<LabelRole, Field>> = {
  item: 'item',
  article: 'style',
  code: 'code',
  rate: 'rate',
  mrp: 'mrp',
  colour: 'color',
  qty: 'qty',
  cost_code: 'tk',
};
const ROLE_NAMES: Record<LabelRole, [string, string]> = {
  shop: ['Shop name', 'दुकान का नाम'],
  item: ['Item name', 'आइटम का नाम'],
  article: ['Article / design no.', 'आर्टिकल / डिज़ाइन नं.'],
  code: ['Item code', 'आइटम कोड'],
  rate: ['Selling rate', 'बिक्री रेट'],
  mrp: ['MRP', 'MRP'],
  size: ['Size', 'साइज़'],
  colour: ['Colour', 'रंग'],
  weight: ['Weight', 'वज़न'],
  purity: ['Purity', 'शुद्धता'],
  qty: ['Pieces', 'पीस'],
  cost_code: ['Cost code', 'कॉस्ट कोड'],
  other: ['Other (skip)', 'अन्य (छोड़ें)'],
};
const SCAN_NAMES: Record<Field | '', [string, string]> = {
  '': ['Not needed', 'ज़रूरी नहीं'],
  style: ['Article / design no.', 'आर्टिकल / डिज़ाइन नं.'],
  icode: ['Item no. (old software)', 'आइटम नं. (पुराना सॉफ़्टवेयर)'],
  code: ['Barcode / code', 'बारकोड / कोड'],
  item: ['Item name', 'आइटम का नाम'],
  rate: ['Selling rate ₹', 'बिक्री रेट ₹'],
  mrp: ['MRP ₹', 'MRP ₹'],
  qty: ['Pieces', 'पीस'],
  color: ['Colour', 'रंग'],
  type: ['Unit (PCS, PAIR…)', 'यूनिट (PCS, PAIR…)'],
  tk: ['Cost code', 'कॉस्ट कोड'],
  ref: ['Reference', 'रेफ़रेंस'],
};

const digits = (s: string) => s.replace(/[^\d.]/g, '');
const same = (a: string, b: string) =>
  a.replace(/[\s₹,.-]/g, '').toUpperCase() ===
  b.replace(/[\s₹,.-]/g, '').toUpperCase();

/** Shrink a photo to a JPEG the reader accepts (under ~700 KB). */
async function jpeg(file: File) {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext('2d')?.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  const url = canvas.toDataURL('image/jpeg', 0.85);
  return { url, data: url.slice(url.indexOf(',') + 1), bitmap };
}

/** Codes this device can read straight off the photo, where supported. */
async function decode(bitmap: ImageBitmap) {
  const D = (globalThis as { BarcodeDetector?: Detector }).BarcodeDetector;
  if (!D) return { codes: [] as string[], format: undefined };
  try {
    const found = await new D({
      formats: ['qr_code', 'code_128', 'ean_13'],
    }).detect(bitmap);
    const f = found[0]?.format;
    return {
      codes: found.map((x) => x.rawValue),
      format: (f === 'qr_code'
        ? 'qr'
        : f === 'code_128'
          ? 'code128'
          : f === 'ean_13'
            ? 'ean13'
            : undefined) as Code | undefined,
    };
  } catch {
    return { codes: [] as string[], format: undefined };
  }
}

export function LabelTwin({
  hi,
  org,
  shop,
  counter,
  profile,
  version,
  readerReady,
  canSave,
  owner,
  act,
  read,
  sample,
  openPurchase,
  openRules,
  rules,
}: {
  hi: boolean;
  org: string;
  shop: string;
  counter: string;
  profile: Profile;
  version: number;
  readerReady: boolean;
  canSave: boolean;
  owner: boolean;
  act: (x: LabelCommand) => Promise<unknown>;
  /** Sends a command and returns the server's reply, without refreshing. */
  read: (x: LabelCommand) => Promise<unknown>;
  sample?: { sku: string; name: string; article?: string; colour?: string };
  openPurchase: () => void;
  openRules: () => void;
  /** Shop rules, to store the owner's cost-code word with them. */
  rules?: { config: Settings; version: number };
}) {
  const t = (en: string, h: string) => (hi ? h : en);
  const [step, setStep] = useState<'photo' | 'check' | 'done'>('photo');
  // Folded by default so the usual settings stay where shops expect them.
  const [open, setOpen] = useState(false);
  const [photo, setPhoto] = useState('');
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');
  const [hint, setHint] = useState('');
  const [codes, setCodes] = useState<string[]>([]);
  const [typed, setTyped] = useState('');
  const [rows, setRows] = useState<Row[]>([]);
  const [shape, setShape] = useState<Shape>('rect');
  const [code, setCode] = useState<Code>(profile.symbology ?? 'qr');
  const [w, setW] = useState('');
  const [h, setH] = useState('');
  const [across, setAcross] = useState('1');
  const [currency, setCurrency] = useState(profile.cur ?? '₹');
  const [word, setWord] = useState('');
  const [map, setMap] = useState<(Field | '')[]>([]);
  const [saved, setSaved] = useState<string[]>([]);

  const learned = useMemo(() => learnFormat(codes), [codes]);
  const showFields = useMemo(() => {
    const keys = new Set<ShowKey>(['code']);
    for (const r of rows) {
      const k = r.keep ? SHOW[r.role] : undefined;
      if (k) keys.add(k);
    }
    return [...keys];
  }, [rows]);

  /** Match a learned column to a printed value, so most mappings fill themselves. */
  const guessColumns = (r: Row[], c: string[]) => {
    const l = learnFormat(c);
    if (l.kind !== 'pattern') return [];
    return l.columns.map((col) => {
      const v = col.values[0] ?? '';
      const hit = r.find((x) => x.keep && SCAN[x.role] && same(x.text, v));
      return hit ? (SCAN[hit.role] ?? col.guess) : col.guess;
    });
  };

  const choose = async (file: File | undefined) => {
    if (!file) return;
    setBusy(true);
    setNote('');
    try {
      const shot = await jpeg(file);
      setPhoto(shot.url);
      const seen = await decode(shot.bitmap);
      const found = [...new Set([...codes, ...seen.codes])].slice(0, 6);
      setCodes(found);
      if (seen.format) setCode(seen.format);
      let next: Row[] = [];
      if (readerReady) {
        try {
          const reply = (await read({
            action: 'look',
            data: shot.data,
            codes: found,
          })) as { look: LabelLook };
          const look = reply.look;
          setShape(look.shape);
          if (!seen.format && look.code !== 'none' && look.code !== 'other')
            setCode(look.code);
          if (look.currency) setCurrency(look.currency);
          next = look.fields.map((f) => ({
            role: f.role,
            text: f.text,
            keep: f.role !== 'other',
          }));
          if (look.aspect)
            setHint(
              t(
                `Your label looks about ${look.aspect.toFixed(1)} times as wide as it is tall. Measure one to set the size.`,
                `आपका लेबल ऊँचाई से लगभग ${look.aspect.toFixed(1)} गुना चौड़ा दिखता है। साइज़ के लिए एक नापें।`,
              ),
            );
        } catch {
          setNote(
            t(
              'Could not read the photo this time. Fill in what is printed below.',
              'इस बार फ़ोटो नहीं पढ़ी गई। नीचे जो छपा है भरें।',
            ),
          );
        }
      }
      if (!next.length)
        next = [
          { role: 'item', text: '', keep: true },
          { role: 'article', text: '', keep: true },
          { role: 'rate', text: '', keep: true },
        ];
      setRows(next);
      setMap(guessColumns(next, found));
      setStep('check');
    } catch {
      setNote(
        t(
          'That photo could not be opened. Try another.',
          'वह फ़ोटो नहीं खुली। दूसरी आज़माएँ।',
        ),
      );
    } finally {
      setBusy(false);
    }
  };

  const addCode = () => {
    const c = typed.trim();
    if (!c) return;
    const next = [...new Set([...codes, c])].slice(0, 6);
    setCodes(next);
    setMap(guessColumns(rows, next));
    setTyped('');
  };

  const mmW = Number(w),
    mmH = Number(h),
    cols = Math.max(1, Math.min(4, Number(across) || 1));
  const sizeOk = mmW >= 10 && mmW <= 200 && mmH >= 8 && mmH <= 300;
  const preset = PRESETS.find(
    (p) =>
      p.cfg.w === mmW &&
      p.cfg.h === mmH &&
      (p.cfg.cols ?? 1) === cols &&
      (p.cfg.shape ?? 'rect') === shape,
  );
  const twin: Profile = {
    ...profile,
    preset:
      preset && (PROFILE_PRESET_KEYS as readonly string[]).includes(preset.key)
        ? (preset.key as Profile['preset'])
        : 'custom',
    shape,
    symbology: code,
    cur: currency.slice(0, 4),
    showFields,
    ...(preset
      ? {}
      : { customW: mmW, customH: mmH, customCols: cols, customRows: 1 }),
  };

  // Rate in the code: the printed rate ÷ the code's rate column (36000 → ₹360).
  const pattern: Pattern | undefined = useMemo(() => {
    if (learned.kind !== 'pattern') return;
    const p = toPattern(learned, t('Our old labels', 'हमारे पुराने लेबल'), map);
    const rateCol = map.indexOf('rate');
    const printed = rows.find((r) => r.keep && r.role === 'rate');
    const inCode = Number(digits(learned.columns[rateCol]?.values[0] ?? ''));
    const onLabel = Number(digits(printed?.text ?? ''));
    if (rateCol >= 0 && inCode > 0 && onLabel > 0) {
      const ratio = Math.round(inCode / onLabel);
      if ([1, 10, 100, 1000].includes(ratio)) p.rateDiv = ratio;
    }
    return p;
    // t is stable for a render; learned, map and rows drive the result.
  }, [learned, map, rows, hi]);

  const preview = useMemo(() => {
    if (!sizeOk) return null;
    try {
      const pick = (r: LabelRole) => rows.find((x) => x.role === r)?.text;
      return {
        cfg: layout(shop, twin),
        p: {
          id: 'twin',
          code: sample?.sku ?? 'NV-0001',
          item: pick('item') || sample?.name || t('Kundan set', 'कुंदन सेट'),
          type: 'PCS',
          style: pick('article') || sample?.article || '',
          color: sample?.colour ?? '',
          tk: '',
          rate: (Number(digits(pick('rate') ?? '')) || 36000) * 100,
          size: pick('size'),
          purity: pick('purity'),
          gross_wt: pick('weight'),
          cost_code: 'ABX',
        },
      };
    } catch {
      return null;
    }
  }, [sizeOk, shop, twin, rows, sample]);

  const wordOk =
    /^[A-Z]{10}$/.test(word) && new Set(word.split('')).size === 10;
  const wantsCost = rows.some((r) => r.keep && r.role === 'cost_code');

  const saveAll = async () => {
    setBusy(true);
    setNote('');
    const done: string[] = [];
    try {
      await act({ action: 'printer', counter, version, profile: twin });
      done.push(
        t('Label design saved for this counter', 'इस काउंटर का लेबल डिज़ाइन सेव'),
      );
      if (pattern) {
        try {
          const url = '/api/me/billing/' + org;
          const view = (await accountRequest(url, 'POST', {
            action: 'view',
            query: '',
          })) as { version: number; config: { scanPatterns?: Pattern[] } };
          const list = (view.config.scanPatterns ?? []).filter(
            (p) => p.name !== pattern.name,
          );
          await accountRequest(url, 'POST', {
            action: 'settings',
            version: view.version,
            config: { ...view.config, scanPatterns: [...list, pattern] },
          });
          done.push(
            t(
              'Old labels now scan at the counter',
              'पुराने लेबल अब काउंटर पर स्कैन होंगे',
            ),
          );
        } catch {
          done.push(
            t(
              'Scan format not saved: open Billing → Settings → Barcode scanner to teach it.',
              'स्कैन फ़ॉर्मेट सेव नहीं हुआ: बिलिंग → सेटिंग → बारकोड स्कैनर में सिखाएँ।',
            ),
          );
        }
      }
      if (wantsCost && owner && wordOk && rules) {
        try {
          await act({
            action: 'settings',
            version: rules.version,
            config: rules.config,
            key: word,
          });
          done.push(t('Cost code word saved', 'कॉस्ट कोड शब्द सेव'));
        } catch {
          done.push(
            t(
              'Cost code word not saved: set it in Shop rules.',
              'कॉस्ट कोड शब्द सेव नहीं हुआ: दुकान नियम में डालें।',
            ),
          );
        }
      }
      setSaved(done);
      setStep('done');
    } catch {
      setNote(
        t(
          'Could not save. Check you can change label settings.',
          'सेव नहीं हुआ। देखें कि आप लेबल सेटिंग बदल सकते हैं।',
        ),
      );
    } finally {
      setBusy(false);
    }
  };

  if (!open)
    return (
      <section
        className="label-twin twin-closed"
        id="label-twin"
        aria-labelledby="twin-title"
      >
        <div className="twin-bar">
          <span className="new-pill">{t('New', 'नया')}</span>
          <b id="twin-title">{t('Copy my label', 'मेरा लेबल कॉपी करें')}</b>
          <span className="twin-bar-text">
            {t(
              'Photograph a label you use. Billing scans it and new stock prints the same.',
              'अपने लेबल की फ़ोटो लें। बिलिंग उसे स्कैन करेगी और नया माल वैसा ही छपेगा।',
            )}
          </span>
          <button
            type="button"
            className="twin-secondary"
            onClick={() => setOpen(true)}
          >
            {t('Start', 'शुरू करें')}
          </button>
        </div>
      </section>
    );
  return (
    <section
      className="label-twin"
      id="label-twin"
      aria-labelledby="twin-title"
    >
      <div className="twin-head">
        <span className="new-pill">{t('New', 'नया')}</span>
        <h2 id="twin-title">{t('Copy my label', 'मेरा लेबल कॉपी करें')}</h2>
        <p>
          {t(
            'Photograph a label you already use. Newvora learns to scan it for billing, and prints new stock just like it from your purchase bills.',
            'जो लेबल आप पहले से लगाते हैं उसकी फ़ोटो लें। Newvora उसे बिलिंग में स्कैन करना सीखता है, और खरीद बिल से नए माल पर वैसे ही लेबल छापता है।',
          )}
        </p>
        <ol className="twin-steps" aria-label={t('Steps', 'कदम')}>
          {[
            t('Photo', 'फ़ोटो'),
            t('Check details', 'जानकारी जाँचें'),
            t('Ready', 'तैयार'),
          ].map((s, i) => (
            <li
              key={s}
              aria-current={
                ['photo', 'check', 'done'][i] === step ? 'step' : undefined
              }
              className={
                ['photo', 'check', 'done'].indexOf(step) >= i ? 'on' : ''
              }
            >
              <span>{i + 1}</span>
              {s}
            </li>
          ))}
        </ol>
      </div>

      {step === 'photo' && (
        <div className="twin-photo">
          <label className="twin-drop">
            <input
              type="file"
              accept="image/*"
              capture="environment"
              disabled={busy || !canSave}
              onChange={(e) => void choose(e.target.files?.[0])}
            />
            <b>
              {busy
                ? t('Reading your label…', 'आपका लेबल पढ़ रहे हैं…')
                : t('Take or choose a photo', 'फ़ोटो लें या चुनें')}
            </b>
            <small>
              {t(
                'One clear label, flat, filling most of the photo. Several labels of the same kind is even better.',
                'एक साफ़ लेबल, सीधा, फ़ोटो में बड़ा। एक ही तरह के कई लेबल और भी अच्छे।',
              )}
            </small>
          </label>
          {!readerReady && (
            <p className="twin-note">
              {t(
                'Photo reading is off for this shop, so you will fill in what is printed yourself.',
                'इस दुकान में फ़ोटो पढ़ना बंद है, इसलिए जो छपा है आप भरेंगे।',
              )}{' '}
              {owner && (
                <button type="button" className="twin-link" onClick={openRules}>
                  {t('Turn it on in Shop rules', 'दुकान नियम में चालू करें')}
                </button>
              )}
            </p>
          )}
          {!canSave && (
            <p className="twin-note">
              {t(
                'Ask the owner for permission to change label designs.',
                'लेबल डिज़ाइन बदलने की अनुमति मालिक से लें।',
              )}
            </p>
          )}
        </div>
      )}

      {step === 'check' && (
        <div className="twin-check">
          <figure className="twin-figure">
            {photo && <img src={photo} alt={t('Your label', 'आपका लेबल')} />}
            <figcaption>{t('Your label', 'आपका लेबल')}</figcaption>
          </figure>
          <div className="twin-form">
            <fieldset>
              <legend>{t('What is printed', 'क्या छपा है')}</legend>
              {rows.map((r, i) => (
                <div key={i} className="twin-row">
                  <input
                    type="checkbox"
                    aria-label={t('Print this on new labels', 'नए लेबल पर छापें')}
                    checked={r.keep}
                    onChange={(e) =>
                      setRows(
                        rows.map((x, j) =>
                          j === i ? { ...x, keep: e.target.checked } : x,
                        ),
                      )
                    }
                  />
                  <select
                    aria-label={t('What this is', 'यह क्या है')}
                    value={r.role}
                    onChange={(e) =>
                      setRows(
                        rows.map((x, j) =>
                          j === i
                            ? { ...x, role: e.target.value as LabelRole }
                            : x,
                        ),
                      )
                    }
                  >
                    {(Object.keys(ROLE_NAMES) as LabelRole[]).map((k) => (
                      <option key={k} value={k}>
                        {ROLE_NAMES[k][hi ? 1 : 0]}
                      </option>
                    ))}
                  </select>
                  <input
                    aria-label={t('As printed', 'जैसा छपा')}
                    value={r.text}
                    placeholder={t('As printed', 'जैसा छपा')}
                    onChange={(e) =>
                      setRows(
                        rows.map((x, j) =>
                          j === i ? { ...x, text: e.target.value } : x,
                        ),
                      )
                    }
                  />
                </div>
              ))}
              <button
                type="button"
                className="twin-link"
                onClick={() =>
                  setRows([...rows, { role: 'other', text: '', keep: true }])
                }
              >
                + {t('Add a line', 'लाइन जोड़ें')}
              </button>
            </fieldset>

            <fieldset>
              <legend>{t('Size and shape', 'साइज़ और आकार')}</legend>
              <p className="twin-help">
                {hint ||
                  t(
                    'A photo cannot show real size. Measure one label with a ruler.',
                    'फ़ोटो से असली साइज़ नहीं पता चलता। रूलर से एक लेबल नापें।',
                  )}
              </p>
              <div className="twin-grid">
                <label>
                  {t('Shape', 'आकार')}
                  <select
                    value={shape}
                    onChange={(e) => setShape(e.target.value as Shape)}
                  >
                    <option value="rect">{t('Rectangle', 'आयताकार')}</option>
                    <option value="rat-tail">
                      {t('Rat-tail tag', 'रैट-टेल टैग')}
                    </option>
                    <option value="dumbbell">
                      {t('Dumbbell tag', 'डंबल टैग')}
                    </option>
                  </select>
                </label>
                <label>
                  {t('Width (mm)', 'चौड़ाई (mm)')}
                  <input
                    inputMode="decimal"
                    value={w}
                    onChange={(e) => setW(e.target.value)}
                  />
                </label>
                <label>
                  {t('Height (mm)', 'ऊँचाई (mm)')}
                  <input
                    inputMode="decimal"
                    value={h}
                    onChange={(e) => setH(e.target.value)}
                  />
                </label>
                <label>
                  {t('Labels across', 'एक लाइन में लेबल')}
                  <select
                    value={across}
                    onChange={(e) => setAcross(e.target.value)}
                  >
                    {['1', '2', '3', '4'].map((n) => (
                      <option key={n}>{n}</option>
                    ))}
                  </select>
                </label>
              </div>
              <div className="twin-picks">
                {[
                  ['rat-tail', 81, 12],
                  ['rat-tail', 90, 12],
                  ['dumbbell', 50, 12],
                  ['rect', 50, 25],
                  ['rect', 38, 25],
                  ['rect', 40, 30],
                ]
                  .filter(([s]) => s === shape)
                  .map(([s, a, b]) => (
                    <button
                      key={`${s}${a}${b}`}
                      type="button"
                      onClick={() => {
                        setW(String(a));
                        setH(String(b));
                      }}
                    >
                      {a} × {b} mm
                    </button>
                  ))}
              </div>
              <div className="twin-grid">
                <label>
                  {t('Code on the label', 'लेबल पर कोड')}
                  <select
                    value={code}
                    onChange={(e) => setCode(e.target.value as Code)}
                  >
                    <option value="qr">QR</option>
                    <option value="code128">
                      {t('Barcode (Code 128)', 'बारकोड (Code 128)')}
                    </option>
                    <option value="ean13">EAN-13</option>
                  </select>
                </label>
                <label>
                  {t('Money sign', 'पैसे का चिह्न')}
                  <input
                    value={currency}
                    maxLength={4}
                    onChange={(e) => setCurrency(e.target.value)}
                  />
                </label>
              </div>
            </fieldset>

            {wantsCost && owner && (
              <fieldset>
                <legend>{t('Your cost code', 'आपका कॉस्ट कोड')}</legend>
                <p className="twin-help">
                  {t(
                    'Type your 10-letter code word, one letter for each digit 1 2 3 4 5 6 7 8 9 0. Only you see it; new labels print the cost in your letters.',
                    'अपना 10 अक्षर का कोड शब्द लिखें, अंक 1 2 3 4 5 6 7 8 9 0 के लिए एक-एक अक्षर। सिर्फ़ आप देखते हैं; नए लेबल पर कीमत आपके अक्षरों में छपेगी।',
                  )}
                </p>
                <input
                  className="twin-word"
                  value={word}
                  maxLength={10}
                  autoComplete="off"
                  aria-label={t('Cost code word', 'कॉस्ट कोड शब्द')}
                  onChange={(e) =>
                    setWord(e.target.value.toUpperCase().replace(/[^A-Z]/g, ''))
                  }
                />
                {word && !wordOk && (
                  <small className="twin-warn">
                    {t('Use 10 different letters.', '10 अलग-अलग अक्षर लिखें।')}
                  </small>
                )}
              </fieldset>
            )}

            <fieldset>
              <legend>{t('Scanning at the counter', 'काउंटर पर स्कैन')}</legend>
              {codes.length === 0 ? (
                <p className="twin-help">
                  {t(
                    'The code was not read from the photo. Scan two or three of your labels here with your barcode scanner.',
                    'फ़ोटो से कोड नहीं पढ़ा गया। अपने बारकोड स्कैनर से यहाँ दो-तीन लेबल स्कैन करें।',
                  )}
                </p>
              ) : (
                <ul className="twin-codes">
                  {codes.map((c) => (
                    <li key={c}>
                      <code>{c}</code>
                    </li>
                  ))}
                </ul>
              )}
              <div className="twin-scan">
                <input
                  value={typed}
                  placeholder={t(
                    'Scan another label, then Enter',
                    'एक और लेबल स्कैन करें, फिर Enter',
                  )}
                  onChange={(e) => setTyped(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      addCode();
                    }
                  }}
                />
                <button
                  type="button"
                  onClick={addCode}
                  disabled={!typed.trim()}
                >
                  {t('Add', 'जोड़ें')}
                </button>
              </div>
              {learned.kind === 'pattern' && (
                <div className="twin-cols">
                  <p className="twin-help">
                    {t(
                      'Each part of your code, and what it holds:',
                      'आपके कोड का हर हिस्सा, और उसमें क्या है:',
                    )}
                  </p>
                  {learned.columns.map((col, i) => (
                    <label key={i}>
                      <code>{col.values.join(' · ')}</code>
                      <select
                        value={map[i] ?? ''}
                        onChange={(e) =>
                          setMap(
                            learned.columns.map((_, j) =>
                              j === i
                                ? (e.target.value as Field | '')
                                : (map[j] ?? ''),
                            ),
                          )
                        }
                      >
                        {(Object.keys(SCAN_NAMES) as (Field | '')[]).map(
                          (k) => (
                            <option key={k} value={k}>
                              {SCAN_NAMES[k][hi ? 1 : 0]}
                            </option>
                          ),
                        )}
                      </select>
                    </label>
                  ))}
                </div>
              )}
              {learned.kind === 'code' && codes.length > 0 && (
                <p className="twin-help ok">
                  {t(
                    'Each label carries one code. Link each code to its item once (Catalogue → Existing barcode / QR codes) and it bills from then on.',
                    'हर लेबल पर एक कोड है। हर कोड को एक बार उसके आइटम से जोड़ें (कैटलॉग → पुराने बारकोड / QR कोड), फिर बिल होगा।',
                  )}
                </p>
              )}
              {learned.kind === 'mixed' && codes.length > 1 && (
                <p className="twin-warn">
                  {t(
                    'These codes are of different kinds. Scan one kind of label at a time.',
                    'ये कोड अलग-अलग तरह के हैं। एक बार में एक तरह का लेबल स्कैन करें।',
                  )}
                </p>
              )}
            </fieldset>

            <div className="twin-preview">
              <div>
                <b>{t('Your new label', 'आपका नया लेबल')}</b>
                {preview ? (
                  <div className="twin-svg">
                    <LabelView cfg={preview.cfg} p={preview.p} />
                  </div>
                ) : (
                  <p className="twin-help">
                    {t('Enter the size to see it.', 'देखने के लिए साइज़ भरें।')}
                  </p>
                )}
              </div>
            </div>

            {note && <p className="twin-note">{note}</p>}
            <div className="twin-actions">
              <button
                type="button"
                className="twin-secondary"
                onClick={() => setStep('photo')}
              >
                {t('Another photo', 'दूसरी फ़ोटो')}
              </button>
              <button
                type="button"
                className="twin-primary"
                disabled={
                  busy || !sizeOk || (wantsCost && owner && !!word && !wordOk)
                }
                onClick={() => void saveAll()}
              >
                {busy
                  ? t('Saving…', 'सेव हो रहा है…')
                  : t('Save and use this label', 'सेव करें और यह लेबल लगाएँ')}
              </button>
            </div>
          </div>
        </div>
      )}

      {step === 'done' && (
        <div className="twin-done" role="status">
          <ul>
            {saved.map((s) => (
              <li key={s}>✓ {s}</li>
            ))}
          </ul>
          <div className="twin-actions">
            <button
              type="button"
              className="twin-primary"
              onClick={openPurchase}
            >
              {t('Print from a purchase bill →', 'खरीद बिल से छापें →')}
            </button>
            <button
              type="button"
              className="twin-secondary"
              onClick={() => setStep('photo')}
            >
              {t('Copy another label', 'दूसरा लेबल कॉपी करें')}
            </button>
          </div>
          <p className="twin-help">
            {t(
              'Print one test label first and scan it at Billing before printing a batch.',
              'बैच से पहले एक टेस्ट लेबल छापें और बिलिंग में स्कैन करें।',
            )}
          </p>
        </div>
      )}
    </section>
  );
}
