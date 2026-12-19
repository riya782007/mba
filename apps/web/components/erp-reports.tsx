'use client';

import { type ReactNode, useState } from 'react';

import { csv, Table } from './erp-gst';

// ERP E7 reports: sales register with margin, store × month cross-tab, stock
// ageing, receivables and payables ageing, P&L and balance sheet.

type Bi = (en: string, hi: string) => string;
type Call = (body: Record<string, unknown>) => Promise<unknown>;
type Named = { id: string; code: string; name?: string; kind?: string };
type Kind =
  | 'sales'
  | 'franchise'
  | 'crossTab'
  | 'stockAge'
  | 'receivables'
  | 'payables'
  | 'statements';
type Line = { code: string; name: string; amount: number };

const r = (p: number) =>
  (p < 0 ? '−' : '') +
  (Math.abs(p) / 100).toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
const errText = (e: unknown) =>
  e && typeof e === 'object' && 'code' in e ? String(e.code) : 'LOAD_FAILED';
const monthStart = () => {
  const d = new Date();
  return d.toISOString().slice(0, 8) + '01';
};
const today = () => new Date().toISOString().slice(0, 10);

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
  const [kind, setKind] = useState<Kind>('sales');
  const [by, setBy] = useState('style');
  const [unit, setUnit] = useState('');
  const [site, setSite] = useState('');
  const [from, setFrom] = useState(monthStart());
  const [to, setTo] = useState(today());
  const [data, setData] = useState<Record<string, unknown> | null>(null);
  const [msg, say] = useState('');
  const names: Record<Kind, string> = {
    sales: bi('Sales register & margin', 'बिक्री रजिस्टर व मार्जिन'),
    franchise: bi('Franchise sell-through', 'फ्रैंचाइज़ी बिक्री'),
    crossTab: bi('Store × month', 'स्टोर × महीना'),
    stockAge: bi('Stock ageing', 'स्टॉक की उम्र'),
    receivables: bi('Customer dues', 'ग्राहकों का बकाया'),
    payables: bi('Vendor dues', 'वेंडर का बकाया'),
    statements: bi('P&L and balance sheet', 'लाभ-हानि व बैलेंस शीट'),
  };
  async function run() {
    say('');
    try {
      setData(
        (await call({
          action: 'report',
          kind,
          by,
          ...(unit ? { unit } : {}),
          ...(site ? { site } : {}),
          ...(['sales', 'franchise', 'crossTab', 'statements'].includes(kind)
            ? { from }
            : {}),
          to,
        })) as Record<string, unknown>,
      );
    } catch (e) {
      say(errText(e));
    }
  }
  const groups =
    kind === 'stockAge'
      ? ['style', 'store', 'brand', 'category']
      : ['day', 'month', 'store', 'style', 'brand', 'category'];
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
              setData(null),
              k === 'stockAge' &&
                !['style', 'store', 'brand', 'category'].includes(by) &&
                setBy('style')
            )}
          >
            {names[k]}
          </button>
        ))}
      </div>
      <div className="erpFilters">
        {(kind === 'sales' || kind === 'franchise' || kind === 'stockAge') && (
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
        {(kind === 'sales' || kind === 'franchise' || kind === 'stockAge') && (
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
        {['sales', 'franchise', 'crossTab', 'statements'].includes(kind) && (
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
      <button className="primary" type="button" onClick={() => void run()}>
        {bi('Show report', 'रिपोर्ट दिखाएँ')}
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

function Result({
  bi,
  kind,
  data,
}: {
  bi: Bi;
  kind: Kind;
  data: Record<string, unknown>;
}) {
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
