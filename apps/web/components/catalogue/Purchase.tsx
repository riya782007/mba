import { formatPaise as money } from '@mba/pricing';
import { useLocale, useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';

import { accountRequest } from '../account/client';
import {
  amount,
  Field,
  field,
  number,
  type Props,
  Rack,
  type View,
} from './common';

type Line = {
  id: string;
  sku: string;
  rack: string;
  pieces: number;
  returned: number;
  goods: number;
};
type Docs = {
  documents: {
    id: string;
    supplier: string;
    bill: string;
    date: string;
    goods: number;
    tax: number;
    freight: number;
    adjustment: number;
    credit: number;
    due: number;
    cancelled: boolean;
    payments?: { account: string; amount: number }[];
    lines: Line[];
  }[];
  returns: {
    date: string;
    supplier?: string;
    purchase?: string;
    reason: string;
    credit: number;
  }[];
};
function Mapping({ v, url }: { v: View; url: string }) {
  const t = useTranslations('catalogue');
  const [options, items] = useState(v.items),
    [query, search] = useState(''),
    [variant, select] = useState('');
  return (
    <>
      <label>
        {t('search')}
        <input
          value={query}
          onChange={(e) => {
            search(e.target.value);
            select('');
          }}
        />
      </label>
      <button
        type="button"
        onClick={async () => {
          try {
            items(
              (
                (await accountRequest(url, 'POST', {
                  action: 'view',
                  query,
                })) as View
              ).items,
            );
          } catch {
            items([]);
          }
        }}
      >
        {t('find')}
      </button>
      <label>
        {t('sku')}
        <select
          required
          value={variant}
          name="variant"
          onChange={(e) => select(e.target.value)}
        >
          <option value="">{t(options.length ? 'select' : 'empty')}</option>
          {options.map((i) => (
            <option key={i.id} value={i.id}>
              {i.sku} · {i.name} · {i.colour}
            </option>
          ))}
        </select>
      </label>
      <Rack v={v} />
    </>
  );
}
/** Money typed in rupees as paise; blank or invalid counts as 0 for totals. */
const typed = (v: FormDataEntryValue | null) => {
  const n = Number(String(v ?? '').trim() || 0);
  return Number.isFinite(n) ? Math.round(n * 100) : 0;
};
type Totals = { goods: number; bill: number; paid: number; due: number };
function totalsOf(form: HTMLFormElement, methods: number): Totals {
  const f = new FormData(form);
  const qty = f.getAll('quantity').map((q) => Number(q) || 0);
  let goods = 0;
  qty.forEach((q, i) => (goods += q * typed(f.get('cost' + i))));
  const bill =
    goods +
    ['tax', 'packing', 'shipping', 'adjustment'].reduce(
      (a, k) => a + typed(f.get(k)),
      0,
    );
  let paid = 0;
  for (let i = 0; i < methods; i++) paid += typed(f.get('pay' + i));
  return { goods, bill, paid, due: bill - paid };
}

/**
 * One bill line as one row, in the order a paper bill is read: item, where it
 * goes, how many, at what cost, and the line total to tally against the bill.
 * Enter in the search (which barcode scanners send) searches instead of
 * posting, and picks the item when exactly one matches.
 */
function PurchaseLine({
  v,
  url,
  index,
  total,
  remove,
}: {
  v: View;
  url: string;
  index: number;
  total: number;
  remove?: () => void;
}) {
  const t = useTranslations('catalogue'),
    hi = useLocale() === 'hi';
  const bi = (en: string, h: string) => (hi ? h : en);
  const [options, items] = useState(v.items),
    [query, search] = useState(''),
    [variant, select] = useState(''),
    [busy, setBusy] = useState(false);
  const find = async () => {
    setBusy(true);
    try {
      const found = (
        (await accountRequest(url, 'POST', { action: 'view', query })) as View
      ).items;
      items(found);
      if (found.length === 1) select(found[0]?.id ?? '');
    } catch {
      items([]);
    } finally {
      setBusy(false);
    }
  };
  const row = index + 1;
  return (
    <div className="pur-line" role="group" aria-label={t('line') + ' ' + row}>
      <span className="pur-no" aria-hidden="true">
        {row}
      </span>
      <div className="pur-item">
        <label>
          <span className="pur-label">{t('search')}</span>
          <span className="pur-search">
            <input
              value={query}
              placeholder={bi('Name, SKU or scan', 'नाम, SKU या स्कैन')}
              aria-label={t('search') + ' · ' + row}
              onChange={(e) => {
                search(e.target.value);
                select('');
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  void find();
                }
              }}
            />
            <button
              type="button"
              disabled={busy}
              aria-label={t('find') + ' · ' + row}
              onClick={() => void find()}
            >
              {busy ? '…' : t('find')}
            </button>
          </span>
        </label>
        <label>
          <span className="pur-label">{t('sku')}</span>
          <select
            required
            value={variant}
            name="variant"
            aria-label={t('sku') + ' · ' + row}
            onChange={(e) => select(e.target.value)}
          >
            <option value="">{t(options.length ? 'select' : 'empty')}</option>
            {options.map((i) => (
              <option key={i.id} value={i.id}>
                {i.sku} · {i.name} · {i.colour}
              </option>
            ))}
          </select>
        </label>
      </div>
      <div className="pur-rack">
        <Rack v={v} />
      </div>
      <label className="pur-num">
        <span className="pur-label">{t('quantity')}</span>
        <input
          name="quantity"
          type="number"
          min={1}
          required
          defaultValue={1}
          inputMode="numeric"
          aria-label={t('quantity') + ' · ' + row}
        />
      </label>
      <label className="pur-num">
        <span className="pur-label">{t('pack')}</span>
        <input
          name="pack"
          type="number"
          min={1}
          required
          defaultValue={1}
          inputMode="numeric"
          aria-label={t('pack') + ' · ' + row}
        />
      </label>
      <label className="pur-num pur-money">
        <span className="pur-label">{t('unitCost')}</span>
        <input
          name={'cost' + index}
          type="number"
          step="0.01"
          min={0}
          required
          inputMode="decimal"
          aria-label={t('unitCost') + ' · ' + row}
        />
      </label>
      <output
        className="pur-total"
        aria-label={bi('Line total', 'लाइन का जोड़')}
      >
        <span className="pur-label">{bi('Line total', 'लाइन का जोड़')}</span>
        {money(total)}
      </output>
      <button
        type="button"
        className="pur-remove"
        disabled={!remove}
        aria-label={bi('Remove line ', 'लाइन हटाएँ ') + row}
        onClick={remove}
      >
        ×
      </button>
    </div>
  );
}
export function Purchases({ v, run, url }: Props & { url: string }) {
  const t = useTranslations('catalogue');
  const [docs, set] = useState<Docs>(),
    [error, failed] = useState(false),
    [before, page] = useState<string>(),
    [rows, setRows] = useState<number[]>([0]),
    [next, setNext] = useState(1),
    [totals, setTotals] = useState<Totals>({
      goods: 0,
      bill: 0,
      paid: 0,
      due: 0,
    }),
    [lineTotals, setLineTotals] = useState<number[]>([]),
    [epoch, refresh] = useState(0);
  const hi = useLocale() === 'hi';
  const bi = (en: string, h: string) => (hi ? h : en);
  const recount = (form: HTMLFormElement) => {
    setTotals(totalsOf(form, v.methods.length));
    const f = new FormData(form);
    setLineTotals(
      f
        .getAll('quantity')
        .map((q, i) => (Number(q) || 0) * typed(f.get('cost' + i))),
    );
  };
  const can = (k: string) => v.actions.includes(k);
  useEffect(() => {
    let current = true;
    void accountRequest(url, 'POST', { action: 'purchases', before })
      .then((d) => {
        if (current) set(d as Docs);
      })
      .catch(() => {
        if (current) failed(true);
      });
    return () => {
      current = false;
    };
  }, [url, before, epoch]);
  const done = () => {
    page(undefined);
    setRows([0]);
    setNext(1);
    setLineTotals([]);
    setTotals({ goods: 0, bill: 0, paid: 0, due: 0 });
    refresh((n) => n + 1);
  };
  return (
    <div key={epoch} className="purchase-log">
      <div className="purchase-tools">
        {can('purchase') && (
          <details className="box pur-box" open>
            <summary>{t('purchase')}</summary>
            <form
              className="pur-form"
              onInput={(e) => recount(e.currentTarget)}
              onChange={(e) => recount(e.currentTarget)}
              onSubmit={(e) => {
                e.preventDefault();
                const f = new FormData(e.currentTarget);
                const lines = Array.from(
                  e.currentTarget.querySelectorAll('.pur-line'),
                ).map((_, i) => ({
                  variant: f.getAll('variant')[i],
                  rack: f.getAll('rack')[i],
                  quantity: Number(f.getAll('quantity')[i]),
                  pack: Number(f.getAll('pack')[i]),
                  cost: amount(f, 'cost' + i),
                }));
                void run(
                  {
                    action: 'purchase',
                    supplier: field(f, 'supplier'),
                    bill: field(f, 'bill'),
                    date: field(f, 'date'),
                    lines,
                    tax: amount(f, 'tax'),
                    shipping: amount(f, 'shipping'),
                    packing: amount(f, 'packing'),
                    adjustment: amount(f, 'adjustment'),
                    payments: v.methods
                      .map((m, i) => ({
                        account: m.name,
                        amount: amount(f, 'pay' + i),
                      }))
                      .filter((m) => m.amount !== 0),
                  },
                  done,
                );
              }}
            >
              <section className="pur-step">
                <h3>
                  <span>1</span> {bi('Bill details', 'बिल की जानकारी')}
                </h3>
                <div className="pur-head">
                  <Field name="supplier" />
                  <Field name="bill" />
                  <Field name="date" type="date" />
                </div>
              </section>

              <section className="pur-step">
                <h3>
                  <span>2</span> {bi('Items', 'आइटम')}
                  <small>{t('mapping')}</small>
                </h3>
                <div className="pur-lines">
                  <div className="pur-cols" aria-hidden="true">
                    <span>#</span>
                    <span>{bi('Item', 'आइटम')}</span>
                    <span>{t('rack')}</span>
                    <span>{t('quantity')}</span>
                    <span>{t('pack')}</span>
                    <span>{t('unitCost')}</span>
                    <span>{bi('Line total', 'लाइन का जोड़')}</span>
                    <span />
                  </div>
                  {rows.map((id, i) => (
                    <PurchaseLine
                      key={id}
                      v={v}
                      url={url}
                      index={i}
                      total={lineTotals[i] ?? 0}
                      remove={
                        rows.length > 1
                          ? () => {
                              setRows(rows.filter((r) => r !== id));
                              setLineTotals(
                                lineTotals.filter((_, j) => j !== i),
                              );
                            }
                          : undefined
                      }
                    />
                  ))}
                </div>
                <button
                  type="button"
                  className="pur-add"
                  onClick={() => {
                    setRows([...rows, next]);
                    setNext(next + 1);
                  }}
                >
                  + {t('addLine')}
                </button>
              </section>

              <section className="pur-step">
                <h3>
                  <span>3</span> {bi('Charges and payment', 'खर्चे और भुगतान')}
                </h3>
                <div className="pur-charges">
                  {['tax', 'packing', 'shipping', 'adjustment'].map((k) => (
                    <Field key={k} name={k} type="money" value="0" />
                  ))}
                </div>
                {can('payment') && v.methods.length > 0 && (
                  <div className="pur-charges">
                    {v.methods.map((m, i) => (
                      <label key={i}>
                        {bi('Paid', 'चुकाया')} · {m.name}
                        <input
                          type="number"
                          step="0.01"
                          min="0"
                          name={'pay' + i}
                          defaultValue="0"
                          inputMode="decimal"
                        />
                      </label>
                    ))}
                  </div>
                )}
              </section>

              <div className="pur-summary" role="status">
                <dl>
                  <div>
                    <dt>{t('goods')}</dt>
                    <dd>{money(totals.goods)}</dd>
                  </div>
                  <div>
                    <dt>{bi('Bill total', 'बिल का जोड़')}</dt>
                    <dd>{money(totals.bill)}</dd>
                  </div>
                  {can('payment') && (
                    <div>
                      <dt>{bi('Paid', 'चुकाया')}</dt>
                      <dd>{money(totals.paid)}</dd>
                    </div>
                  )}
                  <div className={totals.due > 0 ? 'owed' : 'settled'}>
                    <dt>{t('due')}</dt>
                    <dd>{money(totals.due)}</dd>
                  </div>
                </dl>
                <label className="pur-verify">
                  <input type="checkbox" required />
                  {t('verify')}
                </label>
                <button className="primary">{t('post')}</button>
              </div>
            </form>
          </details>
        )}
        {can('openReturn') && (
          <details className="box">
            <summary>{t('openReturn')}</summary>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                const f = new FormData(e.currentTarget);
                void run(
                  {
                    action: 'openReturn',
                    supplier: field(f, 'supplier'),
                    variant: field(f, 'variant'),
                    rack: field(f, 'rack'),
                    pieces: number(f, 'pieces'),
                    credit: amount(f, 'credit'),
                    reason: field(f, 'reason'),
                  },
                  done,
                );
              }}
            >
              <div className="fields">
                <Field name="supplier" />
                <Mapping v={v} url={url} />
              </div>
              <div className="fields">
                <Field name="pieces" type="number" />
                <Field name="credit" type="money" />
                <Field name="reason" />
              </div>
              <button>{t('supplierReturn')}</button>
            </form>
          </details>
        )}
      </div>
      {error ? (
        <p>{t('error')}</p>
      ) : !docs ? (
        <p>{t('loading')}</p>
      ) : !docs.documents.length ? (
        <p className="empty">{t('empty')}</p>
      ) : (
        docs.documents.map((d) => (
          <details className="box" key={d.id}>
            <summary className="pur-doc">
              <b>{d.supplier}</b>
              <span>
                {d.bill} · {d.date}
              </span>
              <span
                className={
                  d.cancelled ? 'void' : d.due > 0 ? 'owed' : 'settled'
                }
              >
                {d.cancelled
                  ? t('cancelled')
                  : d.due > 0
                    ? t('due') + ' ' + money(d.due)
                    : bi('Paid', 'चुकाया')}
              </span>
            </summary>
            <p>
              {t('goods')} {money(d.goods)} · {t('tax')} {money(d.tax)} ·{' '}
              {t('charges')} {money(d.freight)} · {t('adjustment')}{' '}
              {money(d.adjustment)} · {t('credit')} {money(d.credit)}
            </p>
            {d.payments?.map((m, i) => (
              <p key={i}>
                {m.account} · {money(m.amount)}
              </p>
            ))}
            {d.lines.map((l) => (
              <div key={l.id} className="box">
                <b>
                  {l.sku} · {l.pieces} × {t('pieces')} · {money(l.goods)}
                </b>{' '}
                · {t('returned')} {l.returned}
                {can('supplierReturn') &&
                  !d.cancelled &&
                  l.returned < l.pieces && (
                    <form
                      className="fields"
                      onSubmit={(e) => {
                        e.preventDefault();
                        const f = new FormData(e.currentTarget);
                        void run(
                          {
                            action: 'supplierReturn',
                            line: l.id,
                            rack: field(f, 'rack'),
                            pieces: number(f, 'pieces'),
                            reason: field(f, 'reason'),
                            tax: amount(f, 'taxCredit'),
                            charges: amount(f, 'chargeCredit'),
                          },
                          done,
                        );
                      }}
                    >
                      <Rack v={v} value={l.rack} />
                      <Field name="pieces" type="number" />
                      <Field name="taxCredit" type="money" value={0} />
                      <Field name="chargeCredit" type="money" value={0} />
                      <Field name="reason" />
                      <button>{t('supplierReturn')}</button>
                    </form>
                  )}
              </div>
            ))}
            {d.cancelled ? (
              <p>{t('cancelled')}</p>
            ) : (
              can('cancel') && (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    const f = new FormData(e.currentTarget);
                    void run(
                      {
                        action: 'cancel',
                        id: d.id,
                        reason: field(f, 'reason'),
                      },
                      done,
                    );
                  }}
                >
                  <Field name="reason" />
                  <label>
                    <input type="checkbox" required />
                    {t('cancelHelp')}
                  </label>
                  <button>{t('reverse')}</button>
                </form>
              )
            )}
          </details>
        ))
      )}
      {docs?.documents.length === 50 && (
        <button onClick={() => page(docs.documents.at(-1)?.id)}>
          {t('next')}
        </button>
      )}
      {!!docs?.returns.length && (
        <section className="box">
          <h2>{t('credit')}</h2>
          {docs.returns.map((r, i) => (
            <div key={i} className="pair">
              {r.supplier ?? r.purchase?.slice(0, 8)} · {r.reason}
              <strong>{money(r.credit)}</strong>
            </div>
          ))}
        </section>
      )}
    </div>
  );
}
