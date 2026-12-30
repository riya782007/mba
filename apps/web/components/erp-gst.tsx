'use client';

import { read2B, type reconcile2B, review2B, type Status } from '@mba/erp-core';
import { type ReactNode, useMemo, useState } from 'react';

// ERP E5 GST returns screens: GSTR-1 tables with CSV downloads, the GSTR-3B
// summary with credit set-off, and GSTR-2B reconciliation of purchase invoices
// against the file downloaded from the GST portal.

type Bi = (en: string, hi: string) => string;
type Call = (body: Record<string, unknown>) => Promise<unknown>;
type Named = {
  gstin?: string | null;
  id: string;
  code: string;
  legalName?: string;
};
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
type ReconRow = ReturnType<typeof reconcile2B>[number] & {
  vendor?: string | null;
  docNo?: string | null;
};
type Recon = { rows: ReconRow[]; summary: Record<string, number> };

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
  const esc = (v: string | number) => {
    const value =
      typeof v === 'number'
        ? String(v)
        : /^\s*[=+@-]/.test(v) && !/^-[0-9]+(?:\.[0-9]+)?$/.test(v)
          ? "'" + v
          : v;
    return /[",\n\r]/.test(value)
      ? '"' + value.replaceAll('"', '""') + '"'
      : value;
  };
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

export const parse2B = read2B;
function fileCell(value?: string | null) {
  const clean = (value ?? '').replace(/[\r\n\t]/g, ' ');
  return /^\s*[=+@-]/.test(clean) ? "'" + clean : clean;
}

function GstReview({
  rows,
  bi,
  month,
  unit,
}: {
  rows: ReconRow[];
  bi: Bi;
  month: string;
  unit: string;
}) {
  const review = useMemo(() => review2B(rows), [rows]);
  const [vendor, select] = useState('');
  const [exceptions, only] = useState(false);
  const [page, go] = useState(0);
  const labels: Record<Status, string> = {
    match: bi('Matched', 'मिलान'),
    only_in_books: bi('In books only', 'केवल किताबों में'),
    only_in_portal: bi('In file only', 'केवल फ़ाइल में'),
    invoice_mismatch: bi('Check number', 'नंबर जाँचें'),
    value_mismatch: bi('Check amount', 'राशि जाँचें'),
    ambiguous: bi('Ambiguous', 'अस्पष्ट'),
    credit_review: bi('Review credit', 'क्रेडिट जाँचें'),
  };
  const next: Record<Status, string> = {
    match: bi(
      'Verify eligibility separately before claiming ITC.',
      'ITC लेने से पहले पात्रता अलग से जाँचें।',
    ),
    only_in_books: bi(
      'Check the GSTIN, return period and whether the supplier uploaded this invoice. Keep the credit under review.',
      'GSTIN, अवधि और सप्लायर का अपलोड जाँचें। क्रेडिट समीक्षा में रखें।',
    ),
    only_in_portal: bi(
      'Locate the original bill and receipt. Check another period before entering a purchase.',
      'मूल बिल और प्राप्ति खोजें। खरीद दर्ज करने से पहले दूसरी अवधि जाँचें।',
    ),
    invoice_mismatch: bi(
      'Compare series, leading zeros, slashes and amendments with the original. Check for a duplicate first.',
      'मूल बिल की श्रृंखला, शुरुआती शून्य, स्लैश और संशोधन देखें। पहले डुप्लिकेट जाँचें।',
    ),
    value_mismatch: bi(
      'Compare taxable value, rate and each tax head. Check for freight, credit notes or amendments.',
      'कर योग्य मूल्य, दर और कर मद जाँचें। भाड़ा, क्रेडिट नोट और संशोधन देखें।',
    ),
    ambiguous: bi(
      'More than one match is possible. Check the GSTIN, invoice date and original document.',
      'एक से अधिक मिलान संभव हैं। GSTIN, तारीख और मूल बिल जाँचें।',
    ),
    credit_review: bi(
      'Check IMS status, eligibility and blocked credit with the accountant. A matching amount alone does not establish eligibility.',
      'IMS स्थिति, पात्रता और ब्लॉक्ड क्रेडिट अकाउंटेंट से जाँचें। केवल राशि मिलना पर्याप्त नहीं है।',
    ),
  };
  const gstin = (x: ReconRow) => x.book?.gstin ?? x.portal?.gstin ?? '';
  const pending = rows.filter(
    (x) => x.status !== 'match' && (!vendor || vendor === gstin(x)),
  );
  const shown = exceptions || vendor ? pending : rows;
  const size = 50;
  const download = () =>
    csv(
      'gst-review-' + month + '.csv',
      [
        'Entity',
        'Period',
        'Supplier GSTIN',
        'Vendor',
        'Review reason',
        'Book document',
        'Book invoice',
        'File invoice',
        'Taxable books INR',
        'Taxable file INR',
        'Book tax INR',
        'File tax INR',
        'IMS',
        'ITC unavailable',
      ],
      pending.map((x) => [
        fileCell(unit),
        month,
        fileCell(gstin(x)),
        fileCell(x.vendor),
        x.status,
        fileCell(x.docNo),
        fileCell(x.book?.number),
        fileCell(x.portal?.number),
        x.book ? rupee(x.book.taxable) : '',
        x.portal ? rupee(x.portal.taxable) : '',
        x.book ? rupee(x.book.tax) : '',
        x.portal ? rupee(x.portal.tax) : '',
        x.portal?.ims ?? '',
        x.portal?.itcUnavailable ? 'Y' : '',
      ]),
    );
  return (
    <>
      <h4>{bi('Supplier review before payment', 'भुगतान से पहले विक्रेता जाँच')}</h4>
      <p>
        {bi(
          'B2B invoices only. Compare notes and amendments separately. A missing row can reflect timing or file scope. Review with the supplier before paying or claiming credit. This report cannot hold a payment or file a return.',
          'केवल B2B इनवॉइस। नोट्स और संशोधन अलग जाँचें। तारीख या फ़ाइल के दायरे से भी अंतर आ सकता है। भुगतान या क्रेडिट लेने से पहले विक्रेता से जाँचें। यहाँ भुगतान नहीं रुकता और रिटर्न फ़ाइल नहीं होता।',
        )}
      </p>
      <dl className="posTotals">
        <dt>{bi('Rows to review', 'जाँच की पंक्तियाँ')}</dt>
        <dd>{review.exceptions}</dd>
        <dt>{bi('Positive book tax under review', 'जाँच के अधीन धनात्मक कर')}</dt>
        <dd>₹{r(review.bookTax)}</dd>
      </dl>
      {review.vendors.length > 0 && (
        <>
          <label>
            {bi('Supplier exceptions', 'विक्रेता अंतर')}
            <select
              value={vendor}
              onChange={(e) => {
                select(e.target.value);
                go(0);
              }}
            >
              <option value="">{bi('All suppliers', 'सभी विक्रेता')}</option>
              {review.vendors.map((g) => (
                <option key={g.gstin} value={g.gstin}>
                  {g.gstin} · ₹{r(g.bookTax)}
                </option>
              ))}
            </select>
          </label>
          {vendor &&
            review.vendors
              .filter((g) => g.gstin === vendor)
              .map((g) => (
                <p key={g.gstin}>
                  {bi('Book rows', 'किताबें')} {g.bookCount} · ₹{r(g.bookTax)} /
                  −₹{r(g.bookReversals)}
                  <br />
                  {bi('File rows', 'फ़ाइल')} {g.portalCount} · ₹{r(g.portalTax)}{' '}
                  / −₹{r(g.portalReversals)}
                </p>
              ))}
          <div className="planHeading">
            {!vendor && (
              <button
                type="button"
                aria-pressed={exceptions}
                onClick={() => {
                  only(!exceptions);
                  go(0);
                }}
              >
                {exceptions
                  ? bi('Show all rows', 'सभी दिखाएँ')
                  : bi('Show exceptions only', 'केवल अंतर दिखाएँ')}
              </button>
            )}
            <button type="button" onClick={download}>
              {bi('Export exceptions', 'अंतर डाउनलोड करें')} ({pending.length})
            </button>
          </div>
        </>
      )}
      {shown.length > size && (
        <div className="planHeading">
          <button type="button" disabled={!page} onClick={() => go(page - 1)}>
            {bi('Previous', 'पिछला')}
          </button>
          {page * size + 1}–{Math.min((page + 1) * size, shown.length)} /{' '}
          {shown.length}
          <button
            type="button"
            disabled={(page + 1) * size >= shown.length}
            onClick={() => go(page + 1)}
          >
            {bi('Next', 'अगला')}
          </button>
        </div>
      )}
      <Table
        label={bi('GSTR-2B comparison', 'GSTR-2B तुलना')}
        head={[
          bi('Status', 'स्थिति'),
          'GSTIN',
          bi('Our bill', 'हमारा बिल'),
          bi('File', 'फ़ाइल'),
          bi('Taxable (books)', 'कर योग्य (किताबें)'),
          bi('Taxable (file)', 'कर योग्य (फ़ाइल)'),
          bi('Tax (books)', 'कर (किताबें)'),
          bi('Tax (file)', 'कर (फ़ाइल)'),
          'IMS / ITC',
        ]}
        rows={shown.slice(page * size, (page + 1) * size).map((x) => [
          <span>
            {labels[x.status]}
            {x.status !== 'match' && (
              <details>
                <summary>{bi('Why?', 'क्यों?')}</summary>
                <p>{next[x.status]}</p>
              </details>
            )}
          </span>,
          gstin(x),
          x.book ? x.book.number + (x.vendor ? ' · ' + x.vendor : '') : '—',
          x.portal?.number ?? '—',
          x.book ? r(x.book.taxable) : '—',
          x.portal ? r(x.portal.taxable) : '—',
          x.book ? r(x.book.tax) : '—',
          x.portal ? r(x.portal.tax) : '—',
          [
            x.portal?.ims,
            x.portal?.itcUnavailable
              ? bi('ITC unavailable', 'ITC उपलब्ध नहीं')
              : '',
          ]
            .filter(Boolean)
            .join(' · ') || '—',
        ])}
        empty={bi(
          'Nothing to match this month.',
          'इस महीने मिलान के लिए कुछ नहीं।',
        )}
      />
    </>
  );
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
  const [reading, setReading] = useState(false);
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
          disabled={reading}
          aria-label={bi('Legal entity', 'कानूनी इकाई')}
          value={unit}
          onChange={(e) => (
            setUnit(e.target.value),
            set1(null),
            set3(null),
            say(''),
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
          disabled={reading}
          aria-label={bi('Return month', 'रिटर्न का महीना')}
          type="month"
          value={month}
          onChange={(e) => (
            setMonth(e.target.value),
            set1(null),
            set3(null),
            say(''),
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
          <p>
            {bi(
              'Optional fifth CSV column ims accepts accepted, pending or rejected. Upload one entity and month per file. The invoice number and both amounts are required.',
              'CSV में पाँचवाँ कॉलम ims वैकल्पिक है। accepted, pending या rejected लिखें। हर फ़ाइल में एक इकाई और एक महीना रखें। इनवॉइस नंबर और दोनों राशियाँ ज़रूरी हैं।',
            )}
          </p>
          <label>
            <span>
              {bi(
                'GSTR-2B file from the GST portal (JSON) or CSV: gstin,invoice,taxable,tax',
                'GST पोर्टल की GSTR-2B फ़ाइल (JSON) या CSV: gstin,invoice,taxable,tax',
              )}
            </span>
            <input
              type="file"
              disabled={reading || !month || !unit}
              accept=".json,.csv,application/json,text/csv"
              onChange={async (e) => {
                const f = e.target.files?.[0];
                if (!f) return;
                e.target.value = '';
                setRecon(null);
                say('');
                setReading(true);
                try {
                  if (f.size > 8 * 1024 * 1024)
                    throw new Error('FILE_TOO_LARGE');
                  const portal = parse2B(await f.text(), {
                    month,
                    gstin: units.find((u) => u.id === unit)?.gstin,
                  });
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
                  const code = errText(x);
                  say(
                    code === 'WRONG_PERIOD'
                      ? bi(
                          'The file is for another return month.',
                          'फ़ाइल दूसरे महीने की है।',
                        )
                      : code === 'WRONG_GSTIN'
                        ? bi(
                            'The recipient GSTIN does not match this entity.',
                            'प्राप्तकर्ता GSTIN इस इकाई से मेल नहीं खाता।',
                          )
                        : code === 'INVALID_GSTIN' ||
                            code === 'INVALID_STATE_CODE'
                          ? bi(
                              'Check supplier GSTINs and their check digits.',
                              'विक्रेता GSTIN और चेक अंक जाँचें।',
                            )
                          : code === 'INVALID_2B_FILE' ||
                              x instanceof SyntaxError ||
                              f.size > 8 * 1024 * 1024
                            ? bi(
                                'Check the B2B file format, amounts and IMS column. Use 1–5,000 rows and up to 8 MB.',
                                'B2B फ़ाइल का प्रारूप, राशि व IMS जाँचें। 1–5,000 पंक्तियाँ और अधिकतम 8 MB रखें।',
                              )
                            : bi(
                                'Could not compare bills. Try again.',
                                'मिलान नहीं हुआ। फिर कोशिश करें।',
                              ),
                  );
                } finally {
                  setReading(false);
                }
              }}
            />
          </label>
          {reading && (
            <p role="status">{bi('Checking invoices…', 'इनवॉइस जाँच रहे हैं…')}</p>
          )}
          {recon && (
            <>
              <dl className="posTotals">
                <dt>{bi('Matched', 'मिलान')}</dt>
                <dd>{recon.summary.match}</dd>
                <dt>{bi('Amount differs', 'राशि अलग')}</dt>
                <dd>{recon.summary.valueMismatch}</dd>
                <dt>{bi('Invoice number differs', 'इनवॉइस नंबर अलग')}</dt>
                <dd>{recon.summary.invoiceMismatch}</dd>
                <dt>{bi('In books only', 'केवल किताबों में')}</dt>
                <dd>{recon.summary.onlyInBooks}</dd>
                <dt>{bi('In file only', 'केवल फ़ाइल में')}</dt>
                <dd>{recon.summary.onlyInPortal}</dd>
                <dt>{bi('Ambiguous rows', 'अस्पष्ट पंक्तियाँ')}</dt>
                <dd>{recon.summary.ambiguous}</dd>
                <dt>{bi('Credit flags', 'क्रेडिट की जाँच')}</dt>
                <dd>{recon.summary.creditReview}</dd>
              </dl>
              <GstReview
                rows={recon.rows}
                month={month}
                unit={units.find((u) => u.id === unit)?.code ?? unit}
                bi={bi}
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
