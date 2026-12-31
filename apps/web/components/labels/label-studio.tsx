'use client';

import {
  blankProduct,
  buildAlignmentRulerSvg,
  buildDirectPrintJob,
  DEFAULT_PRN_TEMPLATE,
  isWebSerialSupported,
  type Job,
  type LabelCfg,
  LabelView,
  layout,
  listQzPrinters,
  mediaSize,
  PRESETS,
  printQzRaw,
  printWebSerialRaw,
  type Product,
  type Profile,
  profile as profileSchema,
  PROFILE_SHOW_FIELD_KEYS,
  stickerProof,
  validateLabelBitmapJob,
  validateLabelGeometry,
} from '@mba/labels';
import { useEffect, useMemo, useState } from 'react';

import { playSfx } from '../../lib/sfx';
import { AlignmentGuide } from './alignment-guide';
import { StickerReference } from './sticker-reference';
type ShowFieldKey = (typeof PROFILE_SHOW_FIELD_KEYS)[number];

const COUNTER_CHIPS = ['Main', 'Showroom 1', 'Wholesale', 'Jewellery Bench'];

const DEFAULT_SHOW_FIELDS: ShowFieldKey[] = [
  'item',
  'style',
  'rate',
  'qty',
  'cost_code',
  'line',
];

const FIELD_LABELS: Record<ShowFieldKey, [string, string]> = {
  item: ['Item name', 'आइटम नाम'],
  shop: ['Shop name', 'दुकान नाम'],
  style: ['Article / Style', 'आर्टिकल / स्टाइल'],
  color: ['Colour', 'रंग'],
  rate: ['Selling rate', 'बिक्री दर'],
  tk: ['TK', 'TK'],
  code: ['SKU code', 'SKU कोड'],
  qty: ['Pack qty', 'पैक मात्रा'],
  cost_code: ['Cost code', 'लागत कोड'],
  line: ['Bill line box', 'बिल लाइन'],
  ref: ['Entry ref', 'एंट्री रेफ'],
  collection: ['Collection', 'कलेक्शन'],
  material: ['Material', 'मटीरियल'],
  mrp: ['MRP', 'MRP'],
  gross_wt: ['Gross wt', 'कुल वजन'],
  net_wt: ['Net wt', 'नेट वजन'],
  purity: ['Purity (916/18K)', 'शुद्धता'],
  huid: ['HUID', 'HUID'],
  size: ['Ring / Bangle size', 'साइज'],
  polish: ['Polish', 'पॉलिश'],
};

const SAMPLE_PREVIEW_PRODUCT: Product = {
  ...blankProduct(),
  id: '00000000-0000-7000-8000-000000000001',
  code: 'RNG-104',
  item: 'Kundan Ring',
  type: 'PCS',
  style: 'KDN-22',
  color: 'GOLD',
  tk: '22',
  rate: 245000,
  mrp: 295000,
  cost_code: 'ABBC',
  pack: 1,
  gross_wt: '4.80g',
  net_wt: '4.10g',
  purity: '22K 916',
  huid: 'H9A2B4',
  size: '14',
  polish: 'ANTIQUE',
  collection: 'Bridal',
  material: 'Gold Brass',
};

function draftFromProfile(saved: Profile): Profile {
  const showFields: ShowFieldKey[] = saved.showFields
    ? [...saved.showFields]
    : saved.showShop
      ? [...DEFAULT_SHOW_FIELDS, 'shop']
      : [...DEFAULT_SHOW_FIELDS];
  return {
    ...saved,
    dpi: saved.dpi ?? 203,
    protocol: saved.protocol ?? 'tspl',
    transport: saved.transport ?? (saved.printer ? 'qz' : 'browser'),
    baudRate: saved.baudRate ?? 9600,
    mediaSensor: saved.mediaSensor ?? 'gap',
    symbology: saved.symbology ?? 'qr',
    payloadMode: saved.payloadMode ?? 'shop',
    layoutMode: saved.layoutMode ?? 'shop',
    disguise: saved.disguise ?? 'cipher',
    fakeLetters: saved.fakeLetters ?? 'Z',
    cur: saved.cur ?? '₹',
    startCell: saved.startCell ?? 0,
    showFields,
  };
}

export function LabelStudio({
  shop,
  counter,
  savedProfile,
  deviceVersion,
  printers,
  locale,
  onSelectCounter,
  onFoundPrinters,
  onSaveProfile,
  onBrowserPrint,
  onWork,
  onSay,
}: {
  shop: string;
  counter: string;
  savedProfile: Profile;
  deviceVersion: number;
  printers: string[];
  locale: string;
  onSelectCounter: (next: string) => void;
  onFoundPrinters: (names: string[]) => void;
  onSaveProfile: (parsed: Profile) => Promise<void>;
  onBrowserPrint: (cfg: LabelCfg, jobs: Job[]) => Promise<void>;
  onWork: (fn: () => Promise<void>) => Promise<void>;
  onSay: (msg: string) => void;
}) {
  const bi = (en: string, hi: string) => (locale === 'hi' ? hi : en);
  const [draft, setDraft] = useState<Profile>(() =>
    draftFromProfile(savedProfile),
  );
  const [rulerPreview, setRulerPreview] = useState(false);

  useEffect(() => {
    setDraft(draftFromProfile(savedProfile));
  }, [savedProfile, deviceVersion, counter]);

  const patch = (next: Partial<Profile>) =>
    setDraft((prev) => ({ ...prev, ...next }));

  const activeFields = useMemo(
    () => new Set<ShowFieldKey>(draft.showFields ?? DEFAULT_SHOW_FIELDS),
    [draft.showFields],
  );

  const toggleField = (field: ShowFieldKey) => {
    const next = new Set(activeFields);
    if (next.has(field)) next.delete(field);
    else next.add(field);
    const ordered = PROFILE_SHOW_FIELD_KEYS.filter((k) => next.has(k));
    patch({
      showFields: ordered,
      showShop: field === 'shop' ? next.has('shop') : draft.showShop,
    });
  };

  const liveCfg = useMemo(
    () => layout(shop || 'Sample Jewels', draft),
    [shop, draft],
  );

  const [trial, setTrial] = useState(''),
    [samplePack, setSamplePack] = useState('1'),
    [scanBack, scan] = useState('');
  const usePreset = (key: Profile['preset']) => {
    const presetCfg = PRESETS.find((x) => x.key === key)?.cfg;
    patch({
      preset: key,
      rollLimitMm: undefined,
      customRows: undefined,
      startCell: 0,
      ...(presetCfg?.mode === 'sheet' ? { transport: 'browser' as const } : {}),
      offX: presetCfg?.offX ?? 0,
      offY: presetCfg?.offY ?? 0,
      shape: presetCfg?.shape ?? 'rect',
      printableW: presetCfg?.printableW,
      neckW: presetCfg?.neckW,
      foldFlip: presetCfg?.foldFlip,
      customW: key === 'custom' ? (draft.customW ?? 50) : undefined,
      customH: key === 'custom' ? (draft.customH ?? 25) : undefined,
      customCols: key === 'custom' ? (draft.customCols ?? 1) : undefined,
      customGapX: key === 'custom' ? (draft.customGapX ?? 2) : undefined,
      customGapY: key === 'custom' ? (draft.customGapY ?? 2.5) : undefined,
    });
  };
  const setFormat = (symbology: NonNullable<Profile['symbology']>) => {
    setTrial('');
    setSamplePack('1');
    scan('');
    patch({ symbology, payloadMode: symbology === 'qr' ? 'shop' : 'sku' });
  };
  const sampleJob: Job = useMemo(
    () => ({
      p: {
        ...SAMPLE_PREVIEW_PRODUCT,
        code:
          trial.trim() ||
          (liveCfg.symbology === 'ean13'
            ? '8901234567890'
            : liveCfg.symbology === 'code128'
              ? 'ABC123DEF456'
              : SAMPLE_PREVIEW_PRODUCT.code),
      },
      qtyOnLabel: liveCfg.symbology === 'ean13' ? 1 : Number(samplePack),
      copies: 1,
      line: '1',
      labelIndex: 0,
    }),
    [liveCfg.symbology, trial, samplePack],
  );
  const result = useMemo(() => {
    try {
      if (liveCfg.symbology !== 'ean13' && !/^[1-9]\d{0,3}$/.test(samplePack))
        return {
          message: bi(
            'Choose 1 to 9999 pieces per test sticker.',
            'टेस्ट स्टिकर के लिए 1 से 9999 पीस चुनें।',
          ),
        };
      if (liveCfg.transport !== 'browser') {
        if (liveCfg.protocol === 'prn') {
          validateLabelGeometry(liveCfg);
          return {
            message: bi(
              'Check custom PRN output on the actual printer.',
              'PRN प्रिंटर पर जाँचें।',
            ),
            custom: true,
          };
        }
        validateLabelBitmapJob(liveCfg, [sampleJob]);
      }
      return stickerProof(liveCfg, sampleJob);
    } catch (e) {
      return {
        message: e instanceof Error ? e.message : 'Check the selected size.',
      };
    }
  }, [liveCfg, sampleJob, locale, samplePack]);
  const blocked =
    ('message' in result && !result.custom) ||
    !profileSchema.safeParse(draft).success;
  useEffect(() => scan(''), [liveCfg, trial, samplePack]);
  const rulerSvg = useMemo(() => buildAlignmentRulerSvg(liveCfg), [liveCfg]);

  const printSample = async () => {
    if (blocked) return;
    const transport = liveCfg.transport ?? 'browser';
    if (transport === 'browser') {
      await onBrowserPrint(liveCfg, [sampleJob]);
      return;
    }
    const bytes = await buildDirectPrintJob(liveCfg, [sampleJob]);
    if (transport === 'serial') {
      await printWebSerialRaw(bytes, liveCfg.baudRate ?? 9600);
      onSay(
        bi(
          `Test sticker sent over USB Serial (${liveCfg.protocol?.toUpperCase()} @ ${liveCfg.dpi} DPI).`,
          `USB सीरियल से टेस्ट स्टिकर भेजा गया (${liveCfg.protocol?.toUpperCase()}).`,
        ),
      );
      return;
    }
    await printQzRaw(liveCfg.qzPrinter || '', bytes);
    onSay(
      bi(
        `Test sticker sent to ${liveCfg.qzPrinter}.`,
        `टेस्ट स्टिकर ${liveCfg.qzPrinter} पर भेजा गया।`,
      ),
    );
  };

  const printCalibrationRuler = () => {
    const paper = mediaSize(liveCfg);
    if (!rulerSvg) return;
    const pageSize = liveCfg.driverPaper
      ? ''
      : `size:${paper.width}mm ${paper.height}mm;`;
    const popup = window.open('', '_blank', 'width=680,height=380');
    if (!popup) {
      onSay(
        bi(
          'Allow popups to print the 1:1 millimeter alignment ruler.',
          'कैलिब्रेशन रूलर प्रिंट करने के लिए पॉपअप की अनुमति दें।',
        ),
      );
      return;
    }
    popup.document.write(
      `<!doctype html><html><head><title>Calibration Ruler</title><style>@page{${pageSize}margin:0}html,body{margin:0;padding:0;background:#fff}svg{display:block;max-width:none;${liveCfg.driverPaper ? 'overflow:hidden;' : ''}}</style></head><body>${rulerSvg}<script>window.onload=()=>{window.print();}</script></body></html>`,
    );
    popup.document.close();
  };

  return (
    <section className="setupWizard">
      <div className="flexLine" style={{ justifyContent: 'space-between' }}>
        <div>
          <h3>{bi('Label & Printer Studio', 'लेबल और प्रिंटर स्टूडियो')}</h3>
          <p className="sm mut">
            {bi(
              'Each counter keeps its own printer and sticker settings.',
              'हर काउंटर और प्रिंटर के लिए अलग प्रोफ़ाइल (TSC, TVS, Zebra, Xprinter, A4)।',
            )}
          </p>
        </div>
        <div className="flexLine">
          {COUNTER_CHIPS.map((c) => (
            <button
              key={c}
              type="button"
              aria-pressed={counter === c}
              onClick={() => onSelectCounter(c)}
            >
              {c}
            </button>
          ))}
        </div>
      </div>

      <div
        className="code-mode"
        role="group"
        aria-label={bi('Code type', 'कोड प्रकार')}
      >
        {(['code128', 'ean13', 'qr'] as const).map((key) => (
          <button
            key={key}
            type="button"
            aria-pressed={draft.symbology === key}
            onClick={() => setFormat(key)}
          >
            <svg
              aria-hidden="true"
              width="32"
              height="26"
              viewBox="0 0 32 26"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
            >
              <path
                d={
                  key === 'qr'
                    ? 'M3 2h8v8H3zM19 2h8v8h-8zM3 16h8v8H3zM17 14v5h6v5m5-10v5m-12 4h3M6 6h2m14 0h2M6 20h2'
                    : 'M2 2v22M6 2v18m3-18v18m4-18v18m2-18v18m4-18v18m4-18v18m2-18v18m5-18v22'
                }
              />
            </svg>
            <span>
              {key === 'qr' ? 'QR' : key === 'code128' ? 'Code 128' : 'EAN-13'}
              <small>
                {key === 'qr'
                  ? bi('Phone or 2D', 'फ़ोन या 2D')
                  : key === 'code128'
                    ? bi('SKU · laser scanner', 'SKU · लेज़र स्कैनर')
                    : bi('Single item · 13 digits', '13 अंक')}
              </small>
            </span>
          </button>
        ))}
      </div>

      {/* Preview and calibration controls */}
      <div className="studio-preview">
        <div>
          <p className="sm mut" style={{ marginBottom: '6px' }}>
            {bi(
              `Label preview (${liveCfg.w} × ${liveCfg.h} mm · ${liveCfg.cols} across · ${liveCfg.dpi} DPI · ${(liveCfg.protocol ?? 'tspl').toUpperCase()})`,
              `लेबल प्रिव्यू (${liveCfg.w} × ${liveCfg.h} mm · ${liveCfg.cols} कॉलम · ${liveCfg.dpi} DPI)`,
            )}
          </p>
          <div
            hidden={blocked && !rulerPreview}
            style={{
              display: blocked && !rulerPreview ? 'none' : 'inline-block',
              padding: '6px',
              background: '#fff',
              border: '1px dashed #9a9488',
              borderRadius: '6px',
              color: '#111',
              transformOrigin: 'top left',
              marginBottom: '14px',
            }}
          >
            {rulerPreview ? (
              <div
                className="grid-preview"
                dangerouslySetInnerHTML={{ __html: rulerSvg }}
              />
            ) : (
              <LabelView
                cfg={liveCfg}
                p={sampleJob.p}
                qtyOnLabel={sampleJob.qtyOnLabel}
                line="1"
              />
            )}
          </div>
        </div>

        {'message' in result ? (
          <p role="status" data-tone="warn">
            {result.message}
          </p>
        ) : (
          <p
            className="fit-state"
            data-tone={result.moduleDots < 2 ? 'warn' : 'ok'}
            role="status"
          >
            {result.moduleDots < 2
              ? bi(
                  'Fine bars. Use a wider sticker or test carefully.',
                  'पतली रेखाएँ। बड़ा स्टिकर चुनें या जाँचें।',
                )
              : bi(
                  'Artwork fits · test on paper',
                  'डिज़ाइन फिट है · प्रिंट जाँचें',
                )}{' '}
            · {result.moduleDots} {bi('dots per module', 'डॉट प्रति मॉड्यूल')}
          </p>
        )}
        <div className="flexLine" style={{ flexWrap: 'wrap', gap: '8px' }}>
          <button
            type="button"
            onClick={() =>
              patch({ offX: Number((draft.offX - 0.5).toFixed(2)) })
            }
          >
            ← X -0.5mm
          </button>
          <button
            type="button"
            onClick={() =>
              patch({ offX: Number((draft.offX + 0.5).toFixed(2)) })
            }
          >
            X +0.5mm →
          </button>
          <button
            type="button"
            onClick={() =>
              patch({ offY: Number((draft.offY - 0.5).toFixed(2)) })
            }
          >
            ↑ Y -0.5mm
          </button>
          <button
            type="button"
            onClick={() =>
              patch({ offY: Number((draft.offY + 0.5).toFixed(2)) })
            }
          >
            ↓ Y +0.5mm
          </button>
          <button type="button" onClick={() => setRulerPreview((v) => !v)}>
            {rulerPreview
              ? bi('Show label', 'लेबल देखें')
              : bi('Preview 1mm ruler', '1mm रूलर देखें')}
          </button>
          <button type="button" onClick={printCalibrationRuler}>
            {bi('Print calibration ruler', 'कैलिब्रेशन रूलर प्रिंट')}
          </button>
          <button
            type="button"
            className="strong"
            disabled={blocked}
            onClick={() => void onWork(printSample)}
          >
            {bi('Print 1 test sticker', '1 टेस्ट स्टिकर प्रिंट')}
          </button>
        </div>
        <details className="scan-proof">
          <summary>
            {bi('Test a code and scan it back', 'कोड छापकर स्कैन करें')}
          </summary>
          <p>
            {bi(
              'Print at actual size (100%). Turn off Fit to page. Check the first and last columns. Scan the sample here before printing a batch.',
              '100% पर प्रिंट करें। Fit to page बंद रखें। पहला और अंतिम कॉलम जाँचें। बैच से पहले सैंपल स्कैन करें।',
            )}
          </p>
          <label>
            {bi('Sample SKU or EAN', 'सैंपल SKU या EAN')}
            <input
              value={trial}
              maxLength={48}
              placeholder={sampleJob.p.code}
              onChange={(e) => setTrial(e.target.value)}
            />
          </label>
          {liveCfg.symbology !== 'ean13' && (
            <label>
              {bi('Pieces per test sticker', 'टेस्ट स्टिकर में पीस')}
              <input
                inputMode="numeric"
                maxLength={4}
                value={samplePack}
                onChange={(e) => setSamplePack(e.target.value)}
              />
            </label>
          )}
          {'payload' in result && (
            <>
              <p>
                {bi('Expected', 'अपेक्षित')} · <code>{result.payload}</code>
                <br />
                {sampleJob.qtyOnLabel} {bi('pcs per scan', 'पीस प्रति स्कैन')} ·{' '}
                {liveCfg.payloadMode === 'sku' || liveCfg.symbology === 'ean13'
                  ? bi('Price from item', 'आइटम का भाव')
                  : bi('Sticker price', 'स्टिकर का भाव')}
              </p>
              <label>
                {bi('Scan test sticker', 'टेस्ट स्टिकर स्कैन करें')}
                <input
                  autoComplete="off"
                  value={scanBack}
                  onChange={(e) => scan(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      playSfx(scanBack === result.payload ? 'success' : 'warn');
                      e.currentTarget.select();
                    }
                  }}
                />
              </label>
              {scanBack && (
                <p
                  role="status"
                  data-tone={scanBack === result.payload ? 'ok' : 'warn'}
                >
                  {scanBack === result.payload
                    ? bi('Code matches the sample', 'कोड सैंपल से मिला')
                    : bi(
                        'Mismatch. Check the scanner and print settings.',
                        'कोड अलग है। स्कैनर और प्रिंट सेटिंग्स जाँचें।',
                      )}
                </p>
              )}
            </>
          )}
        </details>
        <StickerReference
          applyPreset={(key) => usePreset(key as Profile['preset'])}
          hi={locale === 'hi'}
          useFormat={setFormat}
        />
      </div>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (blocked) return;
          void onWork(async () => {
            const parsed = profileSchema.parse({
              ...draft,
              showShop: activeFields.has('shop'),
              printer: draft.printer || '',
            });
            await onSaveProfile(parsed);
          });
        }}
      >
        <AlignmentGuide
          key={counter + draft.preset + draft.transport}
          cfg={liveCfg}
          draft={draft}
          patch={patch}
          print={printCalibrationRuler}
          sample={sampleJob}
          locale={locale}
        />
        {draft.symbology === 'ean13' && (
          <p className="sm">
            {bi(
              'Use an existing EAN-13 with its check digit. For new purchases with shop SKUs or packets, choose Code 128.',
              'मौजूदा 13 अंक का सही EAN चुनें। दुकान के SKU और पैकेट के लिए Code 128 चुनें।',
            )}
          </p>
        )}
        <div className="billGrid">
          <label>
            {bi('Sticker preset / roll size', 'स्टिकर रोल आकार')}
            <select
              id="label-roll"
              value={draft.preset}
              onChange={(e) => {
                usePreset(e.target.value as Profile['preset']);
              }}
            >
              {PRESETS.map((p) => (
                <option key={p.key} value={p.key}>
                  {p.name}
                </option>
              ))}
            </select>
          </label>

          <label>
            {bi('Print method (Transport)', 'प्रिंट माध्यम')}
            <select
              value={draft.transport ?? 'browser'}
              onChange={(e) =>
                patch({
                  transport: e.target.value as Profile['transport'],
                })
              }
            >
              <option value="browser">
                {bi(
                  'Browser / Windows Driver / PDF',
                  'ब्राउज़र / Windows ड्राइवर / PDF',
                )}
              </option>
              <option value="qz">
                {bi(
                  'QZ Tray (1-click silent thermal)',
                  'QZ Tray (एक-क्लिक थर्मल)',
                )}
              </option>
              <option value="serial" disabled={!isWebSerialSupported()}>
                {bi(
                  'Direct USB Serial (Chrome/Edge)',
                  'डायरेक्ट USB सीरियल (Chrome/Edge)',
                )}
              </option>
            </select>
          </label>

          <label>
            {bi('QZ Tray Printer', 'QZ Tray प्रिंटर')}
            <div className="flexLine">
              <select
                value={draft.printer}
                onChange={(e) =>
                  patch({
                    printer: e.target.value,
                    transport: e.target.value ? 'qz' : draft.transport,
                  })
                }
              >
                <option value="">
                  {bi('Use browser default', 'ब्राउज़र डिफ़ॉल्ट')}
                </option>
                {[...new Set([draft.printer, ...printers])]
                  .filter(Boolean)
                  .map((p) => (
                    <option key={p} value={p}>
                      {p}
                    </option>
                  ))}
              </select>
              <button
                type="button"
                onClick={() =>
                  void onWork(async () =>
                    onFoundPrinters(await listQzPrinters()),
                  )
                }
              >
                {bi('Find QZ', 'QZ खोजें')}
              </button>
            </div>
          </label>

          <label>
            {bi('Printer language', 'प्रिंटर भाषा')}
            <select
              value={draft.protocol ?? 'tspl'}
              onChange={(e) =>
                patch({ protocol: e.target.value as Profile['protocol'] })
              }
            >
              <option value="tspl">TSPL (TSC / TVS / Xprinter / Retsol)</option>
              <option value="zpl">ZPL II (Zebra ZD220 / ZD230 / ZT230)</option>
              <option value="prn">Custom .PRN (BarTender / NiceLabel)</option>
            </select>
          </label>

          <label>
            {bi('Head resolution (DPI)', 'प्रिंट हेड DPI')}
            <select
              value={String(draft.dpi ?? 203)}
              onChange={(e) =>
                patch({ dpi: Number(e.target.value) === 300 ? 300 : 203 })
              }
            >
              <option value="203">203 DPI (8 dots/mm — standard)</option>
              <option value="300">
                300 DPI (12 dots/mm — micro jewellery)
              </option>
            </select>
          </label>

          <label>
            {bi('Media gap sensor', 'पेपर सेंसर')}
            <select
              value={draft.mediaSensor ?? 'gap'}
              onChange={(e) =>
                patch({ mediaSensor: e.target.value as Profile['mediaSensor'] })
              }
            >
              <option value="gap">{bi('Die-cut Gap', 'गैप सेंसर')}</option>
              <option value="bline">
                {bi('Black Mark (BLINE)', 'ब्लैक मार्क')}
              </option>
              <option value="continuous">
                {bi('Continuous Roll', 'कंटीन्यूअस रोल')}
              </option>
            </select>
          </label>

          <label>
            {bi('QR / Barcode data format', 'कोड डेटा फॉर्मेट')}
            <select
              disabled={draft.symbology === 'ean13'}
              value={draft.payloadMode ?? 'shop'}
              onChange={(e) =>
                patch({ payloadMode: e.target.value as Profile['payloadMode'] })
              }
            >
              <option value="shop">
                {bi('Price + SKU + pieces', 'भाव + SKU + पीस')}
              </option>
              <option value="rungnna">
                {bi('Detailed tag (RJ1)', 'विस्तृत टैग (RJ1)')}
              </option>
              <option value="sku">
                {draft.symbology !== 'ean13'
                  ? bi('SKU + packet count where needed', 'SKU और पैकेट मात्रा')
                  : bi('SKU only', 'केवल SKU')}
              </option>
              <option value="rj2">
                {bi('Compact JSON · price in paise', 'छोटा JSON · भाव पैसे में')}
              </option>
            </select>
          </label>

          <label>
            {bi('Sticker shape / tag type', 'टैग आकार')}
            <select
              value={draft.shape ?? liveCfg.shape ?? 'rect'}
              onChange={(e) =>
                patch({ shape: e.target.value as Profile['shape'] })
              }
            >
              <option value="rect">
                {bi('Standard Rectangular', 'सामान्य चौकोर')}
              </option>
              <option value="rat-tail">
                {bi('Jewellery Rat-Tail (blank wrap tail)', 'ज्वेलरी रैट-टेल')}
              </option>
              <option value="dumbbell">
                {bi('Jewellery Dumbbell (folding dual-wing)', 'ज्वेलरी डंबल टैग')}
              </option>
            </select>
          </label>

          <label>
            {bi('Cost-code disguise', 'लागत कोड सुरक्षा')}
            <select
              value={draft.disguise ?? 'cipher'}
              onChange={(e) =>
                patch({ disguise: e.target.value as Profile['disguise'] })
              }
            >
              <option value="cipher">
                {bi('Cipher + rotating decoy letter', 'साइफर + डेकॉय अक्षर')}
              </option>
              <option value="wrap">
                {bi('Custom prefix / suffix wrap', 'कस्टम प्रिफिक्स/सफिक्स')}
              </option>
              <option value="none">
                {bi('Show cost code plain', 'सादा लागत कोड')}
              </option>
            </select>
          </label>

          <label>
            X mm
            <input
              type="number"
              step="0.01"
              min={-10}
              max={15}
              value={draft.offX}
              onChange={(e) => patch({ offX: Number(e.target.value) })}
            />
          </label>

          <label>
            Y mm
            <input
              type="number"
              step="0.01"
              min={-10}
              max={15}
              value={draft.offY}
              onChange={(e) => patch({ offY: Number(e.target.value) })}
            />
          </label>

          <label>
            {bi('Heat / Darkness (0–15)', 'डार्कनेस (0–15)')}
            <input
              type="number"
              min={0}
              max={15}
              value={draft.density}
              onChange={(e) => patch({ density: Number(e.target.value) })}
            />
          </label>

          <label>
            {bi('Print speed (1–6)', 'प्रिंट स्पीड (1–6)')}
            <input
              type="number"
              min={1}
              max={6}
              value={draft.speed}
              onChange={(e) => patch({ speed: Number(e.target.value) })}
            />
          </label>

          <label>
            {bi('Batch limit (stickers)', 'बैच सीमा')}
            <input
              type="number"
              min={0}
              max={5000}
              value={draft.batch}
              onChange={(e) => patch({ batch: Number(e.target.value) })}
            />
          </label>

          {liveCfg.mode === 'sheet' && (
            <label>
              {bi('Sheet skip blank cells', 'शीट खाली सेल छोड़ें')}
              <input
                type="number"
                min={0}
                max={200}
                value={draft.startCell ?? 0}
                onChange={(e) => patch({ startCell: Number(e.target.value) })}
              />
            </label>
          )}
        </div>

        {(liveCfg.mode === 'sheet' ||
          draft.preset === 'custom' ||
          draft.shape === 'rat-tail' ||
          draft.shape === 'dumbbell' ||
          draft.disguise === 'wrap' ||
          draft.disguise === 'cipher') && (
          <details style={{ marginBlock: '10px' }}>
            <summary>
              {bi(
                'Custom geometry, tag wings & disguise settings',
                'कस्टम आकार, टैग विंग और कोड सेटिंग्स',
              )}
            </summary>
            <div className="billGrid">
              {(draft.preset === 'custom' || liveCfg.mode === 'sheet') && (
                <>
                  <label>
                    Width (mm)
                    <input
                      type="number"
                      step="0.01"
                      min={10}
                      max={200}
                      value={draft.customW ?? liveCfg.w}
                      onChange={(e) =>
                        patch({ customW: Number(e.target.value) })
                      }
                    />
                  </label>
                  <label>
                    Height (mm)
                    <input
                      type="number"
                      step="0.01"
                      min={8}
                      max={300}
                      value={draft.customH ?? liveCfg.h}
                      onChange={(e) =>
                        patch({ customH: Number(e.target.value) })
                      }
                    />
                  </label>
                  {liveCfg.mode === 'sheet' && (
                    <label>
                      {bi('Rows down', 'कतारें')}
                      <input
                        type="number"
                        min={1}
                        max={100}
                        value={draft.customRows ?? liveCfg.rows}
                        onChange={(e) =>
                          patch({ customRows: Number(e.target.value) })
                        }
                      />
                    </label>
                  )}
                  <label>
                    Columns across
                    <input
                      type="number"
                      min={1}
                      max={20}
                      value={draft.customCols ?? liveCfg.cols}
                      onChange={(e) =>
                        patch({ customCols: Number(e.target.value) })
                      }
                    />
                  </label>
                  <label>
                    Gap X (mm)
                    <input
                      type="number"
                      step="0.01"
                      min={0}
                      max={30}
                      value={draft.customGapX ?? liveCfg.gapX}
                      onChange={(e) =>
                        patch({ customGapX: Number(e.target.value) })
                      }
                    />
                  </label>
                  <label>
                    Gap Y (mm)
                    <input
                      type="number"
                      step="0.01"
                      min={0}
                      max={30}
                      value={draft.customGapY ?? liveCfg.gapY}
                      onChange={(e) =>
                        patch({ customGapY: Number(e.target.value) })
                      }
                    />
                  </label>
                </>
              )}
              {(draft.shape ?? liveCfg.shape) === 'rat-tail' && (
                <label>
                  Printable head (mm)
                  <input
                    type="number"
                    step="0.01"
                    min={10}
                    max={150}
                    value={draft.printableW ?? liveCfg.printableW ?? 42}
                    onChange={(e) =>
                      patch({ printableW: Number(e.target.value) })
                    }
                  />
                </label>
              )}
              {(draft.shape ?? liveCfg.shape) === 'dumbbell' && (
                <>
                  <label>
                    Fold bridge neck (mm)
                    <input
                      type="number"
                      step="0.01"
                      min={2}
                      max={30}
                      value={draft.neckW ?? liveCfg.neckW ?? 6}
                      onChange={(e) => patch({ neckW: Number(e.target.value) })}
                    />
                  </label>
                  <label className="check">
                    <input
                      type="checkbox"
                      checked={draft.foldFlip ?? liveCfg.foldFlip ?? true}
                      onChange={(e) => patch({ foldFlip: e.target.checked })}
                    />
                    {bi(
                      'Rotate back wing 180° for folding',
                      'पीछे का विंग 180° घुमाएँ',
                    )}
                  </label>
                </>
              )}
              {draft.disguise === 'cipher' && (
                <label>
                  Decoy letters
                  <input
                    maxLength={26}
                    value={draft.fakeLetters ?? 'Z'}
                    onChange={(e) => patch({ fakeLetters: e.target.value })}
                  />
                </label>
              )}
              {draft.disguise === 'wrap' && (
                <>
                  <label>
                    Wrap prefix
                    <input
                      maxLength={12}
                      value={draft.disguisePrefix ?? ''}
                      onChange={(e) =>
                        patch({ disguisePrefix: e.target.value })
                      }
                    />
                  </label>
                  <label>
                    Wrap suffix
                    <input
                      maxLength={12}
                      value={draft.disguiseSuffix ?? ''}
                      onChange={(e) =>
                        patch({ disguiseSuffix: e.target.value })
                      }
                    />
                  </label>
                </>
              )}
              <label>
                {bi('Rate prefix symbol', 'रेट प्रतीक')}
                <input
                  maxLength={4}
                  value={draft.cur ?? '₹'}
                  onChange={(e) => patch({ cur: e.target.value })}
                />
              </label>
            </div>
          </details>
        )}

        <details style={{ marginBlock: '10px' }}>
          <summary>
            {bi(
              'Printed fields on sticker (Jewellery purity, HUID, Weight, MRP)',
              'स्टिकर पर दिखने वाले विवरण (शुद्धता, HUID, वजन, MRP)',
            )}
          </summary>
          <div className="billGrid">
            {PROFILE_SHOW_FIELD_KEYS.map((key) => (
              <label key={key} className="check">
                <input
                  type="checkbox"
                  checked={activeFields.has(key)}
                  onChange={() => toggleField(key)}
                />
                {bi(FIELD_LABELS[key][0], FIELD_LABELS[key][1])}
              </label>
            ))}
          </div>
        </details>

        {(draft.protocol === 'prn' || !!draft.prnTemplate) && (
          <details
            open={draft.protocol === 'prn'}
            style={{ marginBlock: '10px' }}
          >
            <summary>
              {bi(
                'Custom .PRN Command Template (BarTender / NiceLabel)',
                'कस्टम .PRN टेम्पलेट (BarTender / NiceLabel)',
              )}
            </summary>
            <p className="sm mut">
              Tokens: {'{{SHOP}}'} {'{{SKU}}'} {'{{NAME}}'} {'{{RATE}}'}{' '}
              {'{{COST_CODE}}'} {'{{PURITY}}'} {'{{HUID}}'} {'{{GROSS_WT}}'}{' '}
              {'{{NET_WT}}'} {'{{QR}}'}
            </p>
            <textarea
              rows={7}
              style={{ width: '100%', fontFamily: 'monospace' }}
              value={draft.prnTemplate ?? DEFAULT_PRN_TEMPLATE}
              onChange={(e) => patch({ prnTemplate: e.target.value })}
            />
            <button
              type="button"
              onClick={() => patch({ prnTemplate: DEFAULT_PRN_TEMPLATE })}
            >
              {bi('Reset starter .PRN template', 'डिफ़ॉल्ट .PRN टेम्पलेट')}
            </button>
          </details>
        )}

        <div className="flexLine profile-save">
          <button className="strong" type="submit" disabled={blocked}>
            {bi('Save printer & label profile', 'प्रिंटर व लेबल प्रोफ़ाइल सेव करें')}
          </button>
        </div>
      </form>
    </section>
  );
}
