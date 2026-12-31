import { useLocale, useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';

import { accountRequest } from '../account/client';
import {
  Field,
  field,
  type Props,
  rackLabel,
  readFile,
  type Result,
} from './common';
import {
  buildDesignOnboardingBatch,
  buildNormalizedCountCsv,
  type ColumnMapping,
  detectMigrationPreset,
  type MigrationField,
  parseCsvRows,
} from './migration';

const VYAPAR_SAMPLE =
  'Item Code,Item Name,Category,Colour,Sale Price,Opening Stock Qty,Rack\n' +
  'KND-101,Kundan Bridal Choker,Necklaces,Gold,1850,6,A1\n' +
  'ER-204,Pearl Chandbali Drop,Earrings,Pearl,690,12,A1\n';

const MAPPING_FIELDS: Array<[MigrationField, string, string]> = [
  ['sku', 'SKU / Item Code *', 'SKU / आइटम कोड *'],
  ['pieces', 'Stock Qty *', 'स्टॉक मात्रा *'],
  ['rack', 'Rack / Godown', 'रैक / गोदाम'],
  ['name', 'Item Name', 'आइटम का नाम'],
  ['category', 'Category', 'श्रेणी'],
  ['colour', 'Colour / Finish', 'रंग / फिनिश'],
  ['rate', 'Selling Price ₹', 'बिक्री मूल्य ₹'],
];

export function Import({ v, run }: Props) {
  const t = useTranslations('catalogue');
  const hi = useLocale() === 'hi';
  const locale = useLocale();
  const bi = (en: string, hi: string) => (locale === 'hi' ? hi : en);
  const [preview, show] = useState<Result>();
  const [pasteVal, setPasteVal] = useState('');
  const [hasFile, selectFile] = useState(false);
  const [migRaw, setMigRaw] = useState('');
  const [migRows, setMigRows] = useState<string[][]>([]);
  const [migPreset, setMigPreset] = useState('standard');
  const [mapping, setMapping] = useState<ColumnMapping>({
    sku: -1,
    name: -1,
    category: -1,
    colour: -1,
    rate: -1,
    pieces: -1,
    rack: -1,
  });
  const [defaultRackId, setDefaultRackId] = useState(v.racks[0]?.id ?? '');
  const [defaultSupplier, setDefaultSupplier] = useState('Opening Import');
  const [defaultCategory, setDefaultCategory] = useState('Jewellery');
  const [defaultColour, setDefaultColour] = useState('Gold');
  const [bulkProgress, setBulkProgress] = useState('');

  const headers = migRows[0] ?? [];
  const defaultRackCode =
    v.racks.find((r) => r.id === defaultRackId)?.code ?? v.racks[0]?.code ?? '';
  const countPreview = migRows.length
    ? buildNormalizedCountCsv(migRows, mapping, defaultRackCode)
    : undefined;
  const designPreview = migRows.length
    ? buildDesignOnboardingBatch(migRows, mapping, {
        supplier: defaultSupplier,
        category: defaultCategory,
        colour: defaultColour,
        rackId: defaultRackId || (v.racks[0]?.id ?? ''),
        rackCode: defaultRackCode,
      })
    : undefined;
  const canCreate =
    v.actions.includes('edit') &&
    v.actions.includes('price') &&
    v.actions.includes('add');

  function loadRawMigration(text: string) {
    setMigRaw(text);
    const parsed = parseCsvRows(text);
    setMigRows(parsed);
    if (parsed[0]) {
      const detected = detectMigrationPreset(parsed[0]);
      setMigPreset(detected.preset);
      setMapping(detected.mapping);
    }
    setBulkProgress('');
  }

  return (
    <>
      <form
        className="box stock-import"
        onChange={() => show(undefined)}
        onSubmit={async (e) => {
          e.preventDefault();
          if (hasFile && pasteVal.trim()) return;
          const f = new FormData(e.currentTarget);
          const file = f.get('file');
          const upload = file instanceof File && file.size > 0;
          const excel = upload && file.name.toLowerCase().endsWith('.xlsx');
          await run(
            {
              action: 'import',
              mode: field(f, 'mode'),
              reason: field(f, 'reason'),
              data: upload
                ? excel
                  ? await readFile(file)
                  : await file.text()
                : field(f, 'paste'),
              format: excel ? 'xlsx' : 'csv',
              token: preview?.token,
            },
            (r) => show(r.token ? r : undefined),
          );
        }}
      >
        <h2>{bi('Check stock before posting', 'दर्ज करने से पहले स्टॉक जाँचें')}</h2>
        <p>{t('counts')}</p>
        <div className="fields">
          <label>
            {t('action')}
            <select name="mode">
              <option value="count">{t('count')}</option>
              <option value="opening">{t('opening')}</option>
            </select>
          </label>
          <Field name="reason" />
        </div>
        <div className="stock-source">
          <div>
            <label>
              {t('file')}
              <input
                name="file"
                type="file"
                accept=".csv,.xlsx"
                onChange={(e) => selectFile(!!e.target.files?.length)}
              />
            </label>
            <a
              download="count.csv"
              href="data:text/csv;charset=utf-8,sku%2Crack%2Cpieces%0A"
            >
              {t('template')}
            </a>
          </div>
          <label>
            {t('paste')}
            <textarea
              rows={4}
              name="paste"
              value={pasteVal}
              onChange={(e) => setPasteVal(e.target.value)}
              placeholder={'sku,rack,pieces\nABC1,A1,20'}
            />
          </label>
        </div>
        {hasFile && pasteVal.trim() && (
          <p role="alert">
            {bi(
              'Use one source. Clear the pasted rows or remove the file.',
              'एक स्रोत चुनें। पेस्ट की गई पंक्तियाँ या फ़ाइल हटाएँ।',
            )}
          </p>
        )}
        {preview && (
          <div className="count-table">
            <table>
              <thead>
                <tr>
                  {['sku', 'rack', 'physical', 'held', 'delta'].map((k) => (
                    <th key={k}>{t(k)}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {preview.rows.map((r, i) => (
                  <tr key={i}>
                    <td>{r.sku}</td>
                    <td>{rackLabel(r.code, hi)}</td>
                    <td>{r.pieces}</td>
                    <td>{r.held}</td>
                    <td>{r.delta}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <button className="primary" disabled={hasFile && !!pasteVal.trim()}>
          {t(preview ? 'confirm' : 'preview')}
        </button>
      </form>

      <details className="box">
        <summary>
          <strong>
            {bi(
              'Migrate from Vyapar / Busy / Excel (5-min day-1 setup)',
              'Vyapar / Busy / Excel से 5-मिनट में डेटा लाएँ',
            )}
          </strong>
        </summary>
        <p>
          {bi(
            'Upload or paste a Vyapar, Busy, Tally, or Excel sheet. Headers are auto-mapped and validated before posting.',
            'Vyapar, Busy, Tally या Excel शीट अपलोड या पेस्ट करें। कॉलम अपने आप पहचान लिए जाएँगे।',
          )}
        </p>
        <div className="fields">
          <label>
            {bi('CSV / TSV file from Vyapar or Excel', 'CSV / TSV फ़ाइल चुनें')}
            <input
              type="file"
              accept=".csv,.tsv,.txt"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void f.text().then(loadRawMigration);
              }}
            />
          </label>
          <a
            download="vyapar-sample.csv"
            href={
              'data:text/csv;charset=utf-8,' + encodeURIComponent(VYAPAR_SAMPLE)
            }
          >
            {bi('Download Vyapar sample CSV', 'Vyapar सैंपल CSV')}
          </a>
        </div>
        <label>
          {bi(
            'Or copy rows directly from Excel / Google Sheets and paste here',
            'या Excel / Google Sheets से कॉपी करके यहाँ पेस्ट करें',
          )}
          <textarea
            rows={4}
            value={migRaw}
            onChange={(e) => loadRawMigration(e.target.value)}
            placeholder={VYAPAR_SAMPLE}
          />
        </label>
        {headers.length > 0 && (
          <>
            <p>
              {bi('Detected format', 'पहचाना गया प्रारूप')}:{' '}
              <b>{migPreset.toUpperCase()}</b> · {migRows.length - 1}{' '}
              {bi('rows', 'पंक्तियाँ')}
            </p>
            <div className="fields">
              {MAPPING_FIELDS.map(([key, labelEn, labelHi]) => (
                <label key={key}>
                  {bi(labelEn, labelHi)}
                  <select
                    value={mapping[key]}
                    onChange={(e) =>
                      setMapping((prev) => ({
                        ...prev,
                        [key]: Number(e.target.value),
                      }))
                    }
                  >
                    <option value={-1}>{bi('— Ignore —', '— छोड़ें —')}</option>
                    {headers.map((h, i) => (
                      <option key={i} value={i}>
                        {h || `Col ${i + 1}`}
                      </option>
                    ))}
                  </select>
                </label>
              ))}
              <label>
                {bi('Default rack (if blank)', 'डिफ़ॉल्ट रैक')}
                <select
                  value={defaultRackId}
                  onChange={(e) => setDefaultRackId(e.target.value)}
                >
                  {v.racks.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.code}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <div className="fields">
              <label>
                {bi('Default supplier (new items)', 'सप्लायर')}
                <input
                  value={defaultSupplier}
                  onChange={(e) => setDefaultSupplier(e.target.value)}
                />
              </label>
              <label>
                {bi('Default category', 'श्रेणी')}
                <input
                  value={defaultCategory}
                  onChange={(e) => setDefaultCategory(e.target.value)}
                />
              </label>
              <label>
                {bi('Default colour', 'रंग')}
                <input
                  value={defaultColour}
                  onChange={(e) => setDefaultColour(e.target.value)}
                />
              </label>
            </div>
            {countPreview && (
              <>
                <p>
                  {bi('Stock count validation', 'स्टॉक जाँच')}:{' '}
                  <b>{countPreview.rows.length}</b> {bi('ready', 'तैयार')} ·{' '}
                  <b>{countPreview.errors.length}</b> {bi('warnings', 'चेतावनी')}
                </p>
                {countPreview.errors.slice(0, 5).map((err) => (
                  <small
                    key={err.line + err.reason}
                    style={{ display: 'block' }}
                  >
                    Line {err.line}: {err.reason}
                  </small>
                ))}
                {countPreview.rows.length > 0 && (
                  <table>
                    <thead>
                      <tr>
                        <th>SKU</th>
                        <th>{t('rack')}</th>
                        <th>{t('pieces')}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {countPreview.rows.slice(0, 6).map((r) => (
                        <tr key={r.line}>
                          <td>{r.sku}</td>
                          <td>{r.rack}</td>
                          <td>{r.pieces}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
                <div className="fields">
                  <button
                    type="button"
                    disabled={!countPreview.rows.length}
                    onClick={async () => {
                      setPasteVal(countPreview.csv);
                      await run(
                        {
                          action: 'import',
                          mode: 'opening',
                          reason: 'Migration (' + migPreset + ')',
                          data: countPreview.csv,
                          format: 'csv',
                        },
                        (r) => show(r.token ? r : undefined),
                      );
                    }}
                  >
                    {bi(
                      `Preview ${countPreview.rows.length} opening stock rows above`,
                      `ऊपर ${countPreview.rows.length} स्टॉक पंक्तियाँ जाँचें`,
                    )}
                  </button>
                  {canCreate &&
                    designPreview &&
                    designPreview.items.length > 0 && (
                      <button
                        type="button"
                        className="accentButton"
                        onClick={async () => {
                          let created = 0;
                          let skipped = 0;
                          for (const [
                            idx,
                            item,
                          ] of designPreview.items.entries()) {
                            setBulkProgress(
                              bi(
                                `Creating ${idx + 1} / ${designPreview.items.length}: ${item.sku}…`,
                                `${idx + 1} / ${designPreview.items.length} बनाया जा रहा है: ${item.sku}…`,
                              ),
                            );
                            let variantId = '';
                            await run(
                              {
                                action: 'create',
                                name: item.name,
                                supplier: item.supplier,
                                article: item.article,
                                colour: item.colour,
                                size: '',
                                polish: '',
                                sku: item.sku,
                                aliases: [],
                                details: {
                                  category: item.category,
                                  subcategory: '',
                                  style: migPreset,
                                  tags: '',
                                },
                                pack: 1,
                                rate: item.ratePaise,
                              },
                              (res) => {
                                variantId = res.id;
                              },
                            );
                            if (variantId) {
                              created += 1;
                              if (item.pieces > 0 && item.rackId) {
                                await run({
                                  action: 'adjust',
                                  variant: variantId,
                                  rack: item.rackId,
                                  mode: 'opening',
                                  pieces: item.pieces,
                                  version: 0,
                                  reason: 'Opening migration',
                                });
                              }
                            } else {
                              skipped += 1;
                            }
                          }
                          setBulkProgress(
                            bi(
                              `Done: ${created} new designs imported (${skipped} skipped/existing).`,
                              `पूर्ण: ${created} नए डिज़ाइन जोड़े गए (${skipped} पहले से मौजूद/छूटे)।`,
                            ),
                          );
                        }}
                      >
                        {bi(
                          `Create ${designPreview.items.length} new designs + opening stock`,
                          `${designPreview.items.length} नए डिज़ाइन + शुरुआती स्टॉक बनाएँ`,
                        )}
                      </button>
                    )}
                </div>
                {bulkProgress && <p role="status">{bulkProgress}</p>}
              </>
            )}
          </>
        )}
      </details>
    </>
  );
}
type Movement = {
  seq: number;
  date: string;
  sku: string;
  kind: string;
  delta: number;
  balance: number;
  available: number;
  code: string;
  reason?: string;
  source: string;
};
function download(rows: Movement[]) {
  const data = [
    'date,sku,rack,kind,delta,available,balance,source',
    ...rows.map((r) =>
      [r.date, r.sku, r.code, r.kind, r.delta, r.available, r.balance, r.source]
        .map((v) =>
          typeof v === 'number'
            ? v
            : '"' +
              String(v)
                .replace(/^[=+@-]/, "'$&")
                .replaceAll('"', '""') +
              '"',
        )
        .join(','),
    ),
  ];
  const link = document.createElement('a');
  link.download = 'movements.csv';
  link.href = URL.createObjectURL(
    new Blob([data.join('\n')], { type: 'text/csv' }),
  );
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}
export function Ledger({
  url,
  v,
  product,
}: {
  url: string;
  v: Props['v'];
  product?: string;
}) {
  const t = useTranslations('catalogue');
  const hi = useLocale() === 'hi';
  const [filter, apply] = useState<Record<string, unknown>>({}),
    [rows, show] = useState<Movement[]>(),
    [error, setError] = useState(false);
  useEffect(() => {
    let active = true;
    show(undefined);
    setError(false);
    void accountRequest(url, 'POST', { action: 'ledger', product, ...filter })
      .then((result) => {
        if (active) show((result as { rows: Movement[] }).rows);
      })
      .catch(() => {
        if (active) setError(true);
      });
    return () => {
      active = false;
    };
  }, [filter, product, url]);
  return (
    <section className="box">
      <h2>{t('history')}</h2>
      <form
        className="fields"
        onSubmit={(e) => {
          e.preventDefault();
          const f = new FormData(e.currentTarget);
          apply(
            Object.fromEntries([...f.entries()].filter(([, value]) => !!value)),
          );
        }}
      >
        <label>
          {t('kind')}
          <select name="kind">
            <option value="">{t('all')}</option>
            {[
              'opening',
              'purchase',
              'sale',
              'reserve',
              'release',
              'return',
              'supplier_return',
              'adjust',
              'correction',
              'move',
              'cancel',
            ].map((k) => (
              <option key={k} value={k}>
                {t(k)}
              </option>
            ))}
          </select>
        </label>
        <label>
          {t('rack')}
          <select name="rack">
            <option value="">{t('all')}</option>
            {v.racks.map((r) => (
              <option key={r.id} value={r.id}>
                {rackLabel(r.code, hi)}
              </option>
            ))}
          </select>
        </label>
        <Field name="from" type="date" optional />
        <Field name="to" type="date" optional />
        <button>{t('filter')}</button>
      </form>
      {error ? (
        <p role="alert">{t('error')}</p>
      ) : !rows ? (
        <p>{t('loading')}</p>
      ) : !rows.length ? (
        <p className="empty">{t('empty')}</p>
      ) : (
        <>
          {rows.map((r) => (
            <div className="movement" key={r.seq}>
              <div>
                <b>{t(r.kind)}</b> · {r.sku} · {rackLabel(r.code, hi)}
                <p>
                  {new Date(r.date).toLocaleString('en-IN', {
                    timeZone: 'Asia/Kolkata',
                  })}{' '}
                  · {r.reason ?? r.source.slice(0, 8)}
                </p>
              </div>
              <strong>
                {r.delta > 0 ? '+' : ''}
                {r.delta}
              </strong>
              <div>
                {t('rack')} · {r.available}
                <p>
                  {t('balance')} · {r.balance}
                </p>
              </div>
            </div>
          ))}
          <div className="bar">
            {rows.length === 50 && (
              <button
                onClick={() => apply({ ...filter, before: rows.at(-1)?.seq })}
              >
                {t('next')}
              </button>
            )}
            {v.actions.includes('export') && (
              <button
                onClick={async () => {
                  try {
                    const all: Movement[] = [];
                    let before;
                    do {
                      const page = (await accountRequest(url, 'POST', {
                        ...filter,
                        action: 'ledger',
                        product,
                        export: true,
                        before,
                      })) as { rows: Movement[] };
                      all.push(...page.rows);
                      before =
                        page.rows.length === 5000
                          ? page.rows.at(-1)?.seq
                          : undefined;
                    } while (before);
                    download(all);
                  } catch {
                    setError(true);
                  }
                }}
              >
                {t('export')}
              </button>
            )}
          </div>
        </>
      )}
    </section>
  );
}
