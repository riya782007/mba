'use client';

import { ErpError, openingRows, parseDelimited } from '@mba/erp-core';
import { useState } from 'react';

import { AccountRequestError } from './account/client';
import { importMessage } from './erp-import';
import { importTable } from './erp-workbook';

// E13: opening stock at one store or warehouse from Excel. The server checks
// every row first; Import is offered only when none has an error. The value
// is credited to the Opening balance account in finance.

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
type Plan = {
  committed: false;
  results: { line: number; sku: string; status: string; errors: string[] }[];
  summary: {
    rows: number;
    ok: number;
    errors: number;
    qty: number;
    value: number;
  };
};

const TEMPLATE = 'SKU,Qty,Rate\r\nTEE-101-M-NAVY,12,300\r\n';
const rupees = (p: number) =>
  '₹' + (p / 100).toLocaleString('en-IN', { minimumFractionDigits: 2 });
const today = () => new Date().toISOString().slice(0, 10);

function message(bi: Bi, code: string) {
  const m: Record<string, [string, string]> = {
    SKU_REQUIRED: ['SKU or barcode missing', 'SKU या बारकोड नहीं'],
    UNKNOWN_SKU: [
      'No item with this SKU or barcode; import items first',
      'इस SKU या बारकोड का आइटम नहीं; पहले आइटम इम्पोर्ट करें',
    ],
    ALREADY_OPENED: [
      'Opening stock for this item is already in at this store',
      'इस स्टोर में इस आइटम का ओपनिंग स्टॉक पहले से है',
    ],
    QTY_REQUIRED: ['Quantity missing', 'मात्रा नहीं'],
    INVALID_QTY: ['Quantity must be more than 0', 'मात्रा 0 से ज़्यादा हो'],
    WHOLE_UNITS_ONLY: [
      'Pieces, pairs and sets must be whole numbers',
      'पीस, जोड़ी और सेट पूरे अंक में हों',
    ],
    RATE_REQUIRED: ['Cost per unit missing', 'प्रति यूनिट लागत नहीं'],
    INVALID_RATE: ['Cost is not a price', 'लागत सही कीमत नहीं'],
    PERIOD_LOCKED: [
      'That date is in a closed period; pick a later date',
      'यह तारीख बंद अवधि में है; बाद की तारीख चुनें',
    ],
  };
  const t = m[code];
  return t ? bi(t[0], t[1]) : importMessage(bi, code);
}

export function OpeningStockCard({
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
    [rows, setRows] = useState<Row[]>([]),
    [paste, setPaste] = useState(''),
    [plan, setPlan] = useState<Plan>(),
    [msg, say] = useState(''),
    [busy, wait] = useState(false);
  const unit = managed.find((s) => s.id === site)?.unit ?? '';

  const read = async (text: string | File) => {
    setPlan(undefined);
    say('');
    wait(true);
    if (typeof text !== 'string') setPaste('');
    try {
      const table =
        typeof text === 'string'
          ? parseDelimited(text)
          : await importTable(text);
      const out = openingRows(table);
      if (!out.length) throw new ErpError('EMPTY_FILE');
      setRows(out);
    } catch (e) {
      setRows([]);
      say(message(bi, e instanceof ErpError ? e.code : 'EMPTY_FILE'));
    } finally {
      wait(false);
    }
  };
  const submit = async (dryRun: boolean) => {
    setPlan(undefined);
    wait(true);
    say('');
    try {
      const res = (await call({
        action: 'openingStock',
        dryRun,
        unit,
        site,
        date,
        rows,
      })) as Plan | { committed: true; summary: Plan['summary'] };
      if (res.committed) {
        say(
          bi(
            `Opening stock saved · items: ${res.summary.ok} · value ${rupees(res.summary.value)}`,
            `ओपनिंग स्टॉक सहेजा · आइटम: ${res.summary.ok} · कीमत ${rupees(res.summary.value)}`,
          ),
        );
        setRows([]);
        setPaste('');
        setPlan(undefined);
      } else setPlan(res);
    } catch (e) {
      say(
        message(bi, e instanceof AccountRequestError ? e.code : 'SAVE_FAILED'),
      );
    } finally {
      wait(false);
    }
  };
  const s = plan?.summary;
  return (
    <section className="nejCard erpImport" aria-busy={busy}>
      <h3>{bi('Opening stock from Excel', 'Excel से ओपनिंग स्टॉक')}</h3>
      <p>
        {bi(
          'Stock on hand at one store or warehouse when you start: SKU or barcode, quantity and cost per unit. Its value goes to the Opening balance account, for your accountant to move into capital. Each item is opened once per store.',
          'शुरुआत में एक स्टोर या गोदाम का स्टॉक: SKU या बारकोड, मात्रा और प्रति यूनिट लागत। इसकी कीमत Opening balance खाते में जाती है, जिसे आपका अकाउंटेंट कैपिटल में डालेगा। हर आइटम एक स्टोर में एक ही बार खुलता है।',
        )}
      </p>
      <a
        href={'data:text/csv;charset=utf-8,' + encodeURIComponent(TEMPLATE)}
        download="opening-stock-template.csv"
      >
        {bi('Download the template', 'टेम्पलेट डाउनलोड करें')}
      </a>
      <label>
        <span>{bi('Store or warehouse', 'स्टोर या गोदाम')}</span>
        <select
          disabled={busy}
          value={site}
          onChange={(e) => (setSite(e.target.value), setPlan(undefined))}
        >
          {managed.map((x) => (
            <option key={x.id} value={x.id}>
              {x.code} · {x.name}
            </option>
          ))}
        </select>
      </label>
      <label>
        <span>{bi('Stock as on', 'किस तारीख का स्टॉक')}</span>
        <input
          disabled={busy}
          type="date"
          value={date}
          onChange={(e) => (setDate(e.target.value), setPlan(undefined))}
        />
      </label>
      <label>
        <span>{bi('Excel or CSV file', 'Excel या CSV फ़ाइल')}</span>
        <small>
          {bi(
            'Use a single .xlsx sheet with values only. Keep barcodes as text.',
            'एक .xlsx शीट में केवल वैल्यू रखें। बारकोड टेक्स्ट में रखें।',
          )}
        </small>
        <input
          type="file"
          disabled={busy}
          accept=".xlsx,.csv,.tsv,.txt,text/csv,text/plain"
          onChange={async (e) => {
            const f = e.target.files?.[0];
            e.target.value = '';
            if (f) await read(f);
          }}
        />
      </label>
      <label>
        <span>
          {bi('Or paste stock cells from Excel', 'या Excel से स्टॉक सेल पेस्ट करें')}
        </span>
        <textarea
          rows={4}
          value={paste}
          disabled={busy}
          onChange={(e) => {
            setPaste(e.target.value);
            setRows([]);
            setPlan(undefined);
            say('');
          }}
          placeholder={'SKU\tQty\tRate'}
        />
      </label>
      <div className="erpImportActions">
        <button
          type="button"
          disabled={busy || !paste.trim()}
          onClick={() => void read(paste)}
        >
          {bi('Read pasted stock', 'पेस्ट किया स्टॉक पढ़ें')}
        </button>
        <button
          type="button"
          className="primary"
          disabled={!rows.length || !site || busy}
          onClick={() => void submit(true)}
        >
          {bi(
            `Check stock rows: ${rows.length}`,
            `स्टॉक लाइनें जाँचें: ${rows.length}`,
          )}
        </button>
      </div>
      <p role="status" aria-live="polite">
        {msg}
      </p>
      {s && (
        <>
          <dl className="erpImportSummary">
            <div>
              <dt>{bi('Items', 'आइटम')}</dt>
              <dd>{s.ok}</dd>
            </div>
            <div>
              <dt>{bi('Value at cost', 'लागत पर कीमत')}</dt>
              <dd>{rupees(s.value)}</dd>
            </div>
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
            <button
              type="button"
              className="primary"
              disabled={busy || !s.ok}
              onClick={() => void submit(false)}
            >
              {bi(
                `Save opening stock (${rupees(s.value)})`,
                `ओपनिंग स्टॉक सहेजें (${rupees(s.value)})`,
              )}
            </button>
          )}
        </>
      )}
    </section>
  );
}
