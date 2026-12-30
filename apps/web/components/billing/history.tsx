import { type BillingView, type DocumentRow } from '@mba/billing';
import {
  formatThermalReceipt,
  printQzRaw,
  printWebSerialRaw,
} from '@mba/labels';
import { useLocale, useTranslations } from 'next-intl';
import { useState } from 'react';

import {
  Amount,
  Customer,
  CustomerCode,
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
import { SymbolIcon } from './symbol';

const day = (date: string) =>
  new Date(date).toLocaleDateString('sv-SE', { timeZone: 'Asia/Kolkata' });
type Page = { v: BillingView; show: (id: string) => void };
function download(rows: string[][], filename = 'sales.csv') {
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
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

export type DocException = {
  id: string;
  discountPaise: number;
  discountPct: number;
  isDiscounted: boolean;
  isHighDiscount: boolean;
  isVoid: boolean;
  isReturn: boolean;
};

export type StaffAuditRow = {
  staff: string;
  bills: number;
  salesPaise: number;
  discountPaise: number;
  highDiscounts: number;
  voids: number;
  returns: number;
};

export function classifyDocument(d: DocumentRow): DocException {
  const listTotal = d.snapshot.lines.reduce((s, l) => s + l.rate * l.pieces, 0);
  const actualGoods = d.snapshot.totals?.goods ?? listTotal;
  const negAdj =
    d.snapshot.adjustment < 0 ? Math.abs(d.snapshot.adjustment) : 0;
  const discountPaise = Math.max(0, listTotal - actualGoods) + negAdj;
  const discountPct =
    listTotal > 0 ? Math.round((discountPaise * 1000) / listTotal) / 10 : 0;
  return {
    id: d.id,
    discountPaise,
    discountPct,
    isDiscounted: discountPaise > 0,
    isHighDiscount: discountPct >= 10 || negAdj > 0,
    isVoid: d.state === 'void',
    isReturn: d.kind === 'return' || d.kind === 'openReturn',
  };
}

export function summarizeExceptions(docs: DocumentRow[]) {
  const byDoc = new Map<string, DocException>();
  const staffMap = new Map<string, StaffAuditRow>();
  let discountedCount = 0;
  let highDiscountCount = 0;
  let totalDiscountPaise = 0;
  let voidCount = 0;
  let voidPaise = 0;
  let returnCount = 0;
  let returnPaise = 0;

  for (const d of docs) {
    const ex = classifyDocument(d);
    byDoc.set(d.id, ex);
    const staff = (d.snapshot.salesperson || 'Staff').trim();
    const row = staffMap.get(staff) ?? {
      staff,
      bills: 0,
      salesPaise: 0,
      discountPaise: 0,
      highDiscounts: 0,
      voids: 0,
      returns: 0,
    };
    row.bills += 1;
    if (!ex.isVoid && !ex.isReturn) {
      row.salesPaise += d.total;
      if (ex.isDiscounted) {
        discountedCount += 1;
        totalDiscountPaise += ex.discountPaise;
        row.discountPaise += ex.discountPaise;
      }
      if (ex.isHighDiscount) {
        highDiscountCount += 1;
        row.highDiscounts += 1;
      }
    }
    if (ex.isVoid) {
      voidCount += 1;
      voidPaise += d.total;
      row.voids += 1;
    }
    if (ex.isReturn) {
      returnCount += 1;
      returnPaise += d.total;
      row.returns += 1;
    }
    staffMap.set(staff, row);
  }

  return {
    byDoc,
    discountedCount,
    highDiscountCount,
    totalDiscountPaise,
    voidCount,
    voidPaise,
    returnCount,
    returnPaise,
    staff: [...staffMap.values()].sort(
      (a, b) =>
        b.discountPaise - a.discountPaise ||
        b.voids - a.voids ||
        b.salesPaise - a.salesPaise,
    ),
  };
}

type AuditFilter = 'all' | 'discounted' | 'high' | 'void' | 'return';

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
    locale = useLocale(),
    bi = (en: string, hi: string) => (locale === 'hi' ? hi : en),
    [q, query] = useState(''),
    [kind, filter] = useState(''),
    [from, since] = useState(''),
    [to, until] = useState(''),
    [auditFilter, setAuditFilter] = useState<AuditFilter>('all'),
    [staffFilter, setStaffFilter] = useState(''),
    [failed, error] = useState(false);
  const partyLabel = (d: DocumentRow) =>
    d.snapshot.buyer?.code
      ? [d.snapshot.buyer.code, d.snapshot.buyer.name].join(' · ')
      : (label(d) ?? t('walk'));
  const baseDocs = v.documents.filter(
    (d) =>
      (orders ? d.kind === 'order' : !kind || d.kind === kind) &&
      day(d.date) >= from &&
      (!to || day(d.date) <= to),
  );
  const auditSummary = summarizeExceptions(baseDocs);
  const docs = baseDocs.filter((d) => {
    const ex = auditSummary.byDoc.get(d.id);
    if (
      staffFilter &&
      (d.snapshot.salesperson || 'Staff').trim() !== staffFilter
    )
      return false;
    if (!ex || auditFilter === 'all') return true;
    if (auditFilter === 'discounted') return ex.isDiscounted;
    if (auditFilter === 'high') return ex.isHighDiscount;
    if (auditFilter === 'void') return ex.isVoid;
    return ex.isReturn;
  });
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
    partyLabel(d),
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
    <article className="box register">
      <div className="bar">
        <h1>
          <SymbolIcon name={orders ? 'orders' : 'history'} />
          {t(orders ? 'orders' : 'history')}
          <small title={t('salesCount')}>{docs.length}</small>
        </h1>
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
        <button className="find-records">{t('find')}</button>
      </form>
      {!orders && baseDocs.length > 0 && (
        <details className="auditGuard">
          <summary>
            <span>
              {bi(
                'Owner audit & discount-leak guard',
                'मालिक ऑडिट और छूट नियंत्रण',
              )}
            </span>
            <small>
              {bi(
                `${auditSummary.discountedCount} discounted (${rupees(auditSummary.totalDiscountPaise)}) · ${auditSummary.highDiscountCount} high ≥10% · ${auditSummary.voidCount} void · ${auditSummary.returnCount} returns`,
                `${auditSummary.discountedCount} छूट (${rupees(auditSummary.totalDiscountPaise)}) · ${auditSummary.highDiscountCount} अधिक ≥10% · ${auditSummary.voidCount} रद्द · ${auditSummary.returnCount} वापसी`,
              )}
            </small>
          </summary>
          <div className="auditChips">
            {(
              [
                [
                  'all',
                  bi(`All (${baseDocs.length})`, `सभी (${baseDocs.length})`),
                ],
                [
                  'discounted',
                  bi(
                    `Discounted (${auditSummary.discountedCount})`,
                    `छूट वाले (${auditSummary.discountedCount})`,
                  ),
                ],
                [
                  'high',
                  bi(
                    `High discount ≥10% (${auditSummary.highDiscountCount})`,
                    `10%+ छूट (${auditSummary.highDiscountCount})`,
                  ),
                ],
                [
                  'void',
                  bi(
                    `Voided (${auditSummary.voidCount})`,
                    `रद्द (${auditSummary.voidCount})`,
                  ),
                ],
                [
                  'return',
                  bi(
                    `Returns (${auditSummary.returnCount})`,
                    `वापसी (${auditSummary.returnCount})`,
                  ),
                ],
              ] as const
            ).map(([k, labelText]) => (
              <button
                key={k}
                type="button"
                aria-pressed={auditFilter === k}
                onClick={() => setAuditFilter(k)}
              >
                {labelText}
              </button>
            ))}
            {staffFilter && (
              <button type="button" onClick={() => setStaffFilter('')}>
                {staffFilter} ✕
              </button>
            )}
            {v.actions.includes('export') && (
              <button
                type="button"
                onClick={() => {
                  const exceptionRows = baseDocs
                    .map((d) => ({ d, ex: auditSummary.byDoc.get(d.id) }))
                    .filter(
                      ({ ex }) =>
                        ex && (ex.isDiscounted || ex.isVoid || ex.isReturn),
                    )
                    .map(({ d, ex }) => [
                      day(d.date),
                      d.number,
                      t(d.kind),
                      t(d.state),
                      d.snapshot.salesperson,
                      decimal(d.total),
                      decimal(ex?.discountPaise ?? 0),
                      `${ex?.discountPct ?? 0}%`,
                      d.reason ?? '',
                    ]);
                  download(
                    [
                      [
                        'Date',
                        'Number',
                        'Type',
                        'State',
                        'Staff',
                        'Total',
                        'Discount ₹',
                        'Discount %',
                        'Reason',
                      ],
                      ...exceptionRows,
                    ],
                    'audit-exceptions.csv',
                  );
                }}
              >
                {bi('Download audit CSV', 'ऑडिट CSV डाउनलोड')}
              </button>
            )}
          </div>
          {auditSummary.staff.length > 0 && (
            <table>
              <thead>
                <tr>
                  <th>{bi('Staff', 'स्टाफ')}</th>
                  <th>{bi('Bills', 'बिल')}</th>
                  <th>{bi('Sales', 'बिक्री')}</th>
                  <th>{bi('Discounts', 'कुल छूट')}</th>
                  <th>{bi('≥10%', '≥10%')}</th>
                  <th>{bi('Void / Return', 'रद्द / वापसी')}</th>
                </tr>
              </thead>
              <tbody>
                {auditSummary.staff.map((st) => (
                  <tr key={st.staff}>
                    <td>
                      <button
                        type="button"
                        aria-pressed={staffFilter === st.staff}
                        onClick={() =>
                          setStaffFilter(
                            staffFilter === st.staff ? '' : st.staff,
                          )
                        }
                      >
                        {st.staff}
                      </button>
                    </td>
                    <td>{st.bills}</td>
                    <td>{rupees(st.salesPaise)}</td>
                    <td>{rupees(st.discountPaise)}</td>
                    <td>{st.highDiscounts}</td>
                    <td>
                      {st.voids} / {st.returns}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </details>
      )}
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
            {partyLabel(d)}
            <small>{d.snapshot.salesperson}</small>
          </span>
          <span>
            <span className="doc-state" data-state={d.state}>
              {t(d.state)}
            </span>{' '}
            {d.dispatch && t(d.dispatch.delivered ? 'delivered' : 'dispatch')}
            {(() => {
              const ex = auditSummary.byDoc.get(d.id);
              return ex && ex.discountPaise > 0
                ? ` · -${rupees(ex.discountPaise)}`
                : '';
            })()}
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
    [account, choose] = useState(''),
    [thermalStatus, setThermalStatus] = useState('');
  const due = d.total + Math.min(0, d.due);
  const print = () => {
    window.print();
    if (!packing) {
      localStorage.setItem('printed:' + d.id, '1');
      reprint(true);
    }
  };
  const thermalPrint = async () => {
    setThermalStatus('');
    const rCfg = v.config.receipt;
    // Use the same rendered sheet for estimates, including privacy preferences
    // and the quotation notice. The raw receipt driver only supports sales.
    if (estimate || packing || !rCfg || rCfg.transport === 'browser') {
      const targetSize = rCfg?.widthCols === 32 ? '58mm' : '80mm';
      paper(targetSize);
      setTimeout(() => print(), 50);
      return;
    }
    const upi = v.config.methods.find((m) => m.kind === 'upi' && m.upi)?.upi;
    const upiUri =
      upi && d.due > 0
        ? `upi://pay?pa=${encodeURIComponent(upi)}&pn=${encodeURIComponent(d.snapshot.seller.name)}&am=${(d.due / 100).toFixed(2)}&cu=INR`
        : undefined;
    const bytes = formatThermalReceipt(
      {
        shopName: d.snapshot.seller.name,
        phone: d.snapshot.seller.phone || undefined,
        address: d.snapshot.seller.address || undefined,
        gstin: d.snapshot.seller.gstin || undefined,
        billNumber: d.number,
        dateText: day(d.date),
        kindLabel: d.kind.toUpperCase(),
        customerName: d.snapshot.buyer?.name,
        salesperson: d.snapshot.salesperson || undefined,
        items: d.snapshot.lines.map((l, i) => ({
          name: l.name,
          sku: l.sku,
          pieces: l.pieces,
          ratePaise: l.rate,
          netPaise: d.snapshot.totals.lines[i]?.net ?? l.rate * l.pieces,
        })),
        goodsPaise: d.snapshot.totals.goods,
        cgstPaise: d.snapshot.totals.cgst || undefined,
        sgstPaise: d.snapshot.totals.sgst || undefined,
        igstPaise: d.snapshot.totals.igst || undefined,
        grandPaise: d.snapshot.totals.grand,
        duePaise: d.due > 0 ? d.due : undefined,
        upiUri,
        duplicate,
      },
      {
        widthCols: rCfg.widthCols,
        dpi: rCfg.dpi,
        cut: rCfg.cut,
        footer: rCfg.footer,
      },
    );
    try {
      if (rCfg.transport === 'serial') {
        await printWebSerialRaw(bytes, rCfg.baudRate ?? 9600);
        setThermalStatus('Receipt printed over USB Serial.');
      } else {
        await printQzRaw(rCfg.printer, bytes, `Receipt ${d.number}`);
        setThermalStatus(`Receipt sent to ${rCfg.printer}.`);
      }
      if (!packing) {
        localStorage.setItem('printed:' + d.id, '1');
        reprint(true);
      }
    } catch (err) {
      setThermalStatus(
        err instanceof Error ? err.message : 'Thermal print failed.',
      );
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
          <button type="button" onClick={() => void thermalPrint()}>
            {t(estimate || packing ? 'thermalPreview' : 'thermalAction')}
          </button>
        </div>
        {thermalStatus && <p className="sm">{thermalStatus}</p>}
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
  const hi = useLocale() === 'hi';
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
        <h1>
          <SymbolIcon name="khata" />
          {t('ledger')}
        </h1>
        <Customer
          v={v}
          value={id}
          set={(s) => {
            set(s);
            target('');
            amount(0);
          }}
        />
        {v.customers
          .filter((c) => c.id === id)
          .map((c) => (
            <CustomerCode key={c.id} customer={c} run={run} />
          ))}
        <div className="grand">
          <span>{t('balance')}</span>
          <strong>{rupees(balance)}</strong>
        </div>
        {balance > 0 &&
          id &&
          v.customers
            .filter((c) => c.id === id)
            .map((c) => (
              <details key={id}>
                <summary>
                  {hi ? 'भुगतान संदेश का ड्राफ़्ट' : 'Draft payment reminder'}
                </summary>
                <p>
                  {hi
                    ? `नमस्ते ${c.name}, हमारे खाते में ${rupees(balance)} शेष है। कृपया जाँचें। भुगतान हो गया हो तो संदर्भ संख्या बताएँ। धन्यवाद।`
                    : `Hello ${c.name}, our records show a balance of ${rupees(balance)}. Please check and share the reference if you have already paid. Thank you.`}
                </p>
                <small>
                  {hi
                    ? 'भेजने से पहले ग्राहक और नवीनतम भुगतान मिलाएँ।'
                    : 'Check the customer and latest payments before sharing.'}
                </small>
              </details>
            ))}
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
