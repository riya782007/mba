'use client';

import { type ReactNode, useState } from 'react';

// ERP E5 GST returns screens: GSTR-1 tables with CSV downloads, the GSTR-3B
// summary with credit set-off, and GSTR-2B reconciliation of purchase invoices
// against the file downloaded from the GST portal.

type Bi = (en: string, hi: string) => string;
type Call = (body: Record<string, unknown>) => Promise<unknown>;
type Named = { id: string; code: string; legalName?: string };
type Tax = { taxable: number; igst: number; cgst: number; sgst: number };
type Rated = Tax & { rate: number };
type Doc = {
  id: string;
  no: string;
  date: string;
  value: number;
  pos: string;
  gstin: string | null;
  name: string;
  rates: Rated[];
};
type R1 = {
  gstin: string | null;
  b2b: Doc[];
  b2cl: Doc[];
  b2cs: (Rated & { pos: string })[];
  cdnr: Doc[];
  cdnur: Doc[];
  hsn: (Rated & { tab: string; hsn: string; qty: number })[];
  docs: { kind: string; from: string; to: string; total: number }[];
  total: Tax;
};
type R3 = {
  outward: Tax;
  itc: Tax;
  used: Record<string, number>;
  cash: { igst: number; cgst: number; sgst: number };
  carryForward: { igst: number; cgst: number; sgst: number };
};
type Recon = {
  rows: {
    status: string;
    vendor?: string | null;
    docNo?: string | null;
    book?: { gstin: string; number: string; taxable: number; tax: number };
    portal?: { gstin: string; number: string; taxable: number; tax: number };
  }[];
  summary: Record<string, number>;
};

const r = (p: number) =>
  (p < 0 ? '−' : '') +
  (Math.abs(p) / 100).toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
const lastMonth = () => {
  const d = new Date();
  d.setDate(1);
  d.setMonth(d.getMonth() - 1);
  return d.toISOString().slice(0, 7);
};
const errText = (e: unknown) =>
  e && typeof e === 'object' && 'code' in e ? String(e.code) : 'LOAD_FAILED';

export function csv(name: string, head: string[], body: (string | number)[][]) {
  const esc = (v: string | number) =>
    /[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v);
  const blob = new Blob(
    [[head, ...body].map((row) => row.map(esc).join(',')).join('\n')],
    { type: 'text/csv' },
  );
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  URL.revokeObjectURL(a.href);
}
const rupee = (p: number) => (p / 100).toFixed(2);

// GSTR-2B JSON from the portal (amounts in rupees), or a simple CSV with
// gstin,invoice,taxable,tax columns.
export function parse2B(text: string) {
  const out: { gstin: string; number: string; taxable: number; tax: number }[] =
    [];
  const p = (v: unknown) => Math.round(Number(v ?? 0) * 100);
  try {
    const j = JSON.parse(text) as {
      data?: {
        docdata?: { b2b?: { ctin: string; inv?: Record<string, unknown>[] }[] };
      };
    };
    for (const s of j.data?.docdata?.b2b ?? [])
      for (const i of s.inv ?? [])
        out.push({
          gstin: s.ctin,
          number: String(i.inum),
          taxable: p(i.txval),
          tax: p(i.igst) + p(i.cgst) + p(i.sgst),
        });
    return out;
  } catch {
    const lines = text.trim().split(/\r?\n/);
    for (const line of lines.slice(1)) {
      const [gstin, number, taxable, tax] = line
        .split(',')
        .map((x) => x.trim().replace(/^"|"$/g, ''));
      if (gstin && number)
        out.push({ gstin, number, taxable: p(taxable), tax: p(tax) });
    }
    return out;
  }
}

export function Table({
  head,
  rows,
  empty,
  label,
}: {
  head: string[];
  rows: ReactNode[][];
  empty: string;
  label?: string;
}) {
  if (!rows.length) return <p className="erpEmpty">{empty}</p>;
  return (
    <div
      className="gstTable"
      role="region"
      aria-label={label ?? head.join(', ')}
      tabIndex={0}
    >
      <table>
        <thead>
          <tr>
            {head.map((h) => (
              <th key={h} scope="col">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, i) => (
            <tr key={i}>
              {row.map((c, j) => (
                <td key={j}>{c}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function GstTab({
  bi,
  units,
  call,
}: {
  bi: Bi;
  units: Named[];
  call: Call;
}) {
  const [unit, setUnit] = useState(units[0]?.id ?? '');
  const [month, setMonth] = useState(lastMonth());
  const [view, go] = useState<'r1' | 'r3' | 'r2b' | 'tds'>('r1');
  const [r1, set1] = useState<R1 | null>(null);
  const [r3, set3] = useState<R3 | null>(null);
  const [recon, setRecon] = useState<Recon | null>(null);
  const [msg, say] = useState('');
  async function load(which = view) {
    say('');
    try {
      if (which === 'r1')
        set1((await call({ action: 'gstr1', unit, month })) as R1);
      if (which === 'r3')
        set3((await call({ action: 'gstr3b', unit, month })) as R3);
    } catch (e) {
      say(errText(e));
    }
  }
  const rateRows = (list: Doc[]) =>
    list.flatMap((d) =>
      d.rates.map((x) => [
        d.gstin ?? '',
        d.name,
        d.no,
        d.date,
        r(d.value),
        d.pos,
        x.rate / 100 + '%',
        r(x.taxable),
        r(x.igst),
        r(x.cgst),
        r(x.sgst),
      ]),
    );
  const H = [
    bi('GSTIN', 'GSTIN'),
    bi('Party', 'पार्टी'),
    bi('No.', 'नं.'),
    bi('Date', 'तारीख'),
    bi('Value', 'मूल्य'),
    bi('POS', 'POS'),
    bi('Rate', 'दर'),
    bi('Taxable', 'कर योग्य'),
    'IGST',
    'CGST',
    'SGST',
  ];
  return (
    <>
      <div className="erpFilters">
        <select
          aria-label={bi('Legal entity', 'कानूनी इकाई')}
          value={unit}
          onChange={(e) => (
            setUnit(e.target.value),
            set1(null),
            set3(null),
            setRecon(null)
          )}
        >
          {units.map((u) => (
            <option key={u.id} value={u.id}>
              {u.code}
            </option>
          ))}
        </select>
        <input
          aria-label={bi('Return month', 'रिटर्न का महीना')}
          type="month"
          value={month}
          onChange={(e) => (
            setMonth(e.target.value),
            set1(null),
            set3(null),
            setRecon(null)
          )}
        />
        {(['r1', 'r3', 'r2b', 'tds'] as const).map((v) => (
          <button
            key={v}
            type="button"
            aria-pressed={view === v}
            onClick={() => (go(v), void load(v))}
          >
            {v === 'r1'
              ? 'GSTR-1'
              : v === 'r3'
                ? 'GSTR-3B'
                : v === 'r2b'
                  ? bi('GSTR-2B match', 'GSTR-2B मिलान')
                  : bi('TDS return (26Q)', 'TDS रिटर्न (26Q)')}
          </button>
        ))}
      </div>
      <p>
        {bi(
          'Figures from your invoices, store bills, credit notes and vendor bills. File them on the GST portal or share the CSV files with your accountant.',
          'आपके इनवॉइस, स्टोर बिल, क्रेडिट नोट और वेंडर बिल से आँकड़े। इन्हें GST पोर्टल पर फ़ाइल करें या CSV अपने अकाउंटेंट को दें।',
        )}
      </p>
      {msg && (
        <p role="alert" className="erpWarn">
          {msg}
        </p>
      )}

      {view === 'r3' && !r3 && (
        <button
          className="primary"
          type="button"
          disabled={!unit}
          onClick={() => void load('r3')}
        >
          {bi('Prepare GSTR-3B', 'GSTR-3B तैयार करें')}
        </button>
      )}
      {view === 'r1' && !r1 && (
        <button
          className="primary"
          type="button"
          disabled={!unit}
          onClick={() => void load('r1')}
        >
          {bi('Prepare GSTR-1', 'GSTR-1 तैयार करें')}
        </button>
      )}
      {view === 'r1' && r1 && (
        <section className="nejCard">
          <h3>
            GSTR-1 · {month} {r1.gstin ? '· ' + r1.gstin : ''}
          </h3>
          <dl className="posTotals">
            <dt>{bi('Taxable value', 'कर योग्य मूल्य')}</dt>
            <dd>₹{r(r1.total.taxable)}</dd>
            <dt>IGST</dt>
            <dd>₹{r(r1.total.igst)}</dd>
            <dt>CGST</dt>
            <dd>₹{r(r1.total.cgst)}</dd>
            <dt>SGST</dt>
            <dd>₹{r(r1.total.sgst)}</dd>
          </dl>
          <h4>4A · B2B</h4>
          <Table
            head={H}
            rows={rateRows(r1.b2b)}
            empty={bi('No B2B invoices.', 'कोई B2B इनवॉइस नहीं।')}
          />
          <h4>
            5 ·{' '}
            {bi(
              'B2C large (inter-state above ₹1 lakh)',
              'B2C बड़े (अंतर-राज्य ₹1 लाख से ऊपर)',
            )}
          </h4>
          <Table
            head={H}
            rows={rateRows(r1.b2cl)}
            empty={bi('None.', 'कोई नहीं।')}
          />
          <h4>7 · {bi('B2C small (summary)', 'B2C छोटे (सारांश)')}</h4>
          <Table
            head={[
              bi('POS', 'POS'),
              bi('Rate', 'दर'),
              bi('Taxable', 'कर योग्य'),
              'IGST',
              'CGST',
              'SGST',
            ]}
            rows={r1.b2cs.map((x) => [
              x.pos,
              x.rate / 100 + '%',
              r(x.taxable),
              r(x.igst),
              r(x.cgst),
              r(x.sgst),
            ])}
            empty={bi('None.', 'कोई नहीं।')}
          />
          <h4>9B · {bi('Credit notes', 'क्रेडिट नोट')}</h4>
          <Table
            head={H}
            rows={rateRows([...r1.cdnr, ...r1.cdnur])}
            empty={bi('None.', 'कोई नहीं।')}
          />
          <h4>12 · {bi('HSN summary', 'HSN सारांश')}</h4>
          <Table
            head={[
              bi('Tab', 'टैब'),
              'HSN',
              bi('Qty', 'मात्रा'),
              bi('Rate', 'दर'),
              bi('Taxable', 'कर योग्य'),
              'IGST',
              'CGST',
              'SGST',
            ]}
            rows={r1.hsn.map((h) => [
              h.tab.toUpperCase(),
              h.hsn,
              h.qty,
              h.rate / 100 + '%',
              r(h.taxable),
              r(h.igst),
              r(h.cgst),
              r(h.sgst),
            ])}
            empty={bi('None.', 'कोई नहीं।')}
          />
          <h4>13 · {bi('Documents issued', 'जारी दस्तावेज़')}</h4>
          <Table
            head={[
              bi('Kind', 'प्रकार'),
              bi('From', 'से'),
              bi('To', 'तक'),
              bi('Total', 'कुल'),
            ]}
            rows={r1.docs.map((d) => [d.kind, d.from, d.to, d.total])}
            empty={bi('None.', 'कोई नहीं।')}
          />
          <div className="erpFilters">
            <button
              type="button"
              onClick={() =>
                csv(
                  `gstr1-b2b-${month}.csv`,
                  [
                    'gstin',
                    'party',
                    'invoice',
                    'date',
                    'value',
                    'pos',
                    'rate',
                    'taxable',
                    'igst',
                    'cgst',
                    'sgst',
                  ],
                  r1.b2b.flatMap((d) =>
                    d.rates.map((x) => [
                      d.gstin ?? '',
                      d.name,
                      d.no,
                      d.date,
                      rupee(d.value),
                      d.pos,
                      x.rate / 100,
                      rupee(x.taxable),
                      rupee(x.igst),
                      rupee(x.cgst),
                      rupee(x.sgst),
                    ]),
                  ),
                )
              }
            >
              {bi('B2B CSV', 'B2B CSV')}
            </button>
            <button
              type="button"
              onClick={() =>
                csv(
                  `gstr1-b2cs-${month}.csv`,
                  ['pos', 'rate', 'taxable', 'igst', 'cgst', 'sgst'],
                  r1.b2cs.map((x) => [
                    x.pos,
                    x.rate / 100,
                    rupee(x.taxable),
                    rupee(x.igst),
                    rupee(x.cgst),
                    rupee(x.sgst),
                  ]),
                )
              }
            >
              {bi('B2C small CSV', 'B2C छोटे CSV')}
            </button>
            <button
              type="button"
              onClick={() =>
                csv(
                  `gstr1-hsn-${month}.csv`,
                  [
                    'tab',
                    'hsn',
                    'qty',
                    'rate',
                    'taxable',
                    'igst',
                    'cgst',
                    'sgst',
                  ],
                  r1.hsn.map((h) => [
                    h.tab,
                    h.hsn,
                    h.qty,
                    h.rate / 100,
                    rupee(h.taxable),
                    rupee(h.igst),
                    rupee(h.cgst),
                    rupee(h.sgst),
                  ]),
                )
              }
            >
              {bi('HSN CSV', 'HSN CSV')}
            </button>
            <button type="button" onClick={() => void load('r1')}>
              {bi('Refresh', 'रिफ़्रेश')}
            </button>
          </div>
        </section>
      )}

      {view === 'r3' && r3 && (
        <div className="nejGrid">
          <section className="nejCard">
            <h3>GSTR-3B · {month}</h3>
            <Table
              head={['', bi('Taxable', 'कर योग्य'), 'IGST', 'CGST', 'SGST']}
              rows={[
                [
                  '3.1(a) ' +
                    bi('Outward taxable supplies', 'कर योग्य बाहरी आपूर्ति'),
                  r(r3.outward.taxable),
                  r(r3.outward.igst),
                  r(r3.outward.cgst),
                  r(r3.outward.sgst),
                ],
                [
                  '4(A)(5) ' +
                    bi(
                      'Input tax credit (vendor bills)',
                      'इनपुट टैक्स क्रेडिट (वेंडर बिल)',
                    ),
                  r(r3.itc.taxable),
                  r(r3.itc.igst),
                  r(r3.itc.cgst),
                  r(r3.itc.sgst),
                ],
              ]}
              empty=""
            />
          </section>
          <section className="nejCard">
            <h3>{bi('Payment of tax', 'कर भुगतान')}</h3>
            <Table
              head={[bi('Credit used', 'उपयोग क्रेडिट'), bi('Amount', 'राशि')]}
              rows={Object.entries(r3.used).map(([k, v]) => [
                k.toUpperCase().replace('->', ' → '),
                r(v),
              ])}
              empty={bi('No credit used.', 'कोई क्रेडिट उपयोग नहीं।')}
            />
            <dl className="posTotals">
              <dt>IGST {bi('in cash', 'नकद')}</dt>
              <dd>₹{r(r3.cash.igst)}</dd>
              <dt>CGST {bi('in cash', 'नकद')}</dt>
              <dd>₹{r(r3.cash.cgst)}</dd>
              <dt>SGST {bi('in cash', 'नकद')}</dt>
              <dd>₹{r(r3.cash.sgst)}</dd>
              <dt className="posDue">
                {bi('Total cash to pay', 'कुल नकद भुगतान')}
              </dt>
              <dd className="posDue">
                ₹{r(r3.cash.igst + r3.cash.cgst + r3.cash.sgst)}
              </dd>
            </dl>
            <p className="erpEmpty">
              {bi(
                'Credit shown is from vendor bills in your books; claim only what appears in your GSTR-2B (use the 2B match).',
                'दिखाया गया क्रेडिट आपकी किताबों के वेंडर बिलों से है; केवल वही क्लेम करें जो GSTR-2B में दिखे (2B मिलान देखें)।',
              )}
            </p>
          </section>
        </div>
      )}

      {view === 'tds' && <TdsReturn bi={bi} call={call} unit={unit} />}
      {view === 'r2b' && (
        <section className="nejCard">
          <h3>
            {bi(
              'Match vendor bills with GSTR-2B',
              'वेंडर बिल का GSTR-2B से मिलान',
            )}
          </h3>
          <label>
            <span>
              {bi(
                'GSTR-2B file from the GST portal (JSON) or CSV: gstin,invoice,taxable,tax',
                'GST पोर्टल की GSTR-2B फ़ाइल (JSON) या CSV: gstin,invoice,taxable,tax',
              )}
            </span>
            <input
              type="file"
              accept=".json,.csv,application/json,text/csv"
              onChange={async (e) => {
                const f = e.target.files?.[0];
                if (!f) return;
                try {
                  const portal = parse2B(await f.text());
                  setRecon(
                    (await call({
                      action: 'recon2b',
                      unit,
                      month,
                      portal,
                    })) as Recon,
                  );
                  say('');
                } catch (x) {
                  say(errText(x));
                }
              }}
            />
          </label>
          {recon && (
            <>
              <dl className="posTotals">
                <dt>{bi('Matched', 'मिलान')}</dt>
                <dd>{recon.summary.match}</dd>
                <dt>{bi('Amount differs', 'राशि अलग')}</dt>
                <dd>{recon.summary.valueMismatch}</dd>
                <dt>{bi('Invoice number differs', 'इनवॉइस नंबर अलग')}</dt>
                <dd>{recon.summary.invoiceMismatch}</dd>
                <dt>
                  {bi(
                    'In books, not filed by vendor',
                    'किताबों में, वेंडर ने फ़ाइल नहीं किया',
                  )}
                </dt>
                <dd>{recon.summary.onlyInBooks}</dd>
                <dt>
                  {bi(
                    'Filed by vendor, not in books',
                    'वेंडर ने फ़ाइल किया, किताबों में नहीं',
                  )}
                </dt>
                <dd>{recon.summary.onlyInPortal}</dd>
              </dl>
              <Table
                head={[
                  bi('Status', 'स्थिति'),
                  'GSTIN',
                  bi('Our bill', 'हमारा बिल'),
                  bi('Portal', 'पोर्टल'),
                  bi('Tax (books)', 'कर (किताबें)'),
                  bi('Tax (portal)', 'कर (पोर्टल)'),
                ]}
                rows={recon.rows.map((x) => [
                  x.status.replace(/_/g, ' '),
                  x.book?.gstin ?? x.portal?.gstin ?? '',
                  x.book
                    ? `${x.book.number}${x.vendor ? ' · ' + x.vendor : ''}`
                    : '—',
                  x.portal?.number ?? '—',
                  x.book ? r(x.book.tax) : '—',
                  x.portal ? r(x.portal.tax) : '—',
                ])}
                empty={bi(
                  'Nothing to match this month.',
                  'इस महीने मिलान के लिए कुछ नहीं।',
                )}
              />
            </>
          )}
        </section>
      )}
    </>
  );
}

// E12: TDS deducted on vendor bills for a quarter (Form 26Q data), with the
// deposit due each month and a CSV for the accountant or the return utility.
type Tds = {
  period: { from: string; to: string; returnDue: string };
  rows: {
    kind: 'bill' | 'debit_note';
    date: string;
    vendor: string;
    vendorName: string;
    docNo: string;
    pan: string | null;
    section: string | null;
    amount: number;
    tds: number;
    rateBp: number;
    notes: string[];
  }[];
  months: {
    month: string;
    section: string;
    deducted: number;
    depositDue: string;
  }[];
  sections: { section: string; amount: number; tds: number }[];
  total: number;
  flagged: number;
  payableAtEnd: number;
};
const thisQuarter = (d = new Date()) => {
  const m = d.getMonth() + 1,
    y = m < 4 ? d.getFullYear() - 1 : d.getFullYear();
  const q = m >= 4 && m <= 6 ? 1 : m <= 9 && m > 6 ? 2 : m > 9 ? 3 : 4;
  return `${y}-${String((y + 1) % 100).padStart(2, '0')} Q${q}`;
};

function TdsReturn({ bi, call, unit }: { bi: Bi; call: Call; unit: string }) {
  const [quarter, setQuarter] = useState(thisQuarter()),
    [data, setData] = useState<Tds | null>(null),
    [msg, say] = useState('');
  const quarters = (() => {
    const [y] = thisQuarter().split('-').map(Number) as [number];
    return [y, y - 1].flatMap((fy) =>
      [4, 3, 2, 1].map(
        (q) => `${fy}-${String((fy + 1) % 100).padStart(2, '0')} Q${q}`,
      ),
    );
  })();
  const note = (n: string) =>
    n === 'PAN_MISSING'
      ? bi(
          'No PAN: vendor has no GSTIN. Get the PAN; without it TDS is due at 20% (section 206AA).',
          'PAN नहीं: वेंडर का GSTIN नहीं है। PAN लें; उसके बिना TDS 20% पर (धारा 206AA)।',
        )
      : bi('No TDS section on the bill', 'बिल पर TDS धारा नहीं');
  const prepare = async () => {
    say('');
    try {
      setData((await call({ action: 'tds', unit, quarter })) as Tds);
    } catch (e) {
      setData(null);
      say(errText(e));
    }
  };
  const head = [
    bi('Date', 'तारीख'),
    bi('Vendor', 'वेंडर'),
    'PAN',
    bi('Section', 'धारा'),
    bi('Document', 'दस्तावेज़'),
    bi('Amount', 'राशि'),
    bi('Rate', 'दर'),
    'TDS',
    bi('Notes', 'नोट'),
  ];
  return (
    <section className="nejCard erpTds">
      <h3>{bi('TDS return (Form 26Q data)', 'TDS रिटर्न (फ़ॉर्म 26Q डेटा)')}</h3>
      <div className="erpFilters">
        <select
          aria-label={bi('Quarter', 'तिमाही')}
          value={quarter}
          onChange={(e) => (setQuarter(e.target.value), setData(null))}
        >
          {quarters.map((q) => (
            <option key={q} value={q}>
              {q}
            </option>
          ))}
        </select>
        <button
          className="primary"
          type="button"
          disabled={!unit}
          onClick={() => void prepare()}
        >
          {bi('Prepare TDS return', 'TDS रिटर्न तैयार करें')}
        </button>
      </div>
      {msg && (
        <p role="alert" className="erpWarn">
          {msg}
        </p>
      )}
      {data && (
        <>
          <dl className="posTotals">
            <dt>{bi('TDS deducted', 'काटा गया TDS')}</dt>
            <dd>₹{r(data.total)}</dd>
            <dt>{bi('Still payable at quarter end', 'तिमाही अंत में बाकी')}</dt>
            <dd>₹{r(data.payableAtEnd)}</dd>
            <dt>{bi('Return due', 'रिटर्न की आखिरी तारीख')}</dt>
            <dd>{data.period.returnDue}</dd>
          </dl>
          {data.flagged > 0 && (
            <p role="alert" className="erpWarn">
              {bi(
                `Rows needing attention before filing: ${data.flagged}`,
                `फ़ाइल से पहले ध्यान देने वाली लाइनें: ${data.flagged}`,
              )}
            </p>
          )}
          <h4>{bi('Deposit by month', 'महीने के हिसाब से जमा')}</h4>
          <Table
            head={[
              bi('Month', 'महीना'),
              bi('Section', 'धारा'),
              'TDS',
              bi('Deposit by', 'जमा की तारीख'),
            ]}
            rows={data.months.map((m) => [
              m.month,
              m.section,
              '₹' + r(m.deducted),
              m.depositDue,
            ])}
            empty={bi('No TDS this quarter', 'इस तिमाही में कोई TDS नहीं')}
          />
          <h4>{bi('Deductees', 'कटौती वाले')}</h4>
          <Table
            head={head}
            rows={data.rows.map((x) => [
              x.date,
              x.vendorName,
              x.pan ?? '—',
              x.section ?? '—',
              (x.kind === 'debit_note' ? bi('Debit note ', 'डेबिट नोट ') : '') +
                x.docNo,
              '₹' + r(x.amount),
              x.rateBp / 100 + '%',
              '₹' + r(x.tds),
              <span className="erpWrapCell" key="notes">
                {x.notes.map(note).join(' ')}
              </span>,
            ])}
            empty={bi('No TDS this quarter', 'इस तिमाही में कोई TDS नहीं')}
          />
          {data.rows.length > 0 && (
            <button
              type="button"
              onClick={() =>
                csv(
                  `tds-26q-${quarter.replace(' ', '-')}.csv`,
                  [
                    'Date',
                    'Vendor',
                    'PAN',
                    'Section',
                    'Document',
                    'Amount',
                    'Rate %',
                    'TDS',
                  ],
                  data.rows.map((x) => [
                    x.date,
                    x.vendorName,
                    x.pan ?? '',
                    x.section ?? '',
                    x.docNo,
                    rupee(x.amount),
                    x.rateBp / 100,
                    rupee(x.tds),
                  ]),
                )
              }
            >
              {bi('Download CSV', 'CSV डाउनलोड करें')}
            </button>
          )}
        </>
      )}
    </section>
  );
}
