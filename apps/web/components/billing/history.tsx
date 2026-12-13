import { type BillingView, type DocumentRow } from '@mba/billing';
import { useTranslations } from 'next-intl';
import { useState } from 'react';

import {
  Amount,
  Customer,
  decimal,
  details,
  label,
  methodOptions,
  PayQR,
  ref,
  type Run,
  rupees,
} from './common';
import { Paper } from './paper';

const day = (date: string) =>
  new Date(date).toLocaleDateString('sv-SE', { timeZone: 'Asia/Kolkata' });
type Page = { v: BillingView; show: (id: string) => void };
function download(rows: string[][]) {
  const csv = rows
    .map((row) =>
      row
        .map(
          (s) =>
            '"' +
            (/^[=+@-]/.test(s) ? "'" : '') +
            s.replaceAll('"', '""') +
            '"',
        )
        .join(','),
    )
    .join('\r\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob(['\uFEFF', csv], { type: 'text/csv' }));
  a.download = 'sales.csv';
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
export function History({
  v,
  orders,
  show,
  refresh,
}: Page & {
  orders: boolean;
  refresh: (q?: string, before?: string) => Promise<BillingView>;
}) {
  const t = useTranslations('pos'),
    [q, query] = useState(''),
    [kind, filter] = useState(''),
    [from, since] = useState(''),
    [to, until] = useState(''),
    [failed, error] = useState(false);
  const docs = v.documents.filter(
    (d) =>
      (orders ? d.kind === 'order' : !kind || d.kind === kind) &&
      day(d.date) >= from &&
      (!to || day(d.date) <= to),
  );
  const fields = [
    'date',
    'type',
    'customer',
    'staff',
    'status',
    'total',
    'due',
  ];
  const row = (d: DocumentRow) => [
    day(d.date),
    d.number + ' · ' + t(d.kind),
    label(d) ?? t('walk'),
    d.snapshot.salesperson,
    t(d.state),
    decimal(d.total),
    decimal(d.due),
  ];
  const load = (before?: string) => {
    error(false);
    void refresh(q, before).catch(() => error(true));
  };
  return (
    <article className="box">
      <div className="bar">
        <h1>{t(orders ? 'orders' : 'history')}</h1>
        {v.actions.includes('export') && (
          <button
            onClick={() =>
              download([fields.map((k) => t(k)), ...docs.map(row)])
            }
          >
            {t('download')}
          </button>
        )}
      </div>
      <form
        className="fields"
        onSubmit={(e) => {
          e.preventDefault();
          load();
        }}
      >
        <label>
          {t('filter')}
          <input value={q} onChange={(e) => query(e.target.value)} />
        </label>
        {!orders && (
          <label>
            {t('type')}
            <select value={kind} onChange={(e) => filter(e.target.value)}>
              <option value="">{t('all')}</option>
              {['cash', 'gst', 'estimate', 'return', 'openReturn', 'order'].map(
                (k) => (
                  <option key={k} value={k}>
                    {t(k)}
                  </option>
                ),
              )}
            </select>
          </label>
        )}
        <label>
          {t('startDate')}
          <input type="date" onChange={(e) => since(e.target.value)} />
        </label>
        <label>
          {t('endDate')}
          <input type="date" onChange={(e) => until(e.target.value)} />
        </label>
        <button>{t('find')}</button>
      </form>
      {failed && <p role="alert">{t('unsure')}</p>}
      {!docs.length && <p className="empty">{t('noDocs')}</p>}
      {docs.map((d) => (
        <button className="record" key={d.id} onClick={() => show(d.id)}>
          <span>
            <b>{d.number}</b>
            <small>
              {day(d.date)} · {t(d.kind)}
            </small>
          </span>
          <span>
            {label(d) ?? t('walk')}
            <small>{d.snapshot.salesperson}</small>
          </span>
          <span>
            {t(d.state)}{' '}
            {d.dispatch && t(d.dispatch.delivered ? 'delivered' : 'dispatch')}
          </span>
          <strong>
            {rupees(d.total)}
            <small>
              {t('due')} {rupees(d.due)}
            </small>
          </strong>
        </button>
      ))}
      {v.documents.length === 100 && (
        <button onClick={() => load(v.documents.at(-1)?.id)}>
          {t('older')}
        </button>
      )}
    </article>
  );
}
type ReceiptProps = Page & {
  d: DocumentRow;
  run: Run;
  back: () => void;
  start: (
    d: DocumentRow,
    action: 'convert' | 'edit' | 'replace',
    target: 'cash' | 'gst' | 'estimate' | 'order',
  ) => void;
};
export function Receipt({ v, d, run, start, show, back }: ReceiptProps) {
  const t = useTranslations('pos'),
    [panel, toggle] = useState(''),
    [size, paper] = useState('A4'),
    [packing, pack] = useState(false),
    [duplicate, reprint] = useState(
      () => !!localStorage.getItem('printed:' + d.id),
    );
  const can = (k: string) => v.active && v.actions.includes(k);
  const sale = d.state === 'final' && (d.kind === 'cash' || d.kind === 'gst'),
    estimate = d.kind === 'estimate',
    held = ['held', 'backorder'].includes(d.state);
  const act = (action: string, data: Record<string, unknown> = {}) =>
    void run({ action, ...ref(d), ...data }, show);
  const btn = (k: string, fn: () => void) => (
    <button onClick={fn}>{t(k)}</button>
  );
  const index = v.documents.findIndex((a) => a.id === d.id),
    prev = v.documents[index + 1],
    next = v.documents[index - 1];
  const [line, pick] = useState(0),
    [value, amount] = useState(0),
    [account, choose] = useState('');
  const due = d.total + Math.min(0, d.due);
  const print = () => {
    window.print();
    if (!packing) {
      localStorage.setItem('printed:' + d.id, '1');
      reprint(true);
    }
  };
  return (
    <div className="work">
      <article>
        <div className="bar noPrint">
          {btn('back', back)}
          {prev && btn('previous', () => show(prev.id))}
          {next && btn('next', () => show(next.id))}
        </div>
        <Paper {...{ d, v, duplicate, packing, size }} />
      </article>
      <aside className="box">
        <h2>
          {t(d.state)} · {d.number}
        </h2>
        {d.source &&
          v.documents.some((x) => x.id === d.source) &&
          btn('source', () => show(d.source ?? d.id))}
        {v.documents
          .filter((a) => a.source === d.id)
          .map((a) => (
            <button key={a.id} onClick={() => show(a.id)}>
              {a.number}
            </button>
          ))}
        <div className="fields">
          <label>
            {t('size')}
            <select value={size} onChange={(e) => paper(e.target.value)}>
              {['A4', 'A5', '80mm', '58mm'].map((s) => (
                <option key={s}>{s}</option>
              ))}
            </select>
          </label>
          <button
            className="primary"
            onClick={print}
            onFocus={() => reprint(!!localStorage.getItem('printed:' + d.id))}
          >
            {t('print')}
          </button>
        </div>
        {!estimate && (
          <label>
            <input
              type="checkbox"
              checked={packing}
              onChange={(e) => pack(e.target.checked)}
            />
            {t('pack')}
          </label>
        )}
        {estimate && (
          <>
            {can('estimate') &&
              ['draft', 'held'].includes(d.state) &&
              btn('editEstimate', () => start(d, 'edit', 'estimate'))}
            {can('hold') &&
              d.state === 'draft' &&
              btn('hold', () => act('hold'))}
            {can('hold') &&
              ['held', 'denied'].includes(d.state) &&
              btn('resume', () => act('resume'))}
            {can('hold') &&
              ['draft', 'held'].includes(d.state) &&
              btn('deny', () => act('deny'))}
            {can('convert') && ['draft', 'held'].includes(d.state) && (
              <>
                {btn('convert', () => start(d, 'convert', 'cash'))}
                {can('hold') &&
                  btn('convertOrder', () => start(d, 'convert', 'order'))}
              </>
            )}
          </>
        )}
        {d.kind === 'order' && held && (
          <>
            {can('hold') && btn('edit', () => start(d, 'edit', 'order'))}
            {can('confirm') && (
              <>
                <p>
                  {t('due')} {rupees(due)}
                </p>
                {can('receive') && due > 0 && (
                  <label>
                    {t('method')}
                    <select
                      value={account}
                      onChange={(e) => choose(e.target.value)}
                    >
                      <option value="">{t('credit')}</option>
                      {methodOptions(v)}
                    </select>
                  </label>
                )}
                {(['cash', 'gst'] as const).map((kind) => (
                  <button
                    key={kind}
                    onClick={() =>
                      act('confirm', {
                        kind,
                        payments: account
                          ? [{ method: account, amount: due }]
                          : [],
                      })
                    }
                  >
                    {t(kind === 'gst' ? 'confirmGst' : 'confirmCash')}
                  </button>
                ))}
              </>
            )}
          </>
        )}
        {sale &&
          can('convert') &&
          can('void') &&
          !Object.keys(d.returned).length &&
          btn('correct', () =>
            start(d, 'replace', d.kind === 'cash' ? 'cash' : 'gst'),
          )}
        {sale && can('return') && btn('returnItems', () => toggle('return'))}
        {sale &&
          can('writeOff') &&
          d.due > 0 &&
          btn('writeOff', () => toggle('writeOff'))}
        {can('void') &&
          (held || sale || d.state === 'draft') &&
          !d.dispatch?.delivered &&
          btn('void', () => toggle('void'))}
        {sale &&
          can('dispatch') &&
          !d.dispatch?.delivered &&
          (d.dispatch
            ? btn('deliver', () =>
                act('dispatch', { ...d.dispatch, delivered: true }),
              )
            : btn('dispatch', () => toggle('dispatch')))}
        {panel && (
          <form
            className="box"
            key={panel}
            onSubmit={(e) => {
              e.preventDefault();
              const f = details(new FormData(e.currentTarget));
              if (panel === 'void' && !window.confirm(t('voidAsk'))) return;
              act(
                panel,
                panel === 'dispatch'
                  ? { ...f, delivered: false }
                  : panel === 'writeOff'
                    ? { ...f, amount: value }
                    : {
                        ...f,
                        refund: f.refund || undefined,
                        ...(panel === 'return'
                          ? { index: line, pieces: Number(f.pieces) }
                          : {}),
                      },
              );
            }}
          >
            {panel === 'dispatch' ? (
              <>
                {' '}
                {['carrier', 'tracking'].map((k) => (
                  <label key={k}>
                    {t(k)}
                    <input required name={k} />
                  </label>
                ))}
              </>
            ) : (
              <>
                {panel === 'return' && (
                  <>
                    <label>
                      {t('item')}
                      <select
                        value={line}
                        onChange={(e) => pick(Number(e.target.value))}
                      >
                        {d.snapshot.lines.map((l, i) => (
                          <option value={i} key={i}>
                            {l.name} · {l.location} ·{' '}
                            {l.pieces - (d.returned[i] ?? 0)}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label>
                      {t('quantity')}
                      <input
                        name="pieces"
                        required
                        type="number"
                        min={1}
                        max={
                          (d.snapshot.lines[line]?.pieces ?? 0) -
                          (d.returned[line] ?? 0)
                        }
                      />
                    </label>
                  </>
                )}
                <label>
                  {t('reason')}
                  <input required name="reason" />
                </label>
                {panel === 'writeOff' ? (
                  <Amount name={t('amount')} value={value} set={amount} />
                ) : (
                  can('refund') && (
                    <label>
                      {t('refund')}
                      <select name="refund">
                        <option value="">{t('credit')}</option>
                        {methodOptions(v)}
                      </select>
                    </label>
                  )
                )}
              </>
            )}
            <button className="primary">
              {t(panel === 'return' ? 'issue' : panel)}
            </button>
          </form>
        )}
      </aside>
    </div>
  );
}

export function Khata({ v, run }: { v: BillingView; run: Run }) {
  const t = useTranslations('pos'),
    [id, set] = useState(''),
    [value, amount] = useState(0),
    [method, choose] = useState(v.config.methods[0]?.name ?? ''),
    [bill, target] = useState(''),
    [debit, toggle] = useState(false);
  const entries = v.entries.filter((e) => e.customer === id),
    balance = entries.reduce((s, e) => s + e.amount, 0);
  const groups = new Map<string, BillingView['entries'][number]>();
  for (const e of entries) {
    const key = e.kind === 'receipt' ? e.operation + ':' + e.account : e.id;
    const prior = groups.get(key);
    groups.set(
      key,
      prior ? { ...e, bill: null, amount: e.amount + prior.amount } : e,
    );
  }
  return (
    <div className="work">
      <article className="box">
        <h1>{t('ledger')}</h1>
        <Customer
          v={v}
          value={id}
          set={(s) => {
            set(s);
            target('');
            amount(0);
          }}
        />
        <div className="grand">
          <span>{t('balance')}</span>
          <strong>{rupees(balance)}</strong>
        </div>
        {[...groups.values()].reverse().map((e) => (
          <div key={e.id} className="pair">
            <span>
              {t(e.kind)} · {v.documents.find((d) => d.id === e.bill)?.number}
              <small>
                {day(e.date)} · {e.note || e.account}
              </small>
            </span>
            <b>{rupees(e.amount)}</b>
          </div>
        ))}
      </article>
      {id && v.active && v.actions.includes('receive') && (
        <form
          className="box"
          key={id}
          onSubmit={(e) => {
            e.preventDefault();
            const f = details(new FormData(e.currentTarget));
            void run(
              debit
                ? {
                    action: 'debit',
                    customer: id,
                    amount: value,
                    reason: f.reason,
                  }
                : {
                    action: 'receive',
                    customer: id,
                    method,
                    amount: value,
                    bill: bill || undefined,
                    advance: !!f.advance,
                  },
              () => {
                amount(0);
                target('');
                set('');
              },
            );
          }}
        >
          <h2>{t(debit ? 'debit' : 'receive')}</h2>
          {v.actions.includes('credit') && (
            <label>
              <input
                type="checkbox"
                checked={debit}
                onChange={(e) => toggle(e.target.checked)}
              />
              {t('debit')}
            </label>
          )}
          {debit ? (
            <label>
              {t('reason')}
              <input name="reason" required />
            </label>
          ) : (
            <>
              <label>
                {t('settle')}
                <select value={bill} onChange={(e) => target(e.target.value)}>
                  <option value="">FIFO</option>
                  {v.documents
                    .filter(
                      (d) =>
                        d.snapshot.customer === id &&
                        d.due > 0 &&
                        d.state === 'final',
                    )
                    .map((d) => (
                      <option value={d.id} key={d.id}>
                        {d.number} · {rupees(d.due)}
                      </option>
                    ))}
                </select>
              </label>
              <label>
                {t('method')}
                <select value={method} onChange={(e) => choose(e.target.value)}>
                  {methodOptions(v)}
                </select>
              </label>
              <label>
                <input name="advance" type="checkbox" />
                {t('advance')}
              </label>
            </>
          )}
          <Amount name={t('amount')} value={value} set={amount} />
          {!debit && (
            <PayQR
              name={v.config.seller.name}
              amount={value}
              upi={v.config.methods.find((m) => m.name === method)?.upi}
            />
          )}
          <button className="primary" disabled={!(value > 0)}>
            {t(debit ? 'debit' : 'receive')}
          </button>
        </form>
      )}
    </div>
  );
}
