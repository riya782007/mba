'use client';

import {
  ErpError,
  type ImportPlan,
  type ImportRow,
  parseDelimited,
  tableToRows,
} from '@mba/erp-core';
import { useEffect, useRef, useState } from 'react';

import { AccountRequestError } from './account/client';
import { importTable } from './erp-workbook';

// E10: import styles and size x colour items from Excel. The file is read in
// the browser, the server checks every row (dry run), and Import is offered
// only when the check finds no errors.

type Bi = (en: string, hi: string) => string;
type Call = (body: Record<string, unknown>) => Promise<unknown>;
type Checked = { committed: false } & ImportPlan;

const TEMPLATE =
  'Style code,Style name,HSN,UOM,Department,Category,Brand,Size,Colour,MRP,RSP,WSP,Barcode\r\n' +
  'TEE-101,Crew neck tee,6109,PCS,Men,Tees,Kapda,M,Navy,999,899,600,8901234500017\r\n' +
  'TEE-101,,,,,,,L,Navy,999,899,600,\r\n';

export function importMessage(bi: Bi, code: string) {
  const m: Record<string, [string, string]> = {
    WORKBOOK_INVALID: [
      'Cannot read this workbook. Choose an .xlsx or CSV file.',
      'फ़ाइल पढ़ नहीं सके। .xlsx या CSV फ़ाइल चुनें।',
    ],
    WORKBOOK_SIZE: [
      'Choose a file smaller than 2 MB with at most 1,000 data rows.',
      '2 MB से छोटी फ़ाइल चुनें जिसमें अधिकतम 1,000 डेटा लाइनें हों।',
    ],
    WORKBOOK_FORMULA: [
      'This sheet contains formulas. Paste values into a new sheet first.',
      'शीट में फ़ॉर्मूले हैं। पहले नई शीट में केवल वैल्यू पेस्ट करें।',
    ],
    WORKBOOK_SHEETS: [
      'Use a workbook with just one visible sheet.',
      'केवल एक दिखने वाली शीट की फ़ाइल चुनें।',
    ],
    WORKBOOK_LAYOUT: [
      'Remove hidden rows or columns, blank gaps and merged cells. Use up to 64 columns.',
      'छिपी हुई पंक्तियाँ या कॉलम, खाली पंक्तियाँ और जुड़े सेल हटाएँ। अधिकतम 64 कॉलम रखें।',
    ],
    WORKBOOK_NUMBER: [
      'Use plain numbers for amounts and text for codes. Check dates, percentages and long numbers.',
      'रकम के लिए सामान्य संख्या और कोड के लिए टेक्स्ट रखें। तारीख, प्रतिशत और लंबी संख्या जाँचें।',
    ],
    INVALID_STYLE_CODE: [
      'Style code: letters, digits, . _ / - (max 24)',
      'स्टाइल कोड: अक्षर, अंक, . _ / - (अधिकतम 24)',
    ],
    INVALID_SIZE: ['Size missing or longer than 12', 'साइज़ खाली या 12 से लंबा'],
    INVALID_COLOUR: ['Colour missing or longer than 30', 'रंग खाली या 30 से लंबा'],
    INVALID_UOM: [
      'Unit must be PCS, PAIR, SET, MTR or KG',
      'यूनिट PCS, PAIR, SET, MTR या KG हो',
    ],
    INVALID_HSN: ['HSN must be 4, 6 or 8 digits', 'HSN 4, 6 या 8 अंक का हो'],
    INVALID_NAME: ['Name must be 2 to 120 letters', 'नाम 2 से 120 अक्षर का हो'],
    INVALID_DEPARTMENT: ['Department longer than 40', 'विभाग 40 से लंबा'],
    INVALID_CATEGORY: ['Category longer than 40', 'कैटेगरी 40 से लंबी'],
    INVALID_BRAND: ['Brand longer than 40', 'ब्रांड 40 से लंबा'],
    NAME_REQUIRED: [
      'New style needs a name on at least one row',
      'नई स्टाइल का नाम कम से कम एक लाइन में चाहिए',
    ],
    HSN_REQUIRED: [
      'New style needs an HSN on at least one row',
      'नई स्टाइल का HSN कम से कम एक लाइन में चाहिए',
    ],
    DEFAULT_HSN_REQUIRED: [
      'Enter the HSN code to use for items that have none (4, 6 or 8 digits).',
      'जिन आइटम का HSN नहीं है उनके लिए HSN कोड डालें (4, 6 या 8 अंक)।',
    ],
    STYLE_DETAILS_DIFFER: [
      'Name, HSN or group differs from the first row of this style',
      'नाम, HSN या ग्रुप इस स्टाइल की पहली लाइन से अलग है',
    ],
    STYLE_EXISTS_DETAILS_KEPT: [
      'Style already exists; its saved name, HSN and groups are kept',
      'स्टाइल पहले से है; उसका सहेजा नाम, HSN और ग्रुप ही रहेंगे',
    ],
    MRP_REQUIRED: ['MRP missing', 'MRP नहीं है'],
    INVALID_MRP: ['MRP is not a price', 'MRP सही कीमत नहीं'],
    INVALID_RSP: ['RSP is not a price', 'RSP सही कीमत नहीं'],
    INVALID_WSP: ['WSP is not a price', 'WSP सही कीमत नहीं'],
    PRICE_ORDER: [
      'Prices must be WSP ≤ RSP ≤ MRP',
      'कीमत WSP ≤ RSP ≤ MRP होनी चाहिए',
    ],
    BARCODE_SCIENTIFIC: [
      'Excel turned the barcode into 8.9E+12; format that column as Text and save again',
      'Excel ने बारकोड को 8.9E+12 बना दिया; कॉलम को Text करके फिर सेव करें',
    ],
    INVALID_BARCODE: [
      'Barcode: 4 to 32 letters or digits',
      'बारकोड: 4 से 32 अक्षर या अंक',
    ],
    CATALOGUE_IDENTITY_CONFLICT: [
      'Check the product, style, SKU and barcode. The link is ambiguous.',
      'प्रोडक्ट, स्टाइल, SKU और बारकोड जाँचें। सही लिंक स्पष्ट नहीं है।',
    ],
    CATALOGUE_STYLE_HELD: [
      'Another row of this style needs review.',
      'इस स्टाइल की दूसरी पंक्ति जाँचें।',
    ],
    CATALOGUE_ADD_BARCODE: [
      'The shelf code will fill the empty ERP barcode.',
      'दुकान का कोड खाली ERP बारकोड में भरा जाएगा।',
    ],
    BARCODE_NOT_UPDATED: [
      'Item exists; its barcode is not changed by an import',
      'आइटम पहले से है; इम्पोर्ट से बारकोड नहीं बदलेगा',
    ],
    DUPLICATE_BARCODE: [
      'Barcode already used by another item',
      'यह बारकोड किसी और आइटम पर है',
    ],
    DUPLICATE_ROW: [
      'Same style, size and colour appears earlier in the file',
      'यही स्टाइल, साइज़ और रंग फ़ाइल में पहले आ चुका है',
    ],
    SKU_CLASH: [
      'Makes the same SKU as another size or colour; rename one',
      'दूसरे साइज़/रंग जैसा ही SKU बनता है; एक का नाम बदलें',
    ],
    INVALID_SIZE_OR_COLOUR: [
      'Size or colour needs a letter or digit',
      'साइज़ या रंग में अक्षर या अंक चाहिए',
    ],
    SKU_TOO_LONG: ['SKU would be longer than 40', 'SKU 40 से लंबा होगा'],
    MISSING_COLUMN: [
      'The file needs Style code, Size, Colour and MRP columns',
      'फ़ाइल में Style code, Size, Colour और MRP कॉलम चाहिए',
    ],
    DUPLICATE_COLUMN: [
      'Two columns mean the same field',
      'दो कॉलम एक ही चीज़ के हैं',
    ],
    TOO_MANY_ROWS: [
      'At most 1,000 rows per file; split it',
      'एक फ़ाइल में अधिकतम 1,000 लाइनें; फ़ाइल बाँटें',
    ],
    EMPTY_FILE: ['The file is empty', 'फ़ाइल खाली है'],
    UNCLOSED_QUOTE: [
      'A quote mark is never closed',
      'कोई कोटेशन चिह्न बंद नहीं हुआ',
    ],
    IMPORT_HAS_ERRORS: [
      'Something changed since the check; check again',
      'जाँच के बाद कुछ बदला; फिर जाँचें',
    ],
    NOTHING_TO_IMPORT: ['Every row already exists', 'हर लाइन पहले से मौजूद है'],
  };
  const t = m[code];
  return t ? bi(t[0], t[1]) : code;
}

export function ImportFile({
  bi,
  busy,
  clear,
  onRead,
}: {
  bi: Bi;
  busy: boolean;
  clear: boolean;
  onRead: (file: File, label: string) => Promise<void>;
}) {
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (clear && input.current) input.current.value = '';
  }, [clear]);
  return (
    <label>
      <span>{bi('Excel or CSV file', 'Excel या CSV फ़ाइल')}</span>
      <small>
        {bi(
          'Use a single .xlsx sheet with values only. Keep barcodes as text.',
          'एक .xlsx शीट में केवल वैल्यू रखें। बारकोड टेक्स्ट में रखें।',
        )}
      </small>
      <input
        ref={input}
        type="file"
        disabled={busy}
        accept=".xlsx,.csv,.tsv,.txt,text/csv,text/plain"
        onChange={async (e) => {
          const f = e.target.files?.[0];
          if (f) await onRead(f, f.name);
        }}
      />
    </label>
  );
}

export function ImportCard({
  bi,
  call,
  done,
}: {
  bi: Bi;
  call: Call;
  done: () => Promise<void>;
}) {
  const [rows, setRows] = useState<ImportRow[]>([]),
    [name, setName] = useState(''),
    [paste, setPaste] = useState(''),
    [checked, setChecked] = useState<Checked>(),
    [msg, say] = useState(''),
    [busy, wait] = useState(false),
    [errorsOnly, setErrorsOnly] = useState(true);

  const read = async (text: string | File, label: string) => {
    setChecked(undefined);
    say('');
    wait(true);
    if (typeof text !== 'string') setPaste('');
    try {
      const table =
        typeof text === 'string'
          ? parseDelimited(text)
          : await importTable(text);
      const out = tableToRows(table).rows;
      if (!out.length) throw new ErpError('EMPTY_FILE');
      setRows(out);
      setName(label);
    } catch (e) {
      setRows([]);
      setName('');
      say(importMessage(bi, e instanceof ErpError ? e.code : 'EMPTY_FILE'));
    } finally {
      wait(false);
    }
  };
  const submit = async (dryRun: boolean) => {
    setChecked(undefined);
    wait(true);
    say('');
    try {
      const res = (await call({ action: 'importItems', dryRun, rows })) as
        Checked | { committed: true; summary: ImportPlan['summary'] };
      if (res.committed) {
        say(
          bi(
            `Imported ${res.summary.newItems} items · new styles: ${res.summary.newStyles}`,
            `${res.summary.newItems} आइटम आयात हुए · नई स्टाइल: ${res.summary.newStyles}`,
          ),
        );
        setRows([]);
        setName('');
        setPaste('');
        setChecked(undefined);
        await done();
      } else setChecked(res);
    } catch (e) {
      say(
        importMessage(
          bi,
          e instanceof AccountRequestError ? e.code : 'SAVE_FAILED',
        ),
      );
    } finally {
      wait(false);
    }
  };

  const s = checked?.summary;
  const shown = (checked?.results ?? []).filter(
    (r) => !errorsOnly || r.errors.length || r.warnings.length,
  );
  const status = (st: string) =>
    st === 'new'
      ? bi('New', 'नया')
      : st === 'exists'
        ? bi('Already there', 'पहले से')
        : bi('Error', 'गलती');

  return (
    <section className="nejCard erpImport" aria-busy={busy}>
      <h3>{bi('Import from Excel', 'Excel से इम्पोर्ट')}</h3>
      <p>
        {bi(
          'One row per size and colour. Choose an Excel or CSV file, or paste cells. We check every row before saving and leave existing items unchanged.',
          'हर साइज़ और रंग की एक लाइन। Excel या CSV फ़ाइल चुनें, या सेल कॉपी करके पेस्ट करें। सेव से पहले हर लाइन जाँची जाती है; पहले से मौजूद आइटम नहीं बदलते।',
        )}
      </p>
      <a
        href={'data:text/csv;charset=utf-8,' + encodeURIComponent(TEMPLATE)}
        download="item-import-template.csv"
      >
        {bi('Download the template', 'टेम्पलेट डाउनलोड करें')}
      </a>
      <ImportFile
        bi={bi}
        busy={busy}
        clear={!!paste || (!busy && !rows.length)}
        onRead={read}
      />
      <label>
        <span>{bi('Or paste cells from Excel', 'या Excel से सेल पेस्ट करें')}</span>
        <textarea
          rows={4}
          value={paste}
          disabled={busy}
          onChange={(e) => {
            setPaste(e.target.value);
            setRows([]);
            setChecked(undefined);
            say('');
            setName('');
          }}
          placeholder={'Style code\tSize\tColour\tMRP'}
        />
      </label>
      <div className="erpImportActions">
        <button
          type="button"
          disabled={busy || !paste.trim()}
          onClick={() => void read(paste, bi('Pasted cells', 'पेस्ट किए सेल'))}
        >
          {bi('Read pasted cells', 'पेस्ट किए सेल पढ़ें')}
        </button>
        <button
          type="button"
          className="primary"
          disabled={!rows.length || busy}
          onClick={() => void submit(true)}
        >
          {bi(
            `Check ${rows.length} ${rows.length === 1 ? 'row' : 'rows'}`,
            `${rows.length} लाइनें जाँचें`,
          )}
        </button>
      </div>
      {name && !checked && (
        <p>
          {name}: {rows.length} {bi('rows read', 'लाइनें पढ़ी गईं')}
        </p>
      )}
      <p role="status" aria-live="polite">
        {msg}
      </p>
      {s && (
        <>
          <dl className="erpImportSummary">
            <div>
              <dt>{bi('New styles', 'नई स्टाइल')}</dt>
              <dd>{s.newStyles}</dd>
            </div>
            <div>
              <dt>{bi('New items', 'नए आइटम')}</dt>
              <dd>{s.newItems}</dd>
            </div>
            <div>
              <dt>{bi('Already there', 'पहले से')}</dt>
              <dd>{s.existing}</dd>
            </div>
            <div>
              <dt>{bi('Rows with errors', 'गलती वाली लाइनें')}</dt>
              <dd>{s.errors}</dd>
            </div>
          </dl>
          {s.errors > 0 ? (
            <p role="alert">
              {bi(
                'Fix the rows below in Excel and check again. Nothing is saved until every row is right.',
                'नीचे की लाइनें Excel में ठीक करें और फिर जाँचें। हर लाइन सही होने तक कुछ सेव नहीं होगा।',
              )}
            </p>
          ) : (
            <button
              type="button"
              className="primary"
              disabled={busy || !s.newItems}
              onClick={() => void submit(false)}
            >
              {bi(
                `Import ${s.newItems} ${s.newItems === 1 ? 'item' : 'items'}`,
                `${s.newItems} आइटम इम्पोर्ट करें`,
              )}
            </button>
          )}
          <label className="erpCheck">
            <input
              type="checkbox"
              checked={errorsOnly}
              onChange={(e) => setErrorsOnly(e.target.checked)}
            />
            <span>
              {bi(
                'Show only rows with errors or notes',
                'सिर्फ़ गलती या नोट वाली लाइनें दिखाएँ',
              )}
            </span>
          </label>
          {shown.length > 0 && (
            <div
              className="gstTable"
              role="region"
              aria-label={bi('Checked rows', 'जाँची गई लाइनें')}
              tabIndex={0}
            >
              <table>
                <thead>
                  <tr>
                    <th scope="col">{bi('Line', 'लाइन')}</th>
                    <th scope="col">SKU</th>
                    <th scope="col">{bi('Result', 'नतीजा')}</th>
                    <th scope="col">{bi('Notes', 'नोट')}</th>
                  </tr>
                </thead>
                <tbody>
                  {shown.slice(0, 300).map((r) => (
                    <tr key={r.line}>
                      <td>{r.line}</td>
                      <td>{r.sku ?? r.styleCode}</td>
                      <td>{status(r.status)}</td>
                      <td>
                        {[...r.errors, ...r.warnings]
                          .map((c) => importMessage(bi, c))
                          .join('; ')}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </section>
  );
}

type CatalogueResult = {
  committed: boolean;
  waiting: number;
  hsn: string | null;
  summary: {
    newStyles: number;
    newItems: number;
    existing: number;
    errors: number;
    linked?: number;
    notLinked?: number;
  } | null;
  results: (ImportPlan['results'][number] & {
    article: string;
    name: string;
  })[];
};

/** One item list: bring the shop's billing and label items into the ERP. */
export function CatalogueCard({
  bi,
  call,
  done,
}: {
  bi: Bi;
  call: Call;
  done: () => Promise<void>;
}) {
  const [hsn, setHsn] = useState(''),
    [checked, setChecked] = useState<CatalogueResult>(),
    [msg, say] = useState(''),
    [busy, wait] = useState(false);
  const submit = async (dryRun: boolean) => {
    wait(true);
    say('');
    try {
      const res = (await call({
        action: 'catalogueImport',
        dryRun,
        ...(hsn.trim() ? { hsn: hsn.trim() } : {}),
      })) as CatalogueResult;
      if (!hsn && res.hsn) setHsn(res.hsn);
      if (res.committed) {
        const s = res.summary;
        say(
          bi(
            `Items brought in: ${s?.newItems ?? 0}. Linked to items already here: ${s?.linked ?? 0}. Still to bring in: ${res.waiting}.`,
            `लाए गए आइटम: ${s?.newItems ?? 0}। पहले से मौजूद आइटम से जोड़े: ${s?.linked ?? 0}। अभी बाकी: ${res.waiting}।`,
          ),
        );
        setChecked(undefined);
        await done();
      } else setChecked(res);
    } catch (e) {
      say(
        importMessage(
          bi,
          e instanceof AccountRequestError ? e.code : 'SAVE_FAILED',
        ),
      );
    } finally {
      wait(false);
    }
  };
  const s = checked?.summary;
  const ready = (s?.newItems ?? 0) + (s?.existing ?? 0);
  return (
    <section
      className="nejCard erpImport"
      aria-busy={busy}
      aria-labelledby="erp-catalogue-title"
    >
      <h3 id="erp-catalogue-title">
        {bi('Bring in shop items', 'दुकान के आइटम लाएँ')}
      </h3>
      <p>
        {bi(
          'Items made from supplier bills for billing and labels come into the ERP once, linked. Their label code becomes the barcode, so labels already on the shelf scan at this counter.',
          'सप्लायर बिल से बने बिलिंग और लेबल के आइटम एक बार ERP में आते हैं, जुड़े हुए। लेबल का कोड बारकोड बनता है, इसलिए शेल्फ़ पर लगे लेबल इसी काउंटर पर स्कैन होते हैं।',
        )}
      </p>
      <label>
        <span>
          {bi(
            'HSN code for items that have none',
            'जिन आइटम का HSN नहीं है उनके लिए HSN कोड',
          )}
        </span>
        <input
          inputMode="numeric"
          value={hsn}
          maxLength={8}
          onChange={(e) => {
            setHsn(e.target.value.replace(/\D/g, ''));
            setChecked(undefined);
          }}
          placeholder="6109"
        />
      </label>
      <div className="erpImportActions">
        <button
          type="button"
          className="primary"
          disabled={busy}
          onClick={() => void submit(true)}
        >
          {bi('Check shop items', 'दुकान के आइटम जाँचें')}
        </button>
      </div>
      <p role="status" aria-live="polite">
        {msg}
      </p>
      {checked && !s && (
        <p>
          {bi(
            'Every shop item is already in the ERP.',
            'दुकान का हर आइटम पहले से ERP में है।',
          )}
        </p>
      )}
      {s && (
        <>
          <dl className="erpImportSummary">
            <div>
              <dt>{bi('Waiting', 'बाकी')}</dt>
              <dd>{checked.waiting}</dd>
            </div>
            <div>
              <dt>{bi('New items', 'नए आइटम')}</dt>
              <dd>{s.newItems}</dd>
            </div>
            <div>
              <dt>{bi('Already in the ERP', 'पहले से ERP में')}</dt>
              <dd>{s.existing}</dd>
            </div>
            <div>
              <dt>{bi('With problems', 'गलती वाले')}</dt>
              <dd>{s.errors}</dd>
            </div>
          </dl>
          {s.errors > 0 && (
            <p>
              {bi(
                'Items with problems are skipped. Fix them in the shop catalogue and bring them in later.',
                'गलती वाले आइटम छोड़ दिए जाएँगे। उन्हें दुकान कैटलॉग में ठीक करके बाद में लाएँ।',
              )}
            </p>
          )}
          <button
            type="button"
            className="primary"
            disabled={busy || !ready}
            onClick={() => void submit(false)}
          >
            {bi(
              `Bring in ${s.newItems} and link ${s.existing}`,
              `${s.newItems} लाएँ और ${s.existing} जोड़ें`,
            )}
          </button>
          {checked.results.length > 0 && (
            <div
              className="gstTable"
              role="region"
              aria-label={bi('Items to look at', 'देखने वाले आइटम')}
              tabIndex={0}
            >
              <table>
                <thead>
                  <tr>
                    <th scope="col">{bi('Article', 'आर्टिकल')}</th>
                    <th scope="col">{bi('Item', 'आइटम')}</th>
                    <th scope="col">{bi('Notes', 'नोट')}</th>
                  </tr>
                </thead>
                <tbody>
                  {checked.results.map((r) => (
                    <tr key={r.line}>
                      <td>{r.article}</td>
                      <td>{r.name}</td>
                      <td>
                        {[...r.errors, ...r.warnings]
                          .map((c) => importMessage(bi, c))
                          .join('; ')}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </section>
  );
}

type WebsiteCounts = {
  ready: number;
  linked: number;
  unpriced: number;
  available?: boolean;
  published?: number;
  left?: number;
};

/** Step C: the ERP's items and stock on the shop website and shared catalogue. */
export function WebsiteItemsCard({ bi, call }: { bi: Bi; call: Call }) {
  const [counts, setCounts] = useState<WebsiteCounts>(),
    [msg, say] = useState(''),
    [busy, wait] = useState(false);
  const load = async () => {
    try {
      setCounts(
        (await call({
          action: 'websitePublish',
          dryRun: true,
        })) as WebsiteCounts,
      );
    } catch {
      setCounts(undefined);
    }
  };
  useEffect(() => {
    void load();
  }, []);
  const publish = async () => {
    wait(true);
    say('');
    try {
      const r = (await call({
        action: 'websitePublish',
        dryRun: false,
      })) as WebsiteCounts;
      say(
        bi(
          `Put on the website: ${r.published ?? 0} items. Still to put up: ${r.left ?? 0}. Their stock now follows the ERP.`,
          `वेबसाइट पर डाले गए: ${r.published ?? 0} आइटम। अभी बाकी: ${r.left ?? 0}। इनका स्टॉक अब ERP के साथ चलता है।`,
        ),
      );
      await load();
    } catch (e) {
      const code = e instanceof AccountRequestError ? e.code : 'SAVE_FAILED';
      say(
        code === 'WEBSITE_LINK_NOT_READY'
          ? bi(
              'This is switched on with the next update. Please try again later today.',
              'यह अगले अपडेट के साथ चालू होगा। कृपया आज बाद में फिर कोशिश करें।',
            )
          : importMessage(bi, code),
      );
    } finally {
      wait(false);
    }
  };
  if (!counts) return null;
  return (
    <section
      className="nejCard erpImport"
      aria-busy={busy}
      aria-labelledby="erp-website-title"
    >
      <h3 id="erp-website-title">
        {bi('Put items on your website', 'आइटम अपनी वेबसाइट पर डालें')}
      </h3>
      <p>
        {bi(
          'ERP items show on your shop website and shared catalogue pages, with the ERP price. Stock on the website follows ERP stock after every bill, receipt or transfer.',
          'ERP के आइटम आपकी दुकान की वेबसाइट और शेयर किए गए कैटलॉग पर ERP की कीमत के साथ दिखते हैं। हर बिल, माल आने या ट्रांसफ़र के बाद वेबसाइट का स्टॉक ERP के स्टॉक के साथ बदलता है।',
        )}
      </p>
      <dl className="erpImportSummary">
        <div>
          <dt>{bi('On the website', 'वेबसाइट पर')}</dt>
          <dd>{counts.linked}</dd>
        </div>
        <div>
          <dt>{bi('Ready to put up', 'डालने के लिए तैयार')}</dt>
          <dd>{counts.ready}</dd>
        </div>
        <div>
          <dt>{bi('Need a selling price', 'बिक्री कीमत चाहिए')}</dt>
          <dd>{counts.unpriced}</dd>
        </div>
      </dl>
      <div className="erpImportActions">
        <button
          type="button"
          className="primary"
          disabled={busy || counts.ready === 0}
          onClick={() => void publish()}
        >
          {bi(
            `Put ${Math.min(counts.ready, 500)} items on the website`,
            `${Math.min(counts.ready, 500)} आइटम वेबसाइट पर डालें`,
          )}
        </button>
      </div>
      <p role="status" aria-live="polite">
        {msg}
      </p>
    </section>
  );
}
