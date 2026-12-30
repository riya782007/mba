'use client';

import { useEffect, useState } from 'react';

import { csv, Table } from './erp-gst';

// Salespeople on the shop floor: the owner keeps the list, the counter puts a
// salesperson on each bill line, and the report shows what each one sold, for
// incentives and for knowing who sells what.

type Bi = (en: string, hi: string) => string;
type Call = (body: Record<string, unknown>) => Promise<unknown>;
type Site = { id: string; code: string; name?: string; kind?: string };
export type Salesperson = {
  id: string;
  code: string;
  name: string;
  active: boolean;
};
type Row = {
  id: string | null;
  code: string | null;
  name: string | null;
  bills: number;
  pieces: number;
  returned: number;
  taxable: number;
  net: number;
};

const SELLS = new Set(['store_coco', 'store_fofo', 'shop_in_shop']);
const errorCode = (e: unknown) =>
  e && typeof e === 'object' && 'code' in e ? String(e.code) : '';
const rupees = (p: number) =>
  '₹' + (p / 100).toLocaleString('en-IN', { minimumFractionDigits: 2 });
const pcs = (milli: number) => (milli / 1000).toLocaleString('en-IN');
const today = () =>
  new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Kolkata' });
const monthStart = () => today().slice(0, 8) + '01';

export function SalespeopleCard({ bi, call }: { bi: Bi; call: Call }) {
  const [list, setList] = useState<Salesperson[]>([]),
    [code, setCode] = useState(''),
    [name, setName] = useState(''),
    [msg, say] = useState(''),
    [busy, wait] = useState(false);
  const PROBLEM: Record<string, string> = {
    DUPLICATE: bi('This code is already used.', 'यह कोड पहले से है।'),
    SALESPERSON_CODE_FIXED: bi(
      'A code cannot change once bills use it.',
      'कोड बाद में नहीं बदलता।',
    ),
    FORBIDDEN: bi(
      'Only the owner or an admin can do this.',
      'यह केवल मालिक या एडमिन कर सकते हैं।',
    ),
  };
  const load = async () =>
    setList(
      (
        (await call({ action: 'salespeople', all: true })) as {
          salespeople: Salesperson[];
        }
      ).salespeople,
    );
  useEffect(() => {
    load().catch(() => say(bi('Could not load salespeople', 'सेल्सपर्सन नहीं खुले')));
  }, []);
  const act = async (f: () => Promise<void>, fallback: string) => {
    wait(true);
    say('');
    try {
      await f();
      await load();
    } catch (e) {
      say(PROBLEM[errorCode(e)] ?? fallback);
    } finally {
      wait(false);
    }
  };
  const add = () =>
    act(
      async () => {
        await call({ action: 'salesperson', code, name: name.trim() });
        setCode('');
        setName('');
        say(bi('Salesperson added', 'सेल्सपर्सन जोड़ा'));
      },
      bi('Could not add the salesperson', 'सेल्सपर्सन नहीं जुड़ा'),
    );
  const toggle = (s: Salesperson) =>
    act(
      async () => {
        await call({
          action: 'salesperson',
          id: s.id,
          code: s.code,
          name: s.name,
          active: !s.active,
        });
      },
      bi('Could not save the change', 'बदलाव सेव नहीं हुआ'),
    );
  return (
    <section className="nejCard">
      <h3>{bi('Salespeople', 'सेल्सपर्सन')}</h3>
      <p>
        {bi(
          'The counter picks a salesperson for each bill, and the Reports tab shows what each one sold.',
          'काउंटर हर बिल पर सेल्सपर्सन चुनता है, और रिपोर्ट टैब में हर एक की बिक्री दिखती है।',
        )}
      </p>
      <Table
        label={bi('Salespeople', 'सेल्सपर्सन')}
        head={[bi('Code', 'कोड'), bi('Name', 'नाम'), bi('Status', 'स्थिति'), '']}
        rows={list.map((s) => [
          <b key="c">{s.code}</b>,
          s.name,
          s.active ? bi('Active', 'सक्रिय') : bi('Left', 'छोड़ दिया'),
          <button
            key="t"
            type="button"
            disabled={busy}
            aria-label={
              s.active
                ? bi(`Mark ${s.code} as left`, `${s.code} को हटाएँ`)
                : bi(`Bring back ${s.code}`, `${s.code} को वापस लाएँ`)
            }
            onClick={() => toggle(s)}
          >
            {s.active
              ? bi('Mark as left', 'हटाएँ')
              : bi('Bring back', 'वापस लाएँ')}
          </button>,
        ])}
        empty={bi('No salespeople yet.', 'अभी कोई सेल्सपर्सन नहीं।')}
      />
      <div className="erpRow">
        <label>
          {bi('Code', 'कोड')}
          <input
            value={code}
            maxLength={12}
            onChange={(e) =>
              setCode(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''))
            }
          />
        </label>
        <label>
          {bi('Name', 'नाम')}
          <input
            value={name}
            maxLength={80}
            onChange={(e) => setName(e.target.value)}
          />
        </label>
        <button
          type="button"
          disabled={busy || !code || name.trim().length < 2}
          onClick={add}
        >
          {bi('Add salesperson', 'सेल्सपर्सन जोड़ें')}
        </button>
      </div>
      {msg && <p role="status">{msg}</p>}
    </section>
  );
}

export function SalespersonSalesCard({
  bi,
  sites,
  call,
}: {
  bi: Bi;
  sites: Site[];
  call: Call;
}) {
  const stores = sites.filter((s) => s.kind && SELLS.has(s.kind));
  const [from, setFrom] = useState(monthStart),
    [to, setTo] = useState(today),
    [site, setSite] = useState(''),
    [rows, setRows] = useState<Row[]>(),
    [msg, say] = useState(''),
    [busy, wait] = useState(false);
  const [person, select] = useState('');
  const selected = rows?.filter((r) => !person || (r.id ?? 'none') === person);
  const who = (r: Row) =>
    r.code ? `${r.code} · ${r.name}` : bi('No salesperson', 'बिना सेल्सपर्सन');
  const run = async () => {
    wait(true);
    say('');
    select('');
    try {
      setRows(
        (
          (await call({
            action: 'salespersonSales',
            from,
            to,
            ...(site ? { site } : {}),
          })) as { rows: Row[] }
        ).rows,
      );
    } catch (e) {
      setRows(undefined);
      say(
        errorCode(e) === 'DATE_RANGE'
          ? bi(
              'The end date is before the start date.',
              'आखिरी तारीख शुरू से पहले है।',
            )
          : bi('Could not load the report', 'रिपोर्ट नहीं खुली'),
      );
    } finally {
      wait(false);
    }
  };
  const head = [
    bi('Salesperson', 'सेल्सपर्सन'),
    bi('Bills', 'बिल'),
    bi('Pieces sold', 'बिके पीस'),
    bi('Returned', 'वापस'),
    bi('Sales before tax', 'टैक्स से पहले बिक्री'),
  ];
  const download = () => {
    if (!selected) return;
    csv(
      `salesperson-sales-${from}-to-${to}.csv`,
      head,
      selected.map((r) => [
        who(r),
        r.bills,
        r.pieces / 1000,
        r.returned / 1000,
        (r.taxable / 100).toFixed(2),
      ]),
    );
  };
  return (
    <section className="nejCard">
      <h3>{bi('Sales by salesperson', 'सेल्सपर्सन के अनुसार बिक्री')}</h3>
      <div className="erpRow">
        <label>
          {bi('Start date', 'शुरू की तारीख')}
          <input
            type="date"
            value={from}
            disabled={busy}
            onChange={(e) => {
              setRows(undefined);
              setFrom(e.target.value);
            }}
          />
        </label>
        <label>
          {bi('End date', 'आखिरी तारीख')}
          <input
            type="date"
            value={to}
            disabled={busy}
            onChange={(e) => {
              setRows(undefined);
              setTo(e.target.value);
            }}
          />
        </label>
        {stores.length > 1 && (
          <label>
            {bi('Store', 'स्टोर')}
            <select
              value={site}
              disabled={busy}
              onChange={(e) => {
                setRows(undefined);
                setSite(e.target.value);
              }}
            >
              <option value="">{bi('All stores', 'सभी स्टोर')}</option>
              {stores.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.code} {s.name ?? ''}
                </option>
              ))}
            </select>
          </label>
        )}
        <button type="button" disabled={busy} onClick={run}>
          {bi('Show sales', 'बिक्री दिखाएँ')}
        </button>
        {rows && rows.length > 0 && (
          <button type="button" onClick={download}>
            {bi('Download CSV', 'CSV डाउनलोड')}
          </button>
        )}
      </div>
      {rows && selected && (
        <div className="erpFilters">
          <label>
            {bi('Salesperson', 'सेल्सपर्सन')}
            <select value={person} onChange={(e) => select(e.target.value)}>
              <option value="">{bi('All staff', 'सभी कर्मचारी')}</option>
              {rows.map((r) => (
                <option key={r.id ?? 'none'} value={r.id ?? 'none'}>
                  {who(r)}
                </option>
              ))}
            </select>
          </label>
          <strong>
            {bi('Net units', 'शुद्ध मात्रा')}{' '}
            {pcs(selected.reduce((sum, r) => sum + r.pieces - r.returned, 0))} ·{' '}
            {bi('Before GST', 'GST से पहले')}{' '}
            {rupees(selected.reduce((sum, r) => sum + r.taxable, 0))}
          </strong>
        </div>
      )}
      {rows && (
        <Table
          label={bi('Sales by salesperson', 'सेल्सपर्सन के अनुसार बिक्री')}
          head={head}
          rows={(selected ?? []).map((r) => [
            who(r),
            r.bills,
            pcs(r.pieces),
            pcs(r.returned),
            rupees(r.taxable),
          ])}
          empty={bi('No bills in these dates.', 'इन तारीखों में कोई बिल नहीं।')}
        />
      )}
      {msg && <p role="status">{msg}</p>}
    </section>
  );
}
