'use client';

import './erp-dashboard.css';

import {
  type BriefFact,
  dashboardPeriod,
  type ManagementDashboard as Dashboard,
} from '@mba/erp-core';
import { useEffect, useRef, useState } from 'react';

import { csv, Table } from './erp-gst';
import { readFilters, setAddress } from './erp-navigation';
import { readerName } from './reader-name';

type Bi = (en: string, hi: string) => string;
type Place = { id: string; code: string; name: string };
type Filters = { from: string; to: string; unit: string; preset: string };
const today = () =>
  new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
function dates(preset: string) {
  const to = today();
  const first = to.slice(0, 8) + '01';
  const shift = (day: string, n: number) =>
    new Date(Date.parse(day) + n * 86400000).toISOString().slice(0, 10);
  if (preset === 'last') {
    const end = shift(first, -1);
    return { from: end.slice(0, 8) + '01', to: end };
  }
  if (preset === 'year')
    return {
      from:
        String(Number(to.slice(0, 4)) - (to.slice(5, 7) < '04' ? 1 : 0)) +
        '-04-01',
      to,
    };
  if (preset === 'week' || preset === 'thirty')
    return { from: shift(to, preset === 'week' ? -6 : -29), to };
  return { from: first, to };
}
function decimal(p: number, group = false) {
  const digits = String(Math.abs(p)).padStart(3, '0');
  const whole = digits.slice(0, -2);
  return (
    (p < 0 ? '-' : '') +
    (group ? Number(whole).toLocaleString('en-IN') : whole) +
    '.' +
    digits.slice(-2)
  );
}
const money = (p: number) =>
  (p < 0 ? '−' : '') + '₹' + decimal(Math.abs(p), true);
const rate = (bp: number | null) => (bp === null ? '—' : decimal(bp) + '%');
const bands = ['0–30', '31–60', '61–90', '91–180', '181+'];
function capitalLines(d: Dashboard, bi: Bi) {
  const c = d.capital;
  return c
    ? ([
        [bi('Inventory', 'स्टॉक'), c.inventory],
        [bi('Goods in transit', 'रास्ते में माल'), c.transit],
        [bi('At job workers', 'कारीगरों के पास'), c.work],
        [bi('Customer receivables', 'ग्राहकों से लेना'), c.customers],
        [bi('Less vendor payables', 'घटाएँ · सप्लायर को देना'), -c.vendors],
        [bi('Less uninvoiced receipts', 'घटाएँ · बिना बिल का माल'), -c.grni],
      ] as const)
    : [];
}
function download(d: Dashboard, scope: string) {
  const p = d.period;
  const metrics = (r: Dashboard['current']) => [
    decimal(r.sales),
    decimal(r.cost),
    decimal(r.margin),
    r.rateBp === null ? '' : decimal(r.rateBp),
  ];
  const headings = ['Sales ex GST', 'Cost', 'Gross margin', 'Margin %'];
  csv(
    `dashboard-${scope}-${p.from}-${p.to}.csv`,
    ['Entity', 'From', 'To', 'Currency'],
    [
      [scope, p.from, p.to, 'INR'],
      [],
      ['Period', 'From', 'To', ...headings],
      ['Selected', p.from, p.to, ...metrics(d.current)],
      ['Previous', p.previousFrom, p.previousTo, ...metrics(d.previous)],
      [],
      ['Date', ...headings],
      ...d.trend.map((r) => [r.date, ...metrics(r)]),
      [],
      ['Location', ...headings, 'Stock', 'Over 90 days'],
      ...d.locations.map((r) => [
        r.code || 'Unassigned',
        ...metrics(r),
        decimal(r.stock),
        decimal(r.slow),
      ]),
      [],
      ['Age in days', 'Stock'],
      ...d.inventory.bands.map((n, i) => [bands[i] ?? '', decimal(n)]),
      ['Total stock', decimal(d.inventory.total)],
      ['Over 90 days', decimal(d.inventory.slow)],
      [],
      ['Working capital components', 'Signed amount'],
      ...capitalLines(d, (en) => en).map(([name, value]) => [
        name,
        decimal(value),
      ]),
      [
        'Trade working capital',
        d.capital ? decimal(d.capital.net) : 'Unavailable',
      ],
      ...(d.capital ? [['Stock less ledger', decimal(d.capital.gap)]] : []),
      ...(d.deficits
        ? [
            [
              'Negative-stock sales in comparison window. Margin uses line costs.',
            ],
          ]
        : []),
      ...(d.negative
        ? [['Negative historical stock layers. Check posting dates.']]
        : []),
    ],
  );
}

export function ManagementTab({
  call,
  bi,
  sites,
  units,
}: {
  call: (body: Record<string, unknown>) => Promise<unknown>;
  bi: Bi;
  sites: Place[];
  units: { id: string; code: string }[];
}) {
  const [filters, set] = useState<Filters>(() => {
    const f = readFilters('dashboard');
    const unit = units.find((u) => u.id === f.unit)?.id ?? '';
    if (f.from && f.to)
      return { from: f.from, to: f.to, preset: 'custom', unit };
    return { ...dates('month'), preset: 'month', unit };
  });
  const [data, show] = useState<Dashboard | null>(null);
  const [error, say] = useState('');
  const [busy, wait] = useState(false);
  const request = useRef(0);
  const { unit, from, to, preset } = filters;
  useEffect(() => {
    setAddress('dashboard', { unit, from, to });
  }, [unit, from, to]);
  const scope = units.find((u) => u.id === unit)?.code ?? 'All';
  function change(patch: Partial<Filters>) {
    request.current++;
    show(null);
    wait(false);
    say('');
    set({ ...filters, ...patch });
  }
  async function run() {
    const seq = ++request.current;
    show(null);
    say('');
    try {
      dashboardPeriod(from, to);
    } catch {
      say(
        bi(
          'Choose a valid period of up to 366 days.',
          '366 दिन तक की सही तारीखें चुनें।',
        ),
      );
      return;
    }
    wait(true);
    try {
      const result = await call({
        action: 'report',
        kind: 'dashboard',
        from,
        to,
        ...(unit ? { unit } : {}),
      });
      if (seq === request.current) show(result as Dashboard);
    } catch {
      if (seq === request.current)
        say(
          bi(
            'Could not load the dashboard. Please try again.',
            'डैशबोर्ड लोड नहीं हुआ। फिर कोशिश करें।',
          ),
        );
    } finally {
      if (seq === request.current) wait(false);
    }
  }
  useEffect(() => {
    void run();
    return () => {
      request.current++;
    };
    // Subsequent requests use the explicit Update button.
  }, []);
  const title = bi('Management dashboard', 'प्रबंधन डैशबोर्ड');
  return (
    <section className="tradeDash" aria-label={title}>
      <div className="tdHeading">
        <div>
          <span className="tdKicker">
            {bi('Business overview', 'व्यापार का सार')}
          </span>
          <h2>{title}</h2>
        </div>
        {data && (
          <button
            type="button"
            className="tdExport"
            onClick={() => download(data, scope)}
          >
            <svg
              viewBox="0 0 20 20"
              width="18"
              height="18"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.7"
              aria-hidden="true"
            >
              <path d="M10 2v10m-4-4 4 4 4-4M3 12v5h14v-5" />
            </svg>
            {bi('Export CSV', 'CSV डाउनलोड करें')}
          </button>
        )}
      </div>
      <div className="tdFilters">
        <label>
          {bi('Legal entity', 'कानूनी इकाई')}
          <select
            value={unit}
            onChange={(e) => change({ unit: e.target.value })}
          >
            <option value="">{bi('All entities', 'सभी इकाइयाँ')}</option>
            {units.map((u) => (
              <option key={u.id} value={u.id}>
                {u.code}
              </option>
            ))}
          </select>
        </label>
        <label>
          {bi('Period', 'अवधि')}
          <select
            value={preset}
            onChange={(e) => {
              const value = e.target.value;
              change({
                preset: value,
                ...(value === 'custom' ? {} : dates(value)),
              });
            }}
          >
            <option value="month">
              {bi('Month to date', 'इस महीने अब तक')}
            </option>
            <option value="week">{bi('Last 7 days', 'पिछले 7 दिन')}</option>
            <option value="thirty">{bi('Last 30 days', 'पिछले 30 दिन')}</option>
            <option value="last">{bi('Last month', 'पिछला महीना')}</option>
            <option value="year">
              {bi('Financial year to date', 'इस वित्त वर्ष में अब तक')}
            </option>
            <option value="custom">{bi('Custom dates', 'तारीखें चुनें')}</option>
          </select>
        </label>
        <label>
          {bi('From', 'से')}
          <input
            type="date"
            value={from}
            onChange={(e) => change({ preset: 'custom', from: e.target.value })}
          />
        </label>
        <label>
          {bi('To', 'तक')}
          <input
            type="date"
            value={to}
            onChange={(e) => change({ preset: 'custom', to: e.target.value })}
          />
        </label>
        <button
          type="button"
          className="primary"
          onClick={() => void run()}
          disabled={busy}
        >
          {bi('Update', 'अपडेट करें')}
        </button>
      </div>
      {error && (
        <p className="erpWarn" role="alert">
          {error}
        </p>
      )}
      {busy && (
        <p role="status">{bi('Loading figures…', 'आँकड़े लोड हो रहे हैं…')}</p>
      )}
      {!busy && !error && !data && (
        <p role="status">
          {bi(
            'Select Update to apply these filters.',
            'फ़िल्टर लगाने के लिए अपडेट करें।',
          )}
        </p>
      )}
      {data && (
        <Brief
          key={[unit, from, to].join('|')}
          call={call}
          bi={bi}
          scope={{ from, to, ...(unit ? { unit } : {}) }}
        />
      )}
      {data && <Overview d={data} bi={bi} sites={sites} />}
    </section>
  );
}

type BriefView = {
  reader?: string;
  facts: BriefFact[];
  summary: string | null;
  by: string | null;
  problem?: string;
};
// The plain-words summary: facts worked out from the figures, and on request
// a short note an AI model writes from those facts alone.
function Brief({
  call,
  bi,
  scope,
}: {
  call: (body: Record<string, unknown>) => Promise<unknown>;
  bi: Bi;
  scope: { from: string; to: string; unit?: string };
}) {
  const [v, show] = useState<BriefView | null>(null);
  const [question, ask] = useState(''),
    [answer, setAnswer] = useState<BriefFact[]>([]);
  const [busy, wait] = useState(false);
  const [msg, say] = useState('');
  const hindi = bi('en', 'hi') === 'hi';
  useEffect(() => {
    let live = true;
    void call({ action: 'dashboardBrief', ...scope })
      .then((r) => {
        if (live) show(r as BriefView);
      })
      .catch(() => {
        /* the figures below still show */
      });
    return () => {
      live = false;
    };
    // The parent remounts this for a new period.
  }, []);
  const problems: Record<string, string> = {
    AI_BUSY: bi(
      'Another question is running for this shop. Try again shortly.',
      'दुकान के लिए एक और सवाल चल रहा है। थोड़ी देर में प्रयास करें।',
    ),
    AI_OFF: bi(
      'AI is switched off for this shop, so here are the plain facts.',
      'इस दुकान के लिए AI बंद है, इसलिए यहाँ सीधे तथ्य हैं।',
    ),
    AI_UNAVAILABLE: bi(
      "AI isn't available right now, so here are the plain facts.",
      'AI अभी उपलब्ध नहीं है, इसलिए यहाँ सीधे तथ्य हैं।',
    ),
    AI_OFF_FACTS: bi(
      "The AI note used figures that aren't in your data, so it isn't shown. The facts below are correct.",
      'AI के नोट में ऐसे आँकड़े थे जो आपके डेटा में नहीं हैं, इसलिए वह नहीं दिखाया गया। नीचे के तथ्य सही हैं।',
    ),
    AI_DAILY_LIMIT: bi(
      "Today's AI summaries are used up. The facts below are up to date.",
      'आज के AI सारांश पूरे हो गए। नीचे के तथ्य ताज़ा हैं।',
    ),
    NOTHING_TO_SUMMARISE: bi(
      'Nothing happened in this period to summarise.',
      'इस अवधि में सारांश के लिए कुछ नहीं हुआ।',
    ),
  };
  if (!v) return null;
  const reader = readerName(v.reader);
  const tone = {
    good: bi('Good', 'अच्छा'),
    watch: bi('Needs a look', 'ध्यान दें'),
    info: bi('Note', 'जानकारी'),
  };
  return (
    <section
      className="tdPanel tdBrief"
      aria-label={bi('What changed', 'क्या बदला')}
    >
      <div className="tdBriefHead">
        <h3>{bi('What changed', 'क्या बदला')}</h3>
        <button
          type="button"
          disabled={busy || !v.facts.length}
          onClick={async () => {
            wait(true);
            say('');
            try {
              const r = (await call({
                action: 'dashboardBrief',
                ...scope,
                ai: true,
                language: hindi ? 'hi' : 'en',
              })) as BriefView;
              show(r);
              if (r.problem)
                say(problems[r.problem] ?? problems.AI_UNAVAILABLE ?? '');
            } catch {
              say(problems.AI_UNAVAILABLE ?? '');
            } finally {
              wait(false);
            }
          }}
        >
          {busy
            ? bi('Writing…', 'लिखा जा रहा है…')
            : bi('Write a summary with AI', 'AI से सारांश लिखें')}
        </button>
      </div>
      <form
        className="tradeHelp"
        onSubmit={async (e) => {
          e.preventDefault();
          if (busy || !question.trim()) return;
          wait(true);
          say('');
          setAnswer([]);
          try {
            const result = (await call({
              action: 'dashboardBrief',
              ...scope,
              ai: true,
              language: hindi ? 'hi' : 'en',
              question: question.trim(),
            })) as { answer?: BriefFact[]; problem?: string };
            if (result.answer?.length) setAnswer(result.answer);
            else
              say(
                result.problem === 'PRIVATE_QUESTION'
                  ? bi('Remove contact details.', 'संपर्क विवरण हटाएँ।')
                  : result.problem === 'NO_ANSWER'
                    ? bi(
                        'No matching fact for this period.',
                        'इस अवधि में संबंधित तथ्य नहीं मिला।',
                      )
                    : (problems[result.problem ?? ''] ??
                      problems.AI_UNAVAILABLE ??
                      ''),
              );
          } catch {
            say(problems.AI_UNAVAILABLE ?? '');
          } finally {
            wait(false);
          }
        }}
      >
        <label>
          {bi('Ask about this period', 'इस अवधि के बारे में पूछें')}
          <input
            value={question}
            onChange={(e) => {
              ask(e.target.value);
              setAnswer([]);
              say('');
            }}
            disabled={busy}
            minLength={2}
            maxLength={180}
            placeholder={bi('How much do customers owe?', 'कितना बकाया है?')}
          />
        </label>
        <button disabled={busy || question.trim().length < 2} type="submit">
          {bi('Ask ' + reader, reader + ' से पूछें')}
        </button>
        <small>
          {bi(
            reader +
              ' receives your question and topic names. Summaries send report totals and store codes. Leave out personal details.',
            reader +
              ' को सवाल और विषय के नाम जाते हैं। सारांश के लिए रिपोर्ट के कुल आँकड़े और स्टोर कोड जाते हैं। निजी जानकारी न लिखें।',
          )}
        </small>
        <div aria-live="polite">
          {answer.map((f) => (
            <p key={f.key}>
              <strong>{hindi ? f.hi : f.en}</strong>
            </p>
          ))}
        </div>
      </form>
      {v.summary && (
        <>
          <p className="tdBriefNote">{v.summary}</p>
          <small>
            {bi(
              'Written by AI from the points below. Check a figure before you act on it.',
              'नीचे के बिंदुओं से AI ने लिखा। किसी आँकड़े पर काम करने से पहले जाँच लें।',
            )}
          </small>
        </>
      )}
      {msg && <p role="status">{msg}</p>}
      <ul aria-label={bi('Facts from your figures', 'आपके आँकड़ों से तथ्य')}>
        {v.facts
          .filter((f) => !answer.some((a) => a.key === f.key))
          .map((f) => (
            <li key={f.key} className={'tdFact tdFact-' + f.tone}>
              <span className="tdFactTone">{tone[f.tone]}</span>{' '}
              {hindi ? f.hi : f.en}
            </li>
          ))}
      </ul>
    </section>
  );
}

type Panel = { d: Dashboard; bi: Bi };
function Trend({ d, bi }: Panel) {
  const rows = d.trend;
  const [index, inspect] = useState(rows.length - 1);
  const active = rows[index];
  if (!active) return null;
  const values = rows.flatMap((r) => [r.sales, r.margin]);
  const low = Math.min(0, ...values);
  const high = Math.max(0, ...values) || 1;
  const x = (i: number) =>
    rows.length === 1 ? 300 : (i * 600) / (rows.length - 1);
  const y = (amount: number) =>
    174 - (amount * 168) / (high - low) + (low * 168) / (high - low);
  const path = (key: 'sales' | 'margin') =>
    rows.map((row, i) => `${x(i)},${y(row[key])}`).join(' ');
  const sales = bi('Sales', 'बिक्री'),
    margin = bi('Gross margin', 'सकल मार्जिन');
  const dateLabel = (date: string) =>
    new Date(date).toLocaleDateString(bi('en-IN', 'hi-IN'), {
      timeZone: 'UTC',
      day: 'numeric',
      month: 'short',
    });
  const short = (p: number) =>
    new Intl.NumberFormat('en-IN', {
      notation: 'compact',
      maximumFractionDigits: 1,
    }).format(p / 100);
  const label = bi('Daily trend', 'दैनिक रुझान');
  return (
    <article className="tdPanel tdTrend">
      <div className="tdHeading">
        <h3>{label}</h3>
        <span>{dateLabel(active.date)}</span>
      </div>
      <div className="tdLegend">
        <span>
          {sales} <b>{money(active.sales)}</b>
        </span>
        <span>
          {margin} <b>{money(active.margin)}</b>
        </span>
      </div>
      <div className="tdGraph">
        <div className="tdTicks" aria-hidden="true">
          {[high, (high + low) / 2, low].map((n) => (
            <span key={n}>{short(n)}</span>
          ))}
        </div>
        <div className="tdPlot">
          <svg
            viewBox="0 0 600 180"
            preserveAspectRatio="none"
            aria-hidden="true"
          >
            <defs>
              <linearGradient id="tdFill" x1="0" y1="0" x2="0" y2="1">
                <stop stopColor="currentColor" stopOpacity=".17" />
                <stop offset="1" stopColor="currentColor" stopOpacity=".01" />
              </linearGradient>
            </defs>
            {[6, 48, 90, 132, 174].map((n) => (
              <line
                key={n}
                x1="0"
                y1={n}
                x2="600"
                y2={n}
                stroke="var(--line)"
                strokeDasharray="4 4"
              />
            ))}
            <line x1="0" y1={y(0)} x2="600" y2={y(0)} stroke="var(--muted)" />
            <polygon
              points={`${x(0)},${y(0)} ${path('sales')} ${x(rows.length - 1)},${y(0)}`}
              fill="url(#tdFill)"
            />
            {(['sales', 'margin'] as const).map((key) => (
              <polyline
                key={key}
                points={path(key)}
                fill="none"
                stroke={key === 'sales' ? 'currentColor' : 'var(--amber)'}
                strokeWidth="2.7"
                vectorEffect="non-scaling-stroke"
                strokeLinejoin="round"
                strokeDasharray={key === 'sales' ? undefined : '7 4'}
              />
            ))}
            <line
              x1={x(index)}
              y1="0"
              x2={x(index)}
              y2="180"
              stroke="var(--muted)"
              strokeDasharray="2 4"
            />
          </svg>
          {(['sales', 'margin'] as const).map((key) => (
            <i
              key={key}
              style={{
                left: x(index) / 6 + '%',
                top: y(active[key]) / 1.8 + '%',
                background: key === 'sales' ? 'var(--gem)' : 'var(--amber)',
              }}
            />
          ))}
          <input
            type="range"
            min="0"
            max={rows.length - 1}
            value={index}
            aria-label={bi('Inspect day', 'दिन देखें')}
            aria-valuetext={`${active.date}, ${sales} ${money(active.sales)}, ${margin} ${money(active.margin)}`}
            onPointerMove={(e) => {
              if (e.pointerType === 'mouse') {
                const rect = e.currentTarget.getBoundingClientRect();
                inspect(
                  Math.max(
                    0,
                    Math.min(
                      rows.length - 1,
                      Math.round(
                        ((e.clientX - rect.left) / rect.width) *
                          (rows.length - 1),
                      ),
                    ),
                  ),
                );
              }
            }}
            onChange={(e) => inspect(Number(e.target.value))}
          />
        </div>
      </div>
      <div className="tdAxis">
        {[...new Set([d.period.from, d.period.to])].map((v) => (
          <span key={v}>{dateLabel(v)}</span>
        ))}
      </div>
      <details>
        <summary>{bi('Daily figures', 'दिनवार आँकड़े')}</summary>
        <Table
          label={label}
          empty=""
          head={[bi('Date', 'तारीख'), sales, bi('Cost', 'लागत'), margin, '%']}
          rows={rows.map((r) => [
            r.date,
            money(r.sales),
            money(r.cost),
            money(r.margin),
            rate(r.rateBp),
          ])}
        />
      </details>
    </article>
  );
}

function Overview({ d, bi, sites }: Panel & { sites: Place[] }) {
  const [sort, choose] = useState<'sales' | 'margin' | 'slow'>('sales');
  const p = d.period,
    c = d.capital;
  const change = (n: number, format = money) => (
    <span className={n < 0 ? 'tdDown' : 'tdUp'}>
      {n > 0 ? '+' : ''}
      {format(n)}
    </span>
  );
  const sale = bi('Net sales', 'शुद्ध बिक्री'),
    margin = bi('Gross margin', 'सकल मार्जिन'),
    stock = bi('Stock at cost', 'लागत पर स्टॉक'),
    capital = bi('Trade working capital', 'व्यापार की कार्यशील पूँजी');
  const slow = bi('Over 90 days', '90 दिन से अधिक');
  const rows = [...d.locations].sort(
    (a, b) => b[sort] - a[sort] || a.code.localeCompare(b.code),
  );
  const names = new Map(sites.map((s) => [s.code, s.name]));
  const maxBand = Math.max(1, ...d.inventory.bands.map(Math.abs));
  const missing = bi('Unavailable', 'उपलब्ध नहीं');
  const age = bi('Inventory ageing', 'स्टॉक की उम्र');
  const locations = bi('Location performance', 'स्थानवार प्रदर्शन');
  return (
    <>
      {!d.hasActivity && (
        <p role="status">
          {bi('No activity for this selection.', 'इस चयन में कोई गतिविधि नहीं है।')}
        </p>
      )}
      <div className="tdNote">
        {bi('Sales compared with', 'बिक्री की तुलना')} {p.previousFrom} –{' '}
        {p.previousTo} <span>·</span> {bi('Balances on', 'शेष दिनांक')} {p.to}
      </div>
      <div className="tdCards">
        <div>
          <span>
            {sale} · {bi('ex GST', 'GST रहित')}
          </span>
          <strong>{money(d.current.sales)}</strong>
          <div>
            {change(d.change.sales)} {bi('vs prior', 'पिछली अवधि से')}
          </div>
        </div>
        <div>
          <span>{margin}</span>
          <strong>{money(d.current.margin)}</strong>
          <div>
            {rate(d.current.rateBp)}{' '}
            {d.change.rateBp !== null &&
              change(
                d.change.rateBp,
                (n) => decimal(n) + bi(' pp', ' प्रतिशत अंक'),
              )}
          </div>
        </div>
        <div>
          <span>{stock}</span>
          <strong>{money(d.inventory.total)}</strong>
          <div>
            {money(d.inventory.slow)} · {slow}
          </div>
        </div>
        <div>
          <span>{capital}</span>
          <strong>{c ? money(c.net) : '—'}</strong>
          <div>
            {c ? bi('From posted accounts', 'दर्ज खातों के अनुसार') : missing}
          </div>
        </div>
      </div>
      {d.deficits && (
        <p className="erpWarn">
          {bi(
            'Negative-stock sales occurred in these periods. Line costs exclude subsequent settlements.',
            'इन अवधियों में ऋणात्मक स्टॉक पर बिक्री हुई। बाद का लागत समायोजन शामिल नहीं है।',
          )}
        </p>
      )}
      {d.negative && (
        <p className="erpWarn">
          {bi(
            'Some stock layers are negative. Check posting dates.',
            'कुछ स्टॉक परतें ऋणात्मक हैं। प्रविष्टि की तारीखें जाँचें।',
          )}
        </p>
      )}
      <div className="tdPair">
        <Trend d={d} bi={bi} />
        <article className="tdPanel">
          <div className="tdHeading">
            <h3>{age}</h3>
            <span>{bi('Days', 'दिन')}</span>
          </div>
          <dl className="tdAges">
            {d.inventory.bands.map((v, i) => (
              <div key={i}>
                <dt>{bands[i]}</dt>
                <dd>
                  <span className="tdTrack" aria-hidden="true">
                    <i style={{ width: (100 * Math.abs(v)) / maxBand + '%' }} />
                  </span>
                  <b>{money(v)}</b>
                </dd>
              </div>
            ))}
          </dl>
          <div className="tdTotal">
            <span>{slow}</span>
            <b>{money(d.inventory.slow)}</b>
          </div>
        </article>
      </div>
      <div className="tdPair">
        <article className="tdPanel tdLocations">
          <div className="tdHeading">
            <h3>{locations}</h3>
          </div>
          <div
            className="tdSort"
            role="group"
            aria-label={bi('Rank by', 'क्रम चुनें')}
          >
            {(
              [
                ['sales', sale],
                ['margin', margin],
                ['slow', slow],
              ] as const
            ).map(([key, name]) => (
              <button
                type="button"
                key={key}
                onClick={() => choose(key)}
                aria-pressed={sort === key}
              >
                {name}
              </button>
            ))}
          </div>
          <Table
            label={locations}
            empty={bi('No locations with activity.', 'कोई सक्रिय स्थान नहीं।')}
            head={[bi('Location', 'स्थान'), sale, margin, stock, slow]}
            rows={rows.map((r) => [
              <span key={r.code}>
                {r.code || bi('Unassigned', 'बिना स्थान')}
                <small>{names.get(r.code)}</small>
              </span>,
              ...(
                [
                  [sale, r.sales],
                  [margin, r.margin],
                  [stock, r.stock],
                  [slow, r.slow],
                ] as const
              ).map(([text, value]) => (
                <span key={text}>
                  <span aria-hidden="true" className="tdField">
                    {text}
                  </span>
                  {money(value)}
                  {text === margin && <small>{rate(r.rateBp)}</small>}
                </span>
              )),
            ])}
          />
        </article>
        <article className="tdPanel">
          <h3>{capital}</h3>
          {c ? (
            <>
              <dl className="tdCapital">
                {capitalLines(d, bi).map(([name, amount]) => (
                  <div key={name}>
                    <dt>{name}</dt>
                    <dd>{money(amount)}</dd>
                  </div>
                ))}
              </dl>
              <div className="tdTotal">
                <span>{bi('Net', 'शुद्ध')}</span>
                <b>{money(c.net)}</b>
              </div>
              {c.gap !== 0 && (
                <p className="erpWarn">
                  {bi('Stock less ledger', 'स्टॉक और खाते का अंतर')} {money(c.gap)}
                </p>
              )}
            </>
          ) : (
            <p>
              {d.pending
                ? bi(
                    'Finance postings are pending.',
                    'खातों में प्रविष्टियाँ बाकी हैं।',
                  )
                : bi(
                    'Set up finance to see trade balances.',
                    'व्यापार शेष देखने के लिए फ़ाइनेंस सेट करें।',
                  )}
            </p>
          )}
        </article>
      </div>
      <details className="tdPanel">
        <summary>
          {bi(
            'Compare periods and check definitions',
            'अवधियों की तुलना और गणना का आधार',
          )}
        </summary>
        <Table
          label={bi('Period comparison', 'अवधियों की तुलना')}
          head={[
            bi('Period', 'अवधि'),
            sale,
            bi('Line cost', 'लागत'),
            margin,
            '%',
          ]}
          empty=""
          rows={[d.current, d.previous].map((r, i) => [
            i ? p.previousFrom + ' – ' + p.previousTo : p.from + ' – ' + p.to,
            money(r.sales),
            money(r.cost),
            money(r.margin),
            rate(r.rateBp),
          ])}
        />
        <p>
          {bi(
            'Goods sales exclude GST, services and unmanaged franchise reports. Returns reduce sales. Margin equals sales less line cost. The rate is shown only for positive net sales. Changes in rates are in percentage points (pp).',
            'बिक्री में GST, सेवाएँ और अलग फ़्रैंचाइज़ी रिपोर्ट शामिल नहीं हैं। वापसी घटती है। मार्जिन बिक्री में से लागत घटाकर मिलता है। दर केवल धनात्मक बिक्री पर दिखती है। दर में बदलाव प्रतिशत अंक में है।',
          )}
        </p>
        <p>
          {bi(
            'Stock is valued from dated movements and aged from receipt. Trade working capital uses the six accounts shown and excludes cash, taxes, financing and custom accounts.',
            'स्टॉक का मूल्य तारीखवार गतिविधि से और उम्र प्राप्ति से निकाली जाती है। कार्यशील पूँजी में दिखाए गए छह खाते हैं। नकद, कर, वित्तपोषण और कस्टम खाते शामिल नहीं हैं।',
          )}
        </p>
      </details>
    </>
  );
}
