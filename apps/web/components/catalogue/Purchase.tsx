import { formatPaise as money } from '@mba/pricing';
import { useTranslations } from 'next-intl';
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
export function Purchases({ v, run, url }: Props & { url: string }) {
  const t = useTranslations('catalogue');
  const [docs, set] = useState<Docs>(),
    [error, failed] = useState(false),
    [before, page] = useState<string>(),
    [lines, count] = useState(1),
    [epoch, refresh] = useState(0);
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
    count(1);
    refresh((n) => n + 1);
  };
  return (
    <div key={epoch} className="purchase-log">
      <div className="purchase-tools">
        {can('purchase') && (
          <details className="box">
            <summary>{t('purchase')}</summary>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                const f = new FormData(e.currentTarget);
                const rows = Array.from(
                  e.currentTarget.querySelectorAll('fieldset'),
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
                    lines: rows,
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
              <div className="fields">
                <Field name="supplier" />
                <Field name="bill" />
                <Field name="date" type="date" />
              </div>
              <p>{t('mapping')}</p>
              {Array.from({ length: lines }, (_, i) => (
                <fieldset key={i} className="box">
                  <legend>
                    {t('line')} {i + 1}
                  </legend>
                  <div className="fields">
                    <Mapping v={v} url={url} />
                  </div>
                  <div className="fields">
                    <Field name="quantity" type="number" value={1} />
                    <Field name="pack" type="number" value={1} />
                    <Field name={'cost' + i} label="unitCost" type="money" />
                  </div>
                </fieldset>
              ))}
              <div className="bar">
                <button type="button" onClick={() => count(lines + 1)}>
                  {t('addLine')}
                </button>
                {lines > 1 && (
                  <button type="button" onClick={() => count(lines - 1)}>
                    {t('removeLine')}
                  </button>
                )}
              </div>
              <div className="fields">
                {['tax', 'packing', 'shipping', 'adjustment'].map((k) => (
                  <Field key={k} name={k} type="money" value="0" />
                ))}
              </div>
              {can('payment') && (
                <>
                  <h2>{t('payment')}</h2>
                  <div className="fields">
                    {v.methods.map((m, i) => (
                      <label key={i}>
                        {m.name}
                        <input
                          type="number"
                          step="0.01"
                          min="0"
                          name={'pay' + i}
                          defaultValue="0"
                        />
                      </label>
                    ))}
                  </div>
                </>
              )}
              <label>
                <input type="checkbox" required />
                {t('verify')}
              </label>
              <button className="primary">{t('post')}</button>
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
            <summary>
              {d.supplier} · {d.bill} · {d.date} · {t('due')} {money(d.due)}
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
