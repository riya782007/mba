'use client';

import type { LoyaltyReconciliation } from '@mba/erp-core';
import { type ReactNode, useEffect, useRef, useState } from 'react';

import { csv, Table } from './erp-gst';
import {
  readFilters,
  type Report as Kind,
  reportNames,
  setAddress,
} from './erp-navigation';

// ERP E7 reports: sales register with margin, store × month cross-tab, stock
// ageing, receivables and payables ageing, P&L and balance sheet.

type Bi = (en: string, hi: string) => string;
type Call = (body: Record<string, unknown>) => Promise<unknown>;
type Named = { id: string; code: string; name?: string; kind?: string };
type Line = { code: string; name: string; amount: number };

const r = (p: number) =>
  (p < 0 ? '−' : '') +
  (Math.abs(p) / 100).toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
const errText = (e: unknown) =>
  e && typeof e === 'object' && 'code' in e ? String(e.code) : 'LOAD_FAILED';
const today = () =>
  new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());

function L({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label>
      <span>{label}</span>
      {children}
    </label>
  );
}

export function ReportsTab({
  bi,
  units,
  sites,
  call,
}: {
  bi: Bi;
  units: Named[];
  sites: Named[];
  call: Call;
}) {
  const names = reportNames(bi);
  const [initial] = useState(() => readFilters('reports'));
  const [kind, setKind] = useState<Kind>(
    initial.report && Object.hasOwn(names, initial.report)
      ? (initial.report as Kind)
      : 'sales',
  );
  const [by, setBy] = useState(() =>
    initial.by && groupsFor(kind).includes(initial.by) ? initial.by : 'style',
  );
  const [unit, setUnit] = useState(
    () => units.find((u) => u.id === initial.unit)?.id ?? '',
  );
  const [site, setSite] = useState(
    () => sites.find((s) => s.id === initial.site)?.id ?? '',
  );
  const [from, setFrom] = useState(
    () => initial.from ?? today().slice(0, 8) + '01',
  );
  const [to, setTo] = useState(() => initial.to ?? today());
  const [data, setData] = useState<Record<string, unknown> | null>(null);
  const [msg, say] = useState('');
  const request = useRef(0);
  const [loading, setLoading] = useState(false);
  const period = [
    'sales',
    'franchise',
    'crossTab',
    'statements',
    'loyalty',
  ].includes(kind);
  const store = kind === 'sales' || kind === 'franchise' || kind === 'stockAge';
  useEffect(() => {
    setAddress('reports', {
      report: kind,
      unit,
      site: store ? site : '',
      by: store ? by : '',
      from: period ? from : '',
      to,
    });
  }, [kind, unit, site, by, from, to, store, period]);
  function clear() {
    request.current++;
    setLoading(false);
    setData(null);
    say('');
  }
  async function run() {
    clear();
    if (!to || (period && (!from || from > to))) {
      say(bi('Choose a valid date range.', 'सही तारीखें चुनें।'));
      return;
    }
    const current = request.current;
    setLoading(true);
    try {
      const result = await call({
        action: 'report',
        kind,
        by,
        ...(unit ? { unit } : {}),
        ...(store && site ? { site } : {}),
        ...(period ? { from } : {}),
        to,
      });
      if (current === request.current)
        setData(result as Record<string, unknown>);
    } catch (e) {
      if (current === request.current) say(errText(e));
    } finally {
      if (current === request.current) setLoading(false);
    }
  }
  const groups = groupsFor(kind);
  function groupsFor(kind: Kind) {
    return kind === 'stockAge'
      ? ['style', 'store', 'brand', 'category']
      : ['day', 'month', 'store', 'style', 'brand', 'category'];
  }
  const groupName: Record<string, string> = {
    day: bi('Day', 'दिन'),
    month: bi('Month', 'महीना'),
    store: bi('Store', 'स्टोर'),
    style: bi('Style', 'स्टाइल'),
    brand: bi('Brand', 'ब्रांड'),
    category: bi('Category', 'श्रेणी'),
  };

  return (
    <section className="nejCard">
      <div
        className="erpFilters"
        role="group"
        aria-label={bi('Report', 'रिपोर्ट')}
      >
        {(Object.keys(names) as Kind[]).map((k) => (
          <button
            key={k}
            type="button"
            aria-pressed={kind === k}
            onClick={() => (
              setKind(k),
              clear(),
              k === 'stockAge' &&
                !['style', 'store', 'brand', 'category'].includes(by) &&
                setBy('style')
            )}
          >
            {names[k]}
          </button>
        ))}
      </div>
      <div className="erpFilters" onChangeCapture={clear}>
        {store && (
          <L label={bi('Group by', 'समूह')}>
            <select value={by} onChange={(e) => setBy(e.target.value)}>
              {groups.map((g) => (
                <option key={g} value={g}>
                  {groupName[g]}
                </option>
              ))}
            </select>
          </L>
        )}
        <L label={bi('Legal entity', 'कानूनी इकाई')}>
          <select value={unit} onChange={(e) => setUnit(e.target.value)}>
            <option value="">{bi('All', 'सभी')}</option>
            {units.map((u) => (
              <option key={u.id} value={u.id}>
                {u.code}
              </option>
            ))}
          </select>
        </L>
        {store && (
          <L label={bi('Store', 'स्टोर')}>
            <select value={site} onChange={(e) => setSite(e.target.value)}>
              <option value="">{bi('All', 'सभी')}</option>
              {sites.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.code}
                </option>
              ))}
            </select>
          </L>
        )}
        {period && (
          <L label={bi('From', 'से')}>
            <input
              type="date"
              value={from}
              onChange={(e) => setFrom(e.target.value)}
            />
          </L>
        )}
        <L
          label={
            kind === 'stockAge' || kind === 'receivables' || kind === 'payables'
              ? bi('As on', 'तारीख तक')
              : bi('To', 'तक')
          }
        >
          <input
            type="date"
            value={to}
            onChange={(e) => setTo(e.target.value)}
          />
        </L>
      </div>
      <button
        className="primary"
        type="button"
        disabled={loading}
        onClick={() => void run()}
      >
        {loading
          ? bi('Loading…', 'लोड हो रहा है…')
          : bi('Show report', 'रिपोर्ट दिखाएँ')}
      </button>
      {msg && (
        <p role="alert" className="erpWarn">
          {msg}
        </p>
      )}
      {data && <Result bi={bi} kind={kind} data={data} />}
    </section>
  );
}

type LoyaltyRow = LoyaltyReconciliation & { unit: string; code: string };
type LoyaltyResult = { from: string; to: string; rows: LoyaltyRow[] };

// Format signed integer paise without losing a paisa at large amounts.
function loyaltyAmount(paise: number, exportCell = false) {
  const digits = String(Math.abs(paise)).padStart(3, '0');
  const whole = digits.slice(0, -2);
  const amount = exportCell
    ? whole
    : '₹' + Number(whole).toLocaleString('en-IN');
  return (
    (paise < 0 ? (exportCell ? '-' : '−') : '') +
    amount +
    '.' +
    digits.slice(-2)
  );
}

function LoyaltyReport({ bi, data }: { bi: Bi; data: LoyaltyResult }) {
  const { from, to, rows } = data;
  if (!rows.length)
    return (
      <p className="erpEmpty">
        {bi('No legal entities found.', 'कोई कानूनी इकाई नहीं मिली।')}
      </p>
    );
  const labels = [
    ['opening', bi('Opening balance', 'शुरुआती शेष')],
    ['earn', bi('Earned', 'कमाए गए')],
    ['redeem', bi('Redeemed', 'भुगतान में इस्तेमाल')],
    ['refund', bi('Refunded', 'वापस मिले')],
    ['reverse', bi('Reversed on return', 'वापसी पर कटे')],
    ['expire', bi('Expired', 'अवधि समाप्त')],
    ['closing', bi('Closing balance', 'अंतिम शेष')],
  ] as const;
  const head = [
    bi('Movement', 'विवरण'),
    bi('Points', 'अंक'),
    bi('Value', 'राशि'),
  ];
  const horizon = [
    ['overdue', bi('Awaiting expiry posting', 'अवधि समाप्त, प्रविष्टि बाकी')],
    ['soon', bi('Next 30 days', 'अगले 30 दिन')],
    ['later', bi('Later', 'उसके बाद')],
    ['never', bi('No expiry', 'बिना समय सीमा')],
  ] as const;
  const validity = bi('When points expire', 'अंक कब समाप्त होंगे');
  const ledger = bi('Ledger • 2410', 'खाता • 2410');
  const difference = bi('Closing less ledger', 'अंतिम शेष और खाते का अंतर');
  function download() {
    csv(
      `loyalty-${from}-${to}.csv`,
      ['Legal entity', 'From', 'To', ...head.slice(0, 2), 'Value (INR)'],
      rows.flatMap((row) => {
        const base = [row.code, from, to];
        return [
          ...labels.map(([key, name]) => [
            ...base,
            name,
            row[key].points,
            loyaltyAmount(row[key].value, true),
          ]),
          ...(
            [
              [ledger, row.ledger],
              [difference, row.difference],
            ] as const
          ).map(([name, value]) => [
            ...base,
            name,
            '',
            value === null ? 'Unavailable' : loyaltyAmount(value, true),
          ]),
          ...(row.expiry
            ? horizon.map(([key, name]) => [
                ...base,
                name,
                row.expiry[key].points,
                loyaltyAmount(row.expiry[key].value, true),
              ])
            : []),
        ];
      }),
    );
  }
  const heading = bi('Loyalty reconciliation', 'लॉयल्टी अंकों का मिलान');
  return (
    <section className="loyaltyReport" aria-label={heading}>
      <div className="loyaltyHeading">
        <div>
          <h3>{heading}</h3>
          <span>
            {from} – {to}
          </span>
        </div>
        <button type="button" onClick={download}>
          {bi('Download CSV', 'CSV डाउनलोड करें')}
        </button>
      </div>
      <p>
        {bi(
          'Expiry reduces the balance on the day it is posted. Spendable points can be lower.',
          'अवधि समाप्त होने की प्रविष्टि दर्ज होने पर शेष घटता है। इस्तेमाल के लिए कम अंक उपलब्ध हो सकते हैं।',
        )}
      </p>
      <div className="loyaltyUnits">
        {rows.map((row) => (
          <article key={row.unit}>
            <div className="loyaltyHeading">
              <h4>{row.code}</h4>
              <strong
                className={row.difference === 0 ? 'loyaltyBalanced' : 'erpWarn'}
              >
                {row.difference === null
                  ? bi('Account 2410 unavailable', 'खाता 2410 उपलब्ध नहीं है')
                  : row.difference === 0
                    ? bi('Balanced', 'मिलान सही है')
                    : bi('Difference of ', 'अंतर ') +
                      loyaltyAmount(row.difference)}
              </strong>
            </div>
            <div className="loyaltyBreakdown">
              <div>
                <Table
                  label={heading + ' · ' + row.code}
                  empty=""
                  head={head}
                  rows={labels.map(([key, label]) => [
                    label,
                    row[key].points.toLocaleString('en-IN'),
                    loyaltyAmount(row[key].value),
                  ])}
                />
                <dl>
                  <div>
                    <dt>{ledger}</dt>
                    <dd>
                      {row.ledger === null ? '—' : loyaltyAmount(row.ledger)}
                    </dd>
                  </div>
                  <div>
                    <dt>{difference}</dt>
                    <dd>
                      {row.difference === null
                        ? '—'
                        : loyaltyAmount(row.difference)}
                    </dd>
                  </div>
                </dl>
              </div>
              {row.expiry && (
                <div>
                  <Table
                    label={validity + ' · ' + row.code}
                    head={[validity, ...head.slice(1)]}
                    empty=""
                    rows={horizon.map(([key, label]) => [
                      label,
                      row.expiry[key].points.toLocaleString('en-IN'),
                      loyaltyAmount(row.expiry[key].value),
                    ])}
                  />
                  <p>
                    {bi(
                      'The 30 days start on ' +
                        to +
                        '. This assumes no further redemptions or returns.',
                      '30 दिन ' +
                        to +
                        ' से गिने गए हैं। इसमें आगे के भुगतान या वापसी शामिल नहीं हैं।',
                    )}
                  </p>
                </div>
              )}
            </div>
          </article>
        ))}
      </div>
    </section>
  );
}

function Result({
  bi,
  kind,
  data,
}: {
  bi: Bi;
  kind: Kind;
  data: Record<string, unknown>;
}) {
  if (kind === 'loyalty')
    return <LoyaltyReport bi={bi} data={data as LoyaltyResult} />;
  if (kind === 'sales') {
    const rows = data.rows as {
      key: string;
      qty: number;
      taxable: number;
      tax: number;
      cost: number;
      margin: number;
      marginBp: number;
    }[];
    const t = data.total as {
      qty: number;
      taxable: number;
      tax: number;
      cost: number;
      margin: number;
    };
    const head = [
      bi('Group', 'समूह'),
      bi('Qty', 'मात्रा'),
      bi('Sales (ex GST)', 'बिक्री (GST रहित)'),
      'GST',
      bi('Cost', 'लागत'),
      bi('Margin', 'मार्जिन'),
      '%',
    ];
    const body = rows.map((x) => [
      x.key,
      x.qty,
      r(x.taxable),
      r(x.tax),
      r(x.cost),
      r(x.margin),
      (x.marginBp / 100).toFixed(1),
    ]);
    return (
      <>
        <Table
          head={head}
          rows={[
            ...body,
            [
              bi('Total', 'कुल'),
              t.qty,
              r(t.taxable),
              r(t.tax),
              r(t.cost),
              r(t.margin),
              t.taxable ? ((t.margin * 100) / t.taxable).toFixed(1) : '0',
            ],
          ]}
          empty={bi('No sales in this period.', 'इस अवधि में कोई बिक्री नहीं।')}
        />
        <button
          type="button"
          onClick={() =>
            csv(
              'sales-register.csv',
              ['group', 'qty', 'sales', 'gst', 'cost', 'margin'],
              rows.map((x) => [
                x.key,
                x.qty,
                x.taxable / 100,
                x.tax / 100,
                x.cost / 100,
                x.margin / 100,
              ]),
            )
          }
        >
          CSV
        </button>
      </>
    );
  }
  if (kind === 'franchise') {
    const rows = data.rows as { key: string; qty: number; value: number }[];
    const t = data.total as { qty: number; value: number };
    return (
      <>
        <Table
          head={[
            bi('Group', 'समूह'),
            bi('Qty sold', 'बिकी मात्रा'),
            bi('Sale value (with GST)', 'बिक्री रकम (GST सहित)'),
          ]}
          rows={[
            ...rows.map((x) => [x.key, x.qty, r(x.value)]),
            [bi('Total', 'कुल'), t.qty, r(t.value)],
          ]}
          empty={bi(
            'No franchise sales reported in this period.',
            'इस अवधि में फ्रैंचाइज़ी की कोई बिक्री दर्ज नहीं।',
          )}
        />
        <button
          type="button"
          onClick={() =>
            csv(
              'franchise-sales.csv',
              ['group', 'qty', 'value'],
              rows.map((x) => [x.key, x.qty, x.value / 100]),
            )
          }
        >
          CSV
        </button>
      </>
    );
  }
  if (kind === 'crossTab') {
    const months = data.months as string[];
    const rows = data.rows as { store: string; values: number[] }[];
    return (
      <Table
        head={[bi('Store', 'स्टोर'), ...months]}
        rows={rows.map((x) => [x.store, ...x.values.map(r)])}
        empty={bi('No sales in this period.', 'इस अवधि में कोई बिक्री नहीं।')}
      />
    );
  }
  if (kind === 'stockAge') {
    const buckets = data.buckets as string[];
    const rows = data.rows as { key: string; qty: number[]; value: number[] }[];
    return (
      <Table
        head={[
          bi('Group', 'समूह'),
          ...buckets.map((b) => b + ' ' + bi('days', 'दिन')),
        ]}
        rows={rows.map((x) => [
          x.key,
          ...x.value.map((v, i) => (v ? `${x.qty[i]} · ₹${r(v)}` : '—')),
        ])}
        empty={bi('No stock.', 'कोई स्टॉक नहीं।')}
      />
    );
  }
  if (kind === 'receivables' || kind === 'payables') {
    const buckets = data.buckets as string[];
    const rows = data.rows as {
      party: string;
      buckets: number[];
      total: number;
    }[];
    return (
      <Table
        head={[
          bi('Party', 'पार्टी'),
          ...buckets.map((b) =>
            b === 'Not due'
              ? bi('Not due', 'अभी देय नहीं')
              : b + ' ' + bi('days late', 'दिन देर'),
          ),
          bi('Total', 'कुल'),
        ]}
        rows={rows.map((x) => [x.party, ...x.buckets.map(r), r(x.total)])}
        empty={bi('Nothing outstanding.', 'कुछ बकाया नहीं।')}
      />
    );
  }
  const pnl = data.pnl as { income: Line[]; expense: Line[]; profit: number };
  const bs = data.balanceSheet as {
    assets: Line[];
    liabilities: Line[];
    equity: Line[];
    totalAssets: number;
    totalLiabilitiesAndEquity: number;
  };
  const lines = (l: Line[]) => l.map((x) => [x.code, x.name, r(x.amount)]);
  const head = [bi('Code', 'कोड'), bi('Account', 'खाता'), bi('Amount', 'राशि')];
  return (
    <div className="nejGrid">
      <div>
        <h4>{bi('Profit & loss', 'लाभ-हानि')}</h4>
        <Table
          head={head}
          rows={[
            ...lines(pnl.income),
            ...lines(pnl.expense).map(([c, n, a]) => [c, n, '(' + a + ')']),
            ['', bi('Profit', 'लाभ'), r(pnl.profit)],
          ]}
          empty=""
        />
      </div>
      <div>
        <h4>{bi('Balance sheet', 'बैलेंस शीट')}</h4>
        <Table
          head={head}
          rows={[
            ...lines(bs.assets),
            ['', bi('Total assets', 'कुल संपत्ति'), r(bs.totalAssets)],
            ...lines(bs.liabilities),
            ...lines(bs.equity),
            [
              '',
              bi('Liabilities and equity', 'देनदारियाँ व पूँजी'),
              r(bs.totalLiabilitiesAndEquity),
            ],
          ]}
          empty=""
        />
      </div>
    </div>
  );
}
