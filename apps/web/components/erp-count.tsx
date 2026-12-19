'use client';

import { countRows, ErpError, parseDelimited } from '@mba/erp-core';
import { useEffect, useState } from 'react';

import { AccountRequestError } from './account/client';
import { importMessage } from './erp-import';

// E16: stock count (physical stock audit) at one store or warehouse. The
// server compares the count with the books first; Save is offered only when
// no row has an error. Shortages and excess post to Stock shortage and damage.

type Bi = (en: string, hi: string) => string;
type Call = (body: Record<string, unknown>) => Promise<unknown>;
type Site = {
  id: string;
  code: string;
  name?: string;
  unit?: string;
  kind?: string;
};
type Row = { sku?: string; qty?: string; rate?: string };
type Line = {
  line: number | null;
  sku: string;
  book: number;
  counted: number;
  diff: number;
  value: number;
};
type Summary = {
  rows: number;
  ok: number;
  errors: number;
  uncounted: number;
  matched: number;
  shortQty: number;
  shortValue: number;
  excessQty: number;
  excessValue: number;
};
type Plan = {
  committed: false;
  lines: Line[];
  results: { line: number; sku: string; status: string; errors: string[] }[];
  summary: Summary;
};
type Past = {
  id: string;
  date: string;
  site: string;
  full: boolean;
  note: string | null;
  lines: number;
  shortValue: string;
  excessValue: string;
};

const TEMPLATE = 'SKU,Qty\r\nTEE-101-M-NAVY,12\r\n';
const rupees = (p: number) =>
  '₹' + (p / 100).toLocaleString('en-IN', { minimumFractionDigits: 2 });
const units = (milli: number) => (milli / 1000).toLocaleString('en-IN');
const today = () =>
  new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());

function message(bi: Bi, code: string) {
  const m: Record<string, [string, string]> = {
    SKU_REQUIRED: ['SKU or barcode missing', 'SKU या बारकोड नहीं'],
    UNKNOWN_SKU: [
      'No item with this SKU or barcode',
      'इस SKU या बारकोड का आइटम नहीं',
    ],
    QTY_REQUIRED: ['Counted quantity missing', 'गिनी मात्रा नहीं'],
    INVALID_QTY: ['Quantity is not a number', 'मात्रा सही अंक नहीं'],
    WHOLE_UNITS_ONLY: [
      'Pieces, pairs and sets must be whole numbers',
      'पीस, जोड़ी और सेट पूरे अंक में हों',
    ],
    INVALID_RATE: ['Cost is not a price', 'लागत सही कीमत नहीं'],
    NO_COST: [
      'More found than the books hold, and this item has no cost yet; add a Rate column',
      'किताबों से ज़्यादा मिला और इस आइटम की कोई लागत नहीं; Rate कॉलम जोड़ें',
    ],
    STOCK_CHANGED: [
      'Stock moved at this store since the check (a bill or transfer); check the count again',
      'जाँच के बाद स्टॉक बदला (बिल या ट्रांसफर); गिनती फिर जाँचें',
    ],
    NOTHING_TO_COUNT: ['Nothing to save', 'सहेजने को कुछ नहीं'],
    PERIOD_LOCKED: [
      'That date is in a closed period; pick a later date',
      'यह तारीख बंद अवधि में है; बाद की तारीख चुनें',
    ],
  };
  const t = m[code];
  return t ? bi(t[0], t[1]) : importMessage(bi, code);
}

export function StockCountCard({
  bi,
  sites,
  call,
}: {
  bi: Bi;
  sites: Site[];
  call: Call;
}) {
  const managed = sites.filter((s) => s.unit && s.kind !== 'unmanaged');
  const [site, setSite] = useState(managed[0]?.id ?? ''),
    [date, setDate] = useState(today()),
    [full, setFull] = useState(false),
    [note, setNote] = useState(''),
    [rows, setRows] = useState<Row[]>([]),
    [paste, setPaste] = useState(''),
    [plan, setPlan] = useState<Plan>(),
    [past, setPast] = useState<Past[]>([]),
    [msg, say] = useState(''),
    [busy, wait] = useState(false);
  const unit = managed.find((s) => s.id === site)?.unit ?? '';
  const reset = () => setPlan(undefined);

  const load = async () => {
    try {
      const r = (await call({ action: 'stockCounts' })) as { counts: Past[] };
      setPast(r.counts);
    } catch {
      setPast([]);
    }
  };
  useEffect(() => {
    void load();
  }, []);

  const read = (text: string) => {
    reset();
    say('');
    try {
      const out = countRows(parseDelimited(text));
      if (!out.length) throw new ErpError('EMPTY_FILE');
      setRows(out);
    } catch (e) {
      setRows([]);
      say(message(bi, e instanceof ErpError ? e.code : 'EMPTY_FILE'));
    }
  };
  const submit = async (dryRun: boolean) => {
    wait(true);
    say('');
    try {
      const res = (await call({
        action: 'stockCount',
        dryRun,
        unit,
        site,
        date,
        full,
        ...(note.trim() ? { note: note.trim() } : {}),
        rows,
      })) as Plan | { committed: true; summary: Summary };
      if (res.committed) {
        say(
          bi(
            `Count saved · short ${units(res.summary.shortQty)} (${rupees(res.summary.shortValue)}) · extra ${units(res.summary.excessQty)} (${rupees(res.summary.excessValue)})`,
            `गिनती सहेजी · कम ${units(res.summary.shortQty)} (${rupees(res.summary.shortValue)}) · ज़्यादा ${units(res.summary.excessQty)} (${rupees(res.summary.excessValue)})`,
          ),
        );
        setRows([]);
        setPaste('');
        setNote('');
        reset();
        void load();
      } else setPlan(res);
    } catch (e) {
      say(
        message(bi, e instanceof AccountRequestError ? e.code : 'SAVE_FAILED'),
      );
      if (!dryRun) reset();
    } finally {
      wait(false);
    }
  };
  const s = plan?.summary;
  const diffs = plan?.lines.filter((l) => l.diff) ?? [];
  return (
    <section className="nejCard erpImport" aria-busy={busy}>
      <h3>{bi('Stock count', 'स्टॉक गिनती')}</h3>
      <p>
        {bi(
          'Count the shelves at one store or warehouse and upload SKU or barcode with the quantity counted. You see every difference from the books before anything changes. Shortages leave at cost and extra stock comes in at cost; both go to Stock shortage and damage.',
          'एक स्टोर या गोदाम की गिनती करें और SKU या बारकोड के साथ गिनी मात्रा अपलोड करें। कुछ भी बदलने से पहले किताबों से हर फ़र्क दिखेगा। कमी लागत पर घटती है और ज़्यादा स्टॉक लागत पर जुड़ता है; दोनों Stock shortage and damage में जाते हैं।',
        )}
      </p>
      <a
        href={'data:text/csv;charset=utf-8,' + encodeURIComponent(TEMPLATE)}
        download="stock-count-template.csv"
      >
        {bi('Download the template', 'टेम्पलेट डाउनलोड करें')}
      </a>
      <label>
        <span>
          {bi('Store or warehouse counted', 'गिना गया स्टोर या गोदाम')}
        </span>
        <select
          value={site}
          onChange={(e) => (setSite(e.target.value), reset())}
        >
          {managed.map((x) => (
            <option key={x.id} value={x.id}>
              {x.code} · {x.name}
            </option>
          ))}
        </select>
      </label>
      <label>
        <span>{bi('Counted on', 'गिनती की तारीख')}</span>
        <input
          type="date"
          value={date}
          onChange={(e) => (setDate(e.target.value), reset())}
        />
      </label>
      <label className="erpCheck">
        <input
          type="checkbox"
          checked={full}
          onChange={(e) => (setFull(e.target.checked), reset())}
        />
        <span>
          {bi(
            'Full count: items in the books but not in the file were not found',
            'पूरी गिनती: जो आइटम किताबों में हैं पर फ़ाइल में नहीं, वे नहीं मिले',
          )}
        </span>
      </label>
      <label>
        <span>{bi('Note (optional)', 'नोट (वैकल्पिक)')}</span>
        <input
          value={note}
          maxLength={200}
          onChange={(e) => setNote(e.target.value)}
          placeholder={bi('Rack A, Diwali count', 'रैक A, दिवाली गिनती')}
        />
      </label>
      <label>
        <span>{bi('CSV file', 'CSV फ़ाइल')}</span>
        <input
          type="file"
          accept=".csv,.tsv,.txt,text/csv,text/plain"
          onChange={async (e) => {
            const f = e.target.files?.[0];
            if (f) read(await f.text());
          }}
        />
      </label>
      <label>
        <span>
          {bi(
            'Or paste counted cells from Excel',
            'या Excel से गिनती के सेल पेस्ट करें',
          )}
        </span>
        <textarea
          rows={4}
          value={paste}
          onChange={(e) => setPaste(e.target.value)}
          placeholder={'SKU\tQty'}
        />
      </label>
      <div className="erpImportActions">
        <button
          type="button"
          disabled={!paste.trim()}
          onClick={() => read(paste)}
        >
          {bi('Read pasted count', 'पेस्ट की गिनती पढ़ें')}
        </button>
        <button
          type="button"
          className="primary"
          disabled={!rows.length || !site || busy}
          onClick={() => void submit(true)}
        >
          {bi(
            `Compare with the books: ${rows.length} rows`,
            `किताबों से मिलाएँ: ${rows.length} लाइनें`,
          )}
        </button>
      </div>
      <p role="status" aria-live="polite">
        {msg}
      </p>
      {s && plan && (
        <>
          <dl className="erpImportSummary">
            <div>
              <dt>{bi('Matching the books', 'किताबों से मेल')}</dt>
              <dd>{s.matched}</dd>
            </div>
            <div>
              <dt>{bi('Short', 'कम')}</dt>
              <dd>
                {units(s.shortQty)} · {rupees(s.shortValue)}
              </dd>
            </div>
            <div>
              <dt>{bi('Extra', 'ज़्यादा')}</dt>
              <dd>
                {units(s.excessQty)} · {rupees(s.excessValue)}
              </dd>
            </div>
            {full && (
              <div>
                <dt>{bi('Not in the file', 'फ़ाइल में नहीं')}</dt>
                <dd>{s.uncounted}</dd>
              </div>
            )}
            <div>
              <dt>{bi('Rows with errors', 'गलती वाली लाइनें')}</dt>
              <dd>{s.errors}</dd>
            </div>
          </dl>
          {s.errors > 0 ? (
            <div
              className="gstTable"
              role="region"
              aria-label={bi('Rows with errors', 'गलती वाली लाइनें')}
              tabIndex={0}
            >
              <table>
                <thead>
                  <tr>
                    <th scope="col">{bi('Line', 'लाइन')}</th>
                    <th scope="col">SKU</th>
                    <th scope="col">{bi('Problem', 'समस्या')}</th>
                  </tr>
                </thead>
                <tbody>
                  {plan.results
                    .filter((r) => r.errors.length)
                    .slice(0, 300)
                    .map((r) => (
                      <tr key={r.line}>
                        <td>{r.line}</td>
                        <td>{r.sku}</td>
                        <td>
                          {r.errors.map((c) => message(bi, c)).join('; ')}
                        </td>
                      </tr>
                    ))}
                </tbody>
              </table>
            </div>
          ) : (
            <>
              {diffs.length > 0 && (
                <div
                  className="gstTable"
                  role="region"
                  aria-label={bi('Differences', 'फ़र्क')}
                  tabIndex={0}
                >
                  <table>
                    <thead>
                      <tr>
                        <th scope="col">SKU</th>
                        <th scope="col">{bi('Books', 'किताबें')}</th>
                        <th scope="col">{bi('Counted', 'गिना')}</th>
                        <th scope="col">{bi('Difference', 'फ़र्क')}</th>
                        <th scope="col">{bi('Value', 'कीमत')}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {diffs.slice(0, 300).map((l) => (
                        <tr key={l.sku}>
                          <td>{l.sku}</td>
                          <td>{units(l.book)}</td>
                          <td>{units(l.counted)}</td>
                          <td>
                            {l.diff > 0 ? '+' : ''}
                            {units(l.diff)}
                          </td>
                          <td>{rupees(l.value)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              <button
                type="button"
                className="primary"
                disabled={busy || !plan.lines.length}
                onClick={() => void submit(false)}
              >
                {diffs.length
                  ? bi(
                      `Save count and adjust ${diffs.length} items`,
                      `गिनती सहेजें और ${diffs.length} आइटम ठीक करें`,
                    )
                  : bi(
                      'Save count (no differences)',
                      'गिनती सहेजें (कोई फ़र्क नहीं)',
                    )}
              </button>
            </>
          )}
        </>
      )}
      {past.length > 0 && (
        <div
          className="gstTable"
          role="region"
          aria-label={bi('Past counts', 'पिछली गिनतियाँ')}
          tabIndex={0}
        >
          <table>
            <caption>{bi('Past counts', 'पिछली गिनतियाँ')}</caption>
            <thead>
              <tr>
                <th scope="col">{bi('Date', 'तारीख')}</th>
                <th scope="col">{bi('Store', 'स्टोर')}</th>
                <th scope="col">{bi('Items', 'आइटम')}</th>
                <th scope="col">{bi('Short', 'कम')}</th>
                <th scope="col">{bi('Extra', 'ज़्यादा')}</th>
                <th scope="col">{bi('Note', 'नोट')}</th>
              </tr>
            </thead>
            <tbody>
              {past.map((p) => (
                <tr key={p.id}>
                  <td>{p.date}</td>
                  <td>
                    {p.site}
                    {p.full ? bi(' · full', ' · पूरी') : ''}
                  </td>
                  <td>{p.lines}</td>
                  <td>{rupees(Number(p.shortValue))}</td>
                  <td>{rupees(Number(p.excessValue))}</td>
                  <td>{p.note ?? ''}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
