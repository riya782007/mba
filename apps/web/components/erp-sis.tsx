'use client';

import { ErpError, parseDelimited, sisRows } from '@mba/erp-core';
import { useCallback, useEffect, useState } from 'react';

import { AccountRequestError } from './account/client';
import { ImportFile, importMessage } from './erp-import';
import { importTable } from './erp-workbook';

// E14: shop-in-shop counters. Terms name the department store and the margin
// it keeps; its sales report (CSV or pasted cells) is checked first, then
// saved: stock leaves the counter and the store gets one GST invoice for the
// sale value less its margin.

type Bi = (en: string, hi: string) => string;
type Call = (body: Record<string, unknown>) => Promise<unknown>;
type Site = { id: string; code: string; name?: string; kind: string };
type Customer = { id: string; code: string; name: string };
type Term = {
  id: string;
  siteCode: string;
  siteName: string;
  customerName: string;
  marginBp: number;
  from: string;
};
type Sale = {
  id: string;
  reportRef: string;
  from: string;
  to: string;
  site: string;
  customer: string;
  saleValue: string;
  margin: string;
  invoiceNo: string;
  invoiceTotal: string;
};
type Row = { sku?: string; qty?: string; value?: string };
type Summary = {
  rows: number;
  ok: number;
  errors: number;
  qty: number;
  saleValue: number;
  margin: number;
  taxable: number;
  gst: number;
};
type Plan = {
  committed: false;
  marginBp: number;
  results: { line: number; sku: string; errors: string[] }[];
  summary: Summary;
};
type Saved = {
  committed: true;
  invoice: { docNo: string; total: number };
  summary: Summary;
};

const TEMPLATE = 'SKU,Qty,Value\r\nTEE-101-M-NAVY,2,1798\r\n';
const rupees = (p: number | string) =>
  '₹' + (Number(p) / 100).toLocaleString('en-IN', { minimumFractionDigits: 2 });
const today = () => new Date().toISOString().slice(0, 10);

function message(bi: Bi, code: string) {
  const m: Record<string, [string, string]> = {
    SKU_REQUIRED: ['SKU or barcode missing', 'SKU या बारकोड नहीं'],
    UNKNOWN_SKU: [
      'No item with this SKU or barcode',
      'इस SKU या बारकोड का आइटम नहीं',
    ],
    QTY_REQUIRED: ['Quantity missing', 'मात्रा नहीं'],
    INVALID_QTY: ['Quantity must be more than 0', 'मात्रा 0 से ज़्यादा हो'],
    WHOLE_UNITS_ONLY: [
      'Pieces, pairs and sets must be whole numbers',
      'पीस, जोड़ी और सेट पूरे अंक में हों',
    ],
    VALUE_REQUIRED: ['Sale value missing', 'बिक्री की रकम नहीं'],
    INVALID_VALUE: ['Sale value is not an amount', 'बिक्री की रकम सही नहीं'],
    VALUE_ABOVE_MRP: [
      'Sold above MRP; check the report',
      'MRP से ज़्यादा में बिका; रिपोर्ट जाँचें',
    ],
    NOT_ENOUGH_STOCK: [
      'More sold than the counter has',
      'काउंटर पर जितना है उससे ज़्यादा बिका',
    ],
    NO_GST_RATE: ['No GST rate for this HSN', 'इस HSN की GST दर नहीं'],
    SIS_TERMS_MISSING: [
      'Set the store and its margin for this counter first',
      'पहले इस काउंटर का स्टोर और मार्जिन भरें',
    ],
    NOT_A_FRANCHISE_STORE: [
      'That site is not a franchise store',
      'यह साइट फ्रैंचाइज़ी स्टोर नहीं है',
    ],
    NOT_A_SIS_COUNTER: [
      'That site is not a shop-in-shop counter',
      'यह साइट शॉप-इन-शॉप काउंटर नहीं है',
    ],
    REPORT_ALREADY_ENTERED: [
      'This report is already entered',
      'यह रिपोर्ट पहले ही दर्ज है',
    ],
    PERIOD_ALREADY_REPORTED: [
      'Sales for some of these dates are already entered',
      'इनमें से कुछ तारीखों की बिक्री पहले ही दर्ज है',
    ],
    INVALID_PERIOD: [
      'The start date is after the end date',
      'शुरू की तारीख आखिरी तारीख के बाद है',
    ],
    NO_NUMBER_SERIES: [
      'Add a sales invoice number series for this year first',
      'पहले इस साल की सेल्स इनवॉइस नंबर सीरीज़ जोड़ें',
    ],
    PERIOD_LOCKED: ['That date is in a closed period', 'यह तारीख बंद अवधि में है'],
  };
  const t = m[code];
  return t ? bi(t[0], t[1]) : importMessage(bi, code);
}

export function SisTab({
  bi,
  sites,
  customers,
  call,
}: {
  bi: Bi;
  sites: Site[];
  customers: Customer[];
  call: Call;
}) {
  const counters = sites.filter((s) => s.kind === 'shop_in_shop');
  const [terms, setTerms] = useState<Term[]>([]),
    [sales, setSales] = useState<Sale[]>([]),
    [msg, say] = useState(''),
    [busy, wait] = useState(false);
  const [site, setSite] = useState(counters[0]?.id ?? ''),
    [store, setStore] = useState(customers[0]?.id ?? ''),
    [margin, setMargin] = useState('25'),
    [from, setFrom] = useState(today());
  const [ref, setRef] = useState(''),
    [pFrom, setPFrom] = useState(today()),
    [pTo, setPTo] = useState(today()),
    [rows, setRows] = useState<Row[]>([]),
    [paste, setPaste] = useState(''),
    [plan, setPlan] = useState<Plan>();

  const fail = (e: unknown) =>
    say(message(bi, e instanceof AccountRequestError ? e.code : 'SAVE_FAILED'));
  const load = useCallback(async () => {
    try {
      setTerms(
        ((await call({ action: 'sisTerms' })) as { terms: Term[] }).terms,
      );
      setSales(
        ((await call({ action: 'sisSales' })) as { sales: Sale[] }).sales,
      );
    } catch (e) {
      fail(e);
    }
  }, [call]);
  useEffect(() => {
    void load();
  }, [load]);

  if (!counters.length)
    return (
      <section className="nejCard">
        <h3>{bi('Shop-in-shop counters', 'शॉप-इन-शॉप काउंटर')}</h3>
        <p>
          {bi(
            'Add a site of the kind "Shop-in-shop" in Setup to enter department store sales.',
            'डिपार्टमेंट स्टोर की बिक्री दर्ज करने के लिए सेटअप में "शॉप-इन-शॉप" साइट जोड़ें।',
          )}
        </p>
      </section>
    );

  const saveTerms = async () => {
    setPlan(undefined);
    wait(true);
    say('');
    try {
      await call({
        action: 'sisTerm',
        site,
        customer: store,
        marginBp: Math.round(Number(margin) * 100),
        from,
      });
      say(bi('Terms saved', 'शर्तें सहेजी गईं'));
      await load();
    } catch (e) {
      fail(e);
    } finally {
      wait(false);
    }
  };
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
      const out = sisRows(table);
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
        action: 'sisSale',
        dryRun,
        site,
        reportRef: ref,
        from: pFrom,
        to: pTo,
        rows,
      })) as Plan | Saved;
      if (res.committed) {
        say(
          bi(
            `Sales report saved · invoice ${res.invoice.docNo} for ${rupees(res.invoice.total)}`,
            `बिक्री रिपोर्ट सहेजी · इनवॉइस ${res.invoice.docNo}, ${rupees(res.invoice.total)}`,
          ),
        );
        setRows([]);
        setPaste('');
        setPlan(undefined);
        setRef('');
        await load();
      } else setPlan(res);
    } catch (e) {
      fail(e);
    } finally {
      wait(false);
    }
  };
  const s = plan?.summary;
  return (
    <>
      <section className="nejCard erpImport" aria-busy={busy}>
        <h3>{bi('Store and margin', 'स्टोर और मार्जिन')}</h3>
        <p>
          {bi(
            'For each counter, the department store you bill and the margin it keeps from a date. A change is saved as new terms from a later date.',
            'हर काउंटर के लिए वह डिपार्टमेंट स्टोर जिसे बिल जाता है और किसी तारीख से उसका मार्जिन। बदलाव बाद की तारीख से नई शर्तों के रूप में सहेजा जाता है।',
          )}
        </p>
        <label>
          <span>{bi('Counter', 'काउंटर')}</span>
          <select
            disabled={busy}
            value={site}
            onChange={(e) => {
              setSite(e.target.value);
              setPlan(undefined);
            }}
          >
            {counters.map((x) => (
              <option key={x.id} value={x.id}>
                {x.code} · {x.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          <span>
            {bi('Department store (customer)', 'डिपार्टमेंट स्टोर (ग्राहक)')}
          </span>
          <select value={store} onChange={(e) => setStore(e.target.value)}>
            {customers.map((x) => (
              <option key={x.id} value={x.id}>
                {x.code} · {x.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          <span>{bi('Store margin %', 'स्टोर मार्जिन %')}</span>
          <input
            type="number"
            min={0}
            max={99.99}
            step={0.01}
            value={margin}
            onChange={(e) => setMargin(e.target.value)}
          />
        </label>
        <label>
          <span>{bi('From', 'कब से')}</span>
          <input
            type="date"
            value={from}
            onChange={(e) => setFrom(e.target.value)}
          />
        </label>
        <div className="erpImportActions">
          <button
            type="button"
            className="primary"
            disabled={busy || !site || !store || margin === ''}
            onClick={() => void saveTerms()}
          >
            {bi('Save terms', 'शर्तें सहेजें')}
          </button>
        </div>
        {terms.length > 0 && (
          <div
            className="gstTable"
            role="region"
            tabIndex={0}
            aria-label={bi('Terms', 'शर्तें')}
          >
            <table>
              <thead>
                <tr>
                  <th scope="col">{bi('Counter', 'काउंटर')}</th>
                  <th scope="col">{bi('Store', 'स्टोर')}</th>
                  <th scope="col">{bi('Margin', 'मार्जिन')}</th>
                  <th scope="col">{bi('From', 'कब से')}</th>
                </tr>
              </thead>
              <tbody>
                {terms.map((t) => (
                  <tr key={t.id}>
                    <td>{t.siteCode}</td>
                    <td>{t.customerName}</td>
                    <td>{(t.marginBp / 100).toFixed(2)}%</td>
                    <td>{t.from}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
      <section className="nejCard erpImport" aria-busy={busy}>
        <h3>{bi('Store sales report', 'स्टोर बिक्री रिपोर्ट')}</h3>
        <p>
          {bi(
            'What the store sold at the counter: SKU or barcode, quantity and sale value with GST. Saving takes the stock off the counter and bills the store for the sale value less its margin.',
            'स्टोर ने काउंटर से क्या बेचा: SKU या बारकोड, मात्रा और GST सहित बिक्री रकम। सहेजने पर स्टॉक काउंटर से घटता है और स्टोर को मार्जिन घटाकर बिल जाता है।',
          )}
        </p>
        <a
          href={'data:text/csv;charset=utf-8,' + encodeURIComponent(TEMPLATE)}
          download="sis-sales-template.csv"
        >
          {bi('Download the template', 'टेम्पलेट डाउनलोड करें')}
        </a>
        <label>
          <span>{bi('Counter', 'काउंटर')}</span>
          <select
            disabled={busy}
            value={site}
            onChange={(e) => (setSite(e.target.value), setPlan(undefined))}
          >
            {counters.map((x) => (
              <option key={x.id} value={x.id}>
                {x.code} · {x.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          <span>{bi('Store report number', 'स्टोर रिपोर्ट नंबर')}</span>
          <input
            disabled={busy}
            value={ref}
            maxLength={40}
            onChange={(e) => {
              setRef(e.target.value);
              setPlan(undefined);
            }}
          />
        </label>
        <label>
          <span>{bi('Sales from', 'बिक्री कब से')}</span>
          <input
            disabled={busy}
            type="date"
            value={pFrom}
            onChange={(e) => (setPFrom(e.target.value), setPlan(undefined))}
          />
        </label>
        <label>
          <span>{bi('Sales to', 'बिक्री कब तक')}</span>
          <input
            disabled={busy}
            type="date"
            value={pTo}
            onChange={(e) => (setPTo(e.target.value), setPlan(undefined))}
          />
        </label>
        <ImportFile
          bi={bi}
          busy={busy}
          clear={!!paste || (!busy && !rows.length)}
          onRead={read}
        />
        <label>
          <span>
            {bi(
              'Or paste report cells from Excel',
              'या Excel से रिपोर्ट सेल पेस्ट करें',
            )}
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
            placeholder={'SKU\tQty\tValue'}
          />
        </label>
        <div className="erpImportActions">
          <button
            type="button"
            disabled={busy || !paste.trim()}
            onClick={() => void read(paste)}
          >
            {bi('Read pasted report', 'पेस्ट की रिपोर्ट पढ़ें')}
          </button>
          <button
            type="button"
            className="primary"
            disabled={!rows.length || !site || !ref.trim() || busy}
            onClick={() => void submit(true)}
          >
            {bi(
              `Check report rows: ${rows.length}`,
              `रिपोर्ट लाइनें जाँचें: ${rows.length}`,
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
                <dt>{bi('Sale value', 'बिक्री रकम')}</dt>
                <dd>{rupees(s.saleValue)}</dd>
              </div>
              <div>
                <dt>
                  {bi(
                    `Store margin ${(plan.marginBp / 100).toFixed(2)}%`,
                    `स्टोर मार्जिन ${(plan.marginBp / 100).toFixed(2)}%`,
                  )}
                </dt>
                <dd>{rupees(s.margin)}</dd>
              </div>
              <div>
                <dt>{bi('To bill, GST included', 'बिल की रकम, GST सहित')}</dt>
                <dd>{rupees(s.saleValue - s.margin)}</dd>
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
                  `Save report and bill the store (${rupees(s.saleValue - s.margin)})`,
                  `रिपोर्ट सहेजें और स्टोर को बिल करें (${rupees(s.saleValue - s.margin)})`,
                )}
              </button>
            )}
          </>
        )}
        {sales.length > 0 && (
          <div
            className="gstTable"
            role="region"
            tabIndex={0}
            aria-label={bi('Reports entered', 'दर्ज रिपोर्ट')}
          >
            <table>
              <thead>
                <tr>
                  <th scope="col">{bi('Report', 'रिपोर्ट')}</th>
                  <th scope="col">{bi('Dates', 'तारीखें')}</th>
                  <th scope="col">{bi('Counter', 'काउंटर')}</th>
                  <th scope="col">{bi('Sale value', 'बिक्री रकम')}</th>
                  <th scope="col">{bi('Invoice', 'इनवॉइस')}</th>
                </tr>
              </thead>
              <tbody>
                {sales.map((r) => (
                  <tr key={r.id}>
                    <td>{r.reportRef}</td>
                    <td>
                      {r.from} – {r.to}
                    </td>
                    <td>{r.site}</td>
                    <td>{rupees(r.saleValue)}</td>
                    <td>
                      {r.invoiceNo} · {rupees(r.invoiceTotal)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </>
  );
}

// E15: a franchise (unmanaged) store's sales report, kept for sell-through.
// Nothing moves in stock and nothing is billed or posted.
type FranchiseSale = {
  id: string;
  reportRef: string;
  from: string;
  to: string;
  site: string;
  siteName: string;
  qty: string;
  saleValue: string;
};
type FranchisePlan = {
  committed: false;
  results: { line: number; sku: string; errors: string[] }[];
  summary: {
    rows: number;
    ok: number;
    errors: number;
    qty: number;
    saleValue: number;
  };
};

export function FranchiseTab({
  bi,
  sites,
  call,
}: {
  bi: Bi;
  sites: Site[];
  call: Call;
}) {
  const stores = sites.filter((s) => s.kind === 'unmanaged');
  const [site, setSite] = useState(stores[0]?.id ?? ''),
    [ref, setRef] = useState(''),
    [from, setFrom] = useState(today()),
    [to, setTo] = useState(today()),
    [rows, setRows] = useState<Row[]>([]),
    [paste, setPaste] = useState(''),
    [plan, setPlan] = useState<FranchisePlan>(),
    [sales, setSales] = useState<FranchiseSale[]>([]),
    [msg, say] = useState(''),
    [busy, wait] = useState(false);
  const fail = (e: unknown) =>
    say(message(bi, e instanceof AccountRequestError ? e.code : 'SAVE_FAILED'));
  const load = useCallback(async () => {
    try {
      setSales(
        (
          (await call({ action: 'franchiseSales' })) as {
            sales: FranchiseSale[];
          }
        ).sales,
      );
    } catch (e) {
      say(
        message(bi, e instanceof AccountRequestError ? e.code : 'LOAD_FAILED'),
      );
    }
  }, [call, bi]);
  useEffect(() => {
    void load();
  }, [load]);
  if (!stores.length)
    return (
      <section className="nejCard">
        <h3>{bi('Franchise store sales', 'फ्रैंचाइज़ी स्टोर बिक्री')}</h3>
        <p>
          {bi(
            'Add a site of the kind "Unmanaged" in Setup for each franchise store.',
            'हर फ्रैंचाइज़ी स्टोर के लिए सेटअप में "अनमैनेज्ड" साइट जोड़ें।',
          )}
        </p>
      </section>
    );
  const read = (text: string) => {
    setPlan(undefined);
    say('');
    try {
      const out = sisRows(parseDelimited(text));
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
        action: 'franchiseSale',
        dryRun,
        site,
        reportRef: ref,
        from,
        to,
        rows,
      })) as
        FranchisePlan | { committed: true; summary: FranchisePlan['summary'] };
      if (res.committed) {
        say(
          bi(
            `Franchise report saved · sale value ${rupees(res.summary.saleValue)}`,
            `फ्रैंचाइज़ी रिपोर्ट सहेजी · बिक्री रकम ${rupees(res.summary.saleValue)}`,
          ),
        );
        setRows([]);
        setPaste('');
        setPlan(undefined);
        setRef('');
        await load();
      } else setPlan(res);
    } catch (e) {
      fail(e);
      if (!dryRun) setPlan(undefined);
    } finally {
      wait(false);
    }
  };
  const s = plan?.summary;
  return (
    <section className="nejCard erpImport" aria-busy={busy}>
      <h3>{bi('Franchise store sales report', 'फ्रैंचाइज़ी स्टोर बिक्री रिपोर्ट')}</h3>
      <p>
        {bi(
          "What a franchise store sold: SKU or barcode, quantity and sale value with GST. It is kept for sell-through reports only; the franchisee's stock and money are not in your books.",
          'फ्रैंचाइज़ी स्टोर ने क्या बेचा: SKU या बारकोड, मात्रा और GST सहित बिक्री रकम। यह सिर्फ़ बिक्री रिपोर्ट के लिए रखी जाती है; फ्रैंचाइज़ी का स्टॉक और पैसा आपकी किताबों में नहीं है।',
        )}
      </p>
      <label>
        <span>{bi('Franchise store', 'फ्रैंचाइज़ी स्टोर')}</span>
        <select
          value={site}
          onChange={(e) => (setSite(e.target.value), setPlan(undefined))}
        >
          {stores.map((x) => (
            <option key={x.id} value={x.id}>
              {x.code} · {x.name}
            </option>
          ))}
        </select>
      </label>
      <label>
        <span>{bi('Franchise report number', 'फ्रैंचाइज़ी रिपोर्ट नंबर')}</span>
        <input
          value={ref}
          maxLength={40}
          onChange={(e) => setRef(e.target.value)}
        />
      </label>
      <label>
        <span>{bi('Sales from', 'बिक्री कब से')}</span>
        <input
          type="date"
          value={from}
          onChange={(e) => (setFrom(e.target.value), setPlan(undefined))}
        />
      </label>
      <label>
        <span>{bi('Sales to', 'बिक्री कब तक')}</span>
        <input
          type="date"
          value={to}
          onChange={(e) => (setTo(e.target.value), setPlan(undefined))}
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
          {bi('Or paste franchise report cells', 'या फ्रैंचाइज़ी रिपोर्ट सेल पेस्ट करें')}
        </span>
        <textarea
          rows={4}
          value={paste}
          onChange={(e) => setPaste(e.target.value)}
          placeholder={'SKU\tQty\tValue'}
        />
      </label>
      <div className="erpImportActions">
        <button
          type="button"
          disabled={!paste.trim()}
          onClick={() => read(paste)}
        >
          {bi('Read pasted franchise report', 'पेस्ट की फ्रैंचाइज़ी रिपोर्ट पढ़ें')}
        </button>
        <button
          type="button"
          className="primary"
          disabled={!rows.length || !site || !ref.trim() || busy}
          onClick={() => void submit(true)}
        >
          {bi(
            `Check franchise rows: ${rows.length}`,
            `फ्रैंचाइज़ी लाइनें जाँचें: ${rows.length}`,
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
              <dt>{bi('Sale value', 'बिक्री रकम')}</dt>
              <dd>{rupees(s.saleValue)}</dd>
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
                `Save franchise report (${rupees(s.saleValue)})`,
                `फ्रैंचाइज़ी रिपोर्ट सहेजें (${rupees(s.saleValue)})`,
              )}
            </button>
          )}
        </>
      )}
      {sales.length > 0 && (
        <div
          className="gstTable"
          role="region"
          tabIndex={0}
          aria-label={bi('Franchise reports entered', 'दर्ज फ्रैंचाइज़ी रिपोर्ट')}
        >
          <table>
            <thead>
              <tr>
                <th scope="col">{bi('Report', 'रिपोर्ट')}</th>
                <th scope="col">{bi('Dates', 'तारीखें')}</th>
                <th scope="col">{bi('Store', 'स्टोर')}</th>
                <th scope="col">{bi('Sale value', 'बिक्री रकम')}</th>
              </tr>
            </thead>
            <tbody>
              {sales.map((r) => (
                <tr key={r.id}>
                  <td>{r.reportRef}</td>
                  <td>
                    {r.from} – {r.to}
                  </td>
                  <td>{r.site}</td>
                  <td>{rupees(r.saleValue)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
