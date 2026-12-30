'use client';

import {
  type Dispatch,
  type ReactNode,
  type SetStateAction,
  useEffect,
  useRef,
  useState,
} from 'react';

import { compareOrder, invoiceRows } from '../lib/trade-review';
import { csv, Table } from './erp-gst';
import { InvoicePhoto } from './erp-invoice-photo';
import { LabelSend } from './erp-labels';
import { type EntryItem as Found, LineEntry } from './erp-line-entry';

// ERP E1 screens: vendors, purchase orders + goods receipts, stock transfers,
// and the stock book. Quantities are entered in pieces (or metres) and sent
// as milli-units; money is entered in rupees and sent as paise.

type Bi = (en: string, hi: string) => string;
type SendFn = (body: Record<string, unknown>, ok: string) => Promise<boolean>;
type Call = (body: Record<string, unknown>) => Promise<unknown>;
export type Vendor = {
  id: string;
  code: string;
  name: string;
  gstin: string | null;
  stateCode: string;
  paymentDays: number;
  active: boolean;
};
type Named = {
  id: string;
  code: string;
  name?: string;
  legalName?: string;
  unit?: string;
};

type Line = {
  item: string;
  sku: string;
  qty: string;
  rate: string;
  poLine?: string;
  /** Item ordered on poLine; a different item is an alternate receipt. */
  ordered?: { item: string; sku: string };
  /** Other sizes and colours of the ordered style, once asked for. */
  choices?: { id: string; sku: string }[];
  /** Vendor's list rate in paise, when one applies (purchase orders). */
  list?: number | null;
};

const milli = (v: string) => Math.round(Number(v || 0) * 1000);
const paise = (v: string) => Math.round(Number(v || 0) * 100);
const rupees = (p: number | string) =>
  '₹' + (Number(p) / 100).toLocaleString('en-IN', { minimumFractionDigits: 2 });
const pcs = (m: number | string) => (Number(m) / 1000).toLocaleString('en-IN');
const today = () => new Date().toISOString().slice(0, 10);

function L({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label>
      <span>{label}</span>
      {children}
    </label>
  );
}

function Pick({
  label,
  name,
  list,
  value,
  onChange,
}: {
  label: string;
  name: string;
  list: Named[];
  value?: string;
  onChange?: (v: string) => void;
}) {
  return (
    <L label={label}>
      <select
        name={name}
        required
        value={value}
        onChange={(e) => onChange?.(e.target.value)}
      >
        {value === undefined ? null : <option value="">—</option>}
        {list.map((x) => (
          <option key={x.id} value={x.id}>
            {x.code} · {x.name ?? x.legalName}
          </option>
        ))}
      </select>
    </L>
  );
}

function Lines({
  bi,
  call,
  lines,
  set,
  withRate,
  listRate,
}: {
  bi: Bi;
  call: Call;
  lines: Line[];
  set: Dispatch<SetStateAction<Line[]>>;
  withRate: boolean;
  /** Looks up the vendor's list rate (paise) for an item, if any. */
  listRate?: (item: string) => Promise<number | null>;
}) {
  // This picker is keyed by vendor, date and receipt. A late quote
  // from an unmounted picker must not be applied to another document.
  const active = useRef(false);
  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);
  return (
    <LineEntry
      bi={bi}
      call={call}
      pick={async (f) => {
        const existing = lines.findIndex((l) => l.item === f.id);
        if (existing >= 0) return existing;
        const list = listRate ? await listRate(f.id) : null;
        if (!active.current) return -1;
        set((prev) => [
          ...prev,
          {
            item: f.id,
            sku: f.sku,
            qty: '1',
            rate: withRate ? String((list ?? f.wsp) / 100) : '',
            list,
          },
        ]);
        return lines.length;
      }}
    >
      {lines.map((l, i) => (
        <div className="erpLine" key={l.poLine ?? l.item}>
          <b>{l.sku}</b>
          {l.ordered &&
            (l.choices ? (
              <select
                aria-label={bi(
                  `Received item for ${l.ordered.sku}`,
                  `${l.ordered.sku} की जगह आया आइटम`,
                )}
                value={l.item}
                onChange={(e) => {
                  const pick = l.choices?.find((c) => c.id === e.target.value);
                  if (pick)
                    set(
                      lines.map((x, j) =>
                        j === i ? { ...x, item: pick.id, sku: pick.sku } : x,
                      ),
                    );
                }}
              >
                {l.choices.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.id === l.ordered?.item
                      ? c.sku
                      : bi(`${c.sku} (instead)`, `${c.sku} (बदले में)`)}
                  </option>
                ))}
              </select>
            ) : (
              <button
                type="button"
                onClick={async () => {
                  const r = (await call({
                    action: 'alternates',
                    item: l.ordered?.item,
                  })) as { items: { id: string; sku: string }[] };
                  set(
                    lines.map((x, j) =>
                      j === i ? { ...x, choices: r.items } : x,
                    ),
                  );
                }}
              >
                {bi('Other size or colour', 'दूसरा साइज़ या रंग')}
              </button>
            ))}
          <input
            aria-label={bi('Quantity', 'मात्रा')}
            inputMode="decimal"
            value={l.qty}
            onChange={(e) =>
              set(
                lines.map((x, j) =>
                  j === i ? { ...x, qty: e.target.value } : x,
                ),
              )
            }
          />
          {withRate && (
            <input
              aria-label={bi('Rate ₹', 'दर ₹')}
              inputMode="decimal"
              value={l.rate}
              onChange={(e) =>
                set(
                  lines.map((x, j) =>
                    j === i ? { ...x, rate: e.target.value } : x,
                  ),
                )
              }
            />
          )}
          {withRate && typeof l.list === 'number' && (
            <small
              className={
                paise(l.rate) > l.list ? 'erpAboveList' : 'erpListRate'
              }
            >
              {paise(l.rate) > l.list
                ? bi(
                    `Above list ${rupees(l.list)}`,
                    `सूची दर ${rupees(l.list)} से ज़्यादा`,
                  )
                : bi(`List ${rupees(l.list)}`, `सूची दर ${rupees(l.list)}`)}
            </small>
          )}
          <button
            type="button"
            aria-label={bi('Remove', 'हटाएँ')}
            onClick={() => set(lines.filter((_, j) => j !== i))}
          >
            ✕
          </button>
        </div>
      ))}
      {withRate && lines.length > 0 && (
        <p>
          {bi('Total', 'कुल')}:{' '}
          <b>
            {rupees(
              lines.reduce(
                (a, l) => a + Math.round((milli(l.qty) * paise(l.rate)) / 1000),
                0,
              ),
            )}
          </b>
        </p>
      )}
    </LineEntry>
  );
}

type VendorPriceRow = {
  id: string;
  from: string;
  rate: number;
  code: string;
  name: string;
  basis: 'item' | 'style';
};

export function VendorsTab({
  bi,
  vendors,
  send,
  call,
  styles,
}: {
  bi: Bi;
  vendors: Vendor[];
  send: SendFn;
  call: Call;
  styles: { id: string; code: string }[];
}) {
  return (
    <div className="nejGrid">
      <VendorPrices bi={bi} vendors={vendors} call={call} styles={styles} />
      <section className="nejCard">
        <h3>{bi('Vendors', 'वेंडर')}</h3>
        <div className="nejList">
          {vendors.map((v) => (
            <div className="erpRow" key={v.id}>
              <b>{v.code}</b>
              <span>{v.name}</span>
              <span>{v.gstin ?? bi('Unregistered', 'अपंजीकृत')}</span>
              <span>
                {v.paymentDays} {bi('days credit', 'दिन उधार')}
              </span>
            </div>
          ))}
        </div>
      </section>
      <form
        className="nejCard"
        onSubmit={(e) => {
          e.preventDefault();
          const d = new FormData(e.currentTarget),
            g = (n: string) => String(d.get(n) ?? '').trim(),
            el = e.currentTarget;
          void send(
            {
              action: 'vendor',
              code: g('code'),
              name: g('name'),
              ...(g('gstin')
                ? { gstin: g('gstin') }
                : { stateCode: g('stateCode') }),
              paymentDays: Number(g('days') || 30),
            },
            bi('Vendor saved', 'वेंडर सहेजा गया'),
          ).then((ok) => ok && el.reset());
        }}
      >
        <h3>{bi('Add vendor', 'वेंडर जोड़ें')}</h3>
        <L label={bi('Code', 'कोड')}>
          <input name="code" required maxLength={12} />
        </L>
        <L label={bi('Name', 'नाम')}>
          <input name="name" required maxLength={100} />
        </L>
        <L label="GSTIN">
          <input name="gstin" maxLength={15} />
        </L>
        <L
          label={bi(
            'State code (only if no GSTIN)',
            'राज्य कोड (GSTIN न हो तब)',
          )}
        >
          <input name="stateCode" maxLength={2} inputMode="numeric" />
        </L>
        <L label={bi('Credit days', 'उधार दिन')}>
          <input
            name="days"
            type="number"
            min={0}
            max={365}
            defaultValue={30}
          />
        </L>
        <button className="primary">{bi('Save', 'सहेजें')}</button>
      </form>
    </div>
  );
}

// E11: a vendor's agreed purchase rates, for a style (all sizes and colours)
// or one SKU, from a date. A new rate from a later date replaces the old one.
function VendorPrices({
  bi,
  vendors,
  call,
  styles,
}: {
  bi: Bi;
  vendors: Vendor[];
  call: Call;
  styles: { id: string; code: string }[];
}) {
  const [vendor, setVendor] = useState(vendors[0]?.id ?? ''),
    [prices, setPrices] = useState<VendorPriceRow[]>([]),
    [msg, say] = useState('');
  const load = async (id: string) => {
    if (!id) return setPrices([]);
    try {
      setPrices(
        (
          (await call({ action: 'vendorPrices', vendor: id })) as {
            prices: VendorPriceRow[];
          }
        ).prices,
      );
    } catch {
      setPrices([]);
    }
  };
  useEffect(() => {
    void load(vendor);
  }, [vendor]);
  if (!vendors.length) return null;
  return (
    <section className="nejCard">
      <h3>{bi('Vendor price list', 'वेंडर रेट सूची')}</h3>
      <Pick
        label={bi('Vendor', 'वेंडर')}
        name="priceVendor"
        list={vendors}
        value={vendor}
        onChange={setVendor}
      />
      <div className="nejList">
        {prices.length === 0 && (
          <p className="erpEmpty">
            {bi('No agreed rates yet', 'अभी कोई तय रेट नहीं')}
          </p>
        )}
        {prices.map((p) => (
          <div className="erpRow" key={p.id}>
            <b>{p.code}</b>
            <span>
              {p.basis === 'style'
                ? bi('All sizes and colours', 'सभी साइज़ व रंग')
                : bi('This SKU', 'यह SKU')}
            </span>
            <span>
              {bi('from', 'से')} {p.from}
            </span>
            <span>{rupees(p.rate)}</span>
          </div>
        ))}
      </div>
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          const el = e.currentTarget,
            d = new FormData(el),
            g = (n: string) => String(d.get(n) ?? '').trim(),
            code = g('code').toUpperCase();
          say('');
          let target: { style: string } | { item: string } | undefined;
          const st = styles.find((x) => x.code === code);
          if (st) target = { style: st.id };
          else {
            const hit = (
              (await call({ action: 'lookup', q: code })) as {
                items: Found[];
              }
            ).items.find((i) => i.sku === code);
            if (hit) target = { item: hit.id };
          }
          if (!target)
            return say(
              bi(
                'No style or SKU with that code',
                'इस कोड की कोई स्टाइल या SKU नहीं',
              ),
            );
          try {
            await call({
              action: 'vendorPrice',
              vendor,
              target,
              rate: paise(g('rate')),
              from: g('from'),
            });
            say(bi('Rate saved', 'रेट सहेजा गया'));
            el.reset();
            await load(vendor);
          } catch (err) {
            const c = (err as { code?: string }).code;
            say(
              c === 'DUPLICATE'
                ? bi(
                    'A rate from that date already exists; use a later date',
                    'उस तारीख से रेट पहले से है; बाद की तारीख चुनें',
                  )
                : (c ?? 'SAVE_FAILED'),
            );
          }
        }}
      >
        <L label={bi('Style code or SKU', 'स्टाइल कोड या SKU')}>
          <input name="code" required maxLength={40} />
        </L>
        <L label={bi('Purchase rate ₹ (before GST)', 'खरीद रेट ₹ (GST से पहले)')}>
          <input name="rate" inputMode="decimal" required />
        </L>
        <L label={bi('From date', 'किस तारीख से')}>
          <input name="from" type="date" defaultValue={today()} required />
        </L>
        <button className="primary" disabled={!vendor}>
          {bi('Save rate', 'रेट सहेजें')}
        </button>
        <p role="status">{msg}</p>
      </form>
    </section>
  );
}

type Po = {
  id: string;
  docNo: string;
  date: string;
  status: string;
  version: number;
  vendor: string;
  vendorId: string;
  site: string;
  lines: {
    id: string;
    item: string;
    sku: string;
    uom?: string;
    qty: number;
    received: number;
    rate: number;
    listRate: number | null;
  }[];
};
type Grc = {
  id: string;
  docNo: string;
  date: string;
  value: string;
  vendor: string;
  vendorRef: string | null;
};

export function PurchaseTab({
  org,
  bi,
  units,
  sites,
  vendors,
  send,
  call,
  pos,
  grcs,
  reload,
}: {
  bi: Bi;
  org: string;
  units: Named[];
  sites: Named[];
  vendors: Vendor[];
  send: SendFn;
  call: Call;
  pos: Po[];
  grcs: Grc[];
  reload: () => void;
}) {
  const [lines, setLines] = useState<Line[]>([]),
    [unit, setUnit] = useState(units[0]?.id ?? ''),
    [vendor, setVendor] = useState(vendors.find((v) => v.active)?.id ?? ''),
    [date, setDate] = useState(today()),
    [against, setAgainst] = useState<Po>(),
    [pricing, setPricing] = useState(false),
    [labelFor, setLabelFor] = useState<string>();
  const comparison = useRef<HTMLDivElement>(null);
  const [fromPhoto, asPieces] = useState(false);
  const [invoice, setInvoice] = useState(''),
    [ref, setRef] = useState(''),
    [split, confirmSplit] = useState('');
  function clearComparison() {
    setInvoice('');
    setRef('');
    confirmSplit('');
    asPieces(false);
  }
  const invoiceLines = invoiceRows(invoice);
  const receivingVendor = against?.vendorId ?? vendor;
  const refKey = JSON.stringify([
    unit,
    receivingVendor,
    date,
    ref,
    against?.id,
    lines,
  ]);
  const candidates = (invoiceLines.length ? pos : [])
    .filter(
      (p) =>
        p.status === 'approved' &&
        p.vendorId === receivingVendor &&
        managedSite(p.site),
    )
    .map((p) => ({ p, checks: compareOrder(p.lines ?? [], invoiceLines) }))
    .filter((x) => x.checks.some((l) => l.issue !== 'missing'))
    .sort(
      (a, b) =>
        b.checks.filter((c) => c.issue === 'ok').length -
        a.checks.filter((c) => c.issue === 'ok').length,
    );
  function managedSite(id: string) {
    return sites.some((s) => s.id === id && s.unit === unit);
  }
  // New purchase orders take the vendor's list rate for the order date.
  const listRate = async (item: string) => {
    if (against || !vendor) return null;
    setPricing(true);
    try {
      const res = (await call({
        action: 'purchaseRates',
        vendor,
        date,
        items: [item],
      })) as { rates: { list: { rate: number } | null }[] };
      return res.rates[0]?.list?.rate ?? null;
    } finally {
      setPricing(false);
    }
  };
  const managed = sites.filter((s) => s.unit === unit);
  const status: Record<string, string> = {
    draft: bi('Draft', 'ड्राफ़्ट'),
    approved: bi('Approved', 'मंज़ूर'),
    closed: bi('Closed', 'बंद'),
    cancelled: bi('Cancelled', 'रद्द'),
  };
  return (
    <div className="nejGrid">
      <section className="nejCard">
        <h3>{bi('Purchase orders', 'खरीद ऑर्डर')}</h3>
        <div className="nejList">
          {pos.map((p) => (
            <div className="erpRow" key={p.id}>
              <b>{p.docNo}</b>
              <span>{p.vendor}</span>
              <span>
                {p.date} · {status[p.status]}
                {p.lines.some(
                  (l) => l.listRate !== null && l.rate > l.listRate,
                ) && (
                  <em className="erpAboveList">
                    {' · '}
                    {bi('Above list rate', 'सूची दर से ज़्यादा')}
                  </em>
                )}
              </span>
              <span>
                {p.status === 'draft' && (
                  <button
                    type="button"
                    onClick={() =>
                      void send(
                        { action: 'approve', po: p.id, version: p.version },
                        bi('Approved', 'मंज़ूर'),
                      ).then(reload)
                    }
                  >
                    {bi('Approve', 'मंज़ूर करें')}
                  </button>
                )}
                {p.status === 'approved' && (
                  <button
                    type="button"
                    onClick={() => {
                      clearComparison();
                      setAgainst(p);
                      setUnit(
                        units.find((u) =>
                          sites.some((s) => s.id === p.site && s.unit === u.id),
                        )?.id ?? unit,
                      );
                      setLines(
                        p.lines
                          .filter((l) => l.received < l.qty)
                          .map((l) => ({
                            item: l.item,
                            sku: l.sku,
                            qty: String((l.qty - l.received) / 1000),
                            rate: String(l.rate / 100),
                            poLine: l.id,
                            ordered: { item: l.item, sku: l.sku },
                          })),
                      );
                    }}
                  >
                    {bi('Receive', 'माल प्राप्त करें')}
                  </button>
                )}
                {(p.status === 'draft' || p.status === 'approved') && (
                  <button
                    type="button"
                    onClick={() =>
                      void send(
                        { action: 'cancel', po: p.id, version: p.version },
                        bi('Cancelled', 'रद्द'),
                      ).then(reload)
                    }
                  >
                    {bi('Cancel', 'रद्द करें')}
                  </button>
                )}
              </span>
            </div>
          ))}
        </div>
        <h3>{bi('Goods receipts', 'माल प्राप्ति (GRC)')}</h3>
        <div className="nejList">
          {grcs.map((g) => (
            <div key={g.id}>
              <div className="erpRow">
                <b>{g.docNo}</b>
                <span>
                  {g.vendor} {g.vendorRef && ' · ' + g.vendorRef}
                </span>
                <span>{g.date}</span>
                <span>{rupees(g.value)}</span>
                <button
                  type="button"
                  aria-expanded={labelFor === g.id}
                  aria-label={bi('Labels for ', 'लेबल: ') + g.docNo}
                  onClick={() =>
                    setLabelFor(labelFor === g.id ? undefined : g.id)
                  }
                >
                  {bi('Labels', 'लेबल')}
                </button>
              </div>
              {labelFor === g.id && (
                <LabelSend
                  bi={bi}
                  call={call}
                  request={{ grc: g.id }}
                  name={g.docNo}
                />
              )}
            </div>
          ))}
        </div>
      </section>
      <form
        className="nejCard"
        onSubmit={(e) => {
          e.preventDefault();
          const d = new FormData(e.currentTarget),
            g = (n: string) => String(d.get(n) ?? '').trim();
          if (pricing) return;
          const receipt = g('kind') === 'grc';
          void send(
            {
              action: receipt ? 'grc' : 'po',
              unit,
              site: against?.site ?? g('site'),
              vendor: against ? against.vendorId : vendor,
              date,
              ...(receipt && against ? { po: against.id } : {}),
              ...(receipt && g('ref')
                ? {
                    vendorRef: g('ref'),
                    ...(split === refKey ? { splitDelivery: true } : {}),
                  }
                : {}),
              lines: lines.map((l) => ({
                item: l.item,
                qty: milli(l.qty),
                rate: paise(l.rate),
                ...(against && receipt && l.poLine ? { poLine: l.poLine } : {}),
                ...(against && receipt && l.ordered && l.ordered.item !== l.item
                  ? { alternate: true }
                  : {}),
              })),
            },
            receipt
              ? bi('Goods received into stock', 'माल स्टॉक में आया')
              : bi('Purchase order created', 'खरीद ऑर्डर बना'),
          ).then((ok) => {
            if (ok) {
              clearComparison();
              setLines([]);
              setAgainst(undefined);
              reload();
            }
          });
        }}
      >
        <h3>
          {against
            ? bi(
                `Receive against ${against.docNo}`,
                `${against.docNo} के सामने माल प्राप्त करें`,
              )
            : bi(
                'New purchase order or direct receipt',
                'नया खरीद ऑर्डर या सीधी प्राप्ति',
              )}
        </h3>
        <L label={bi('Document', 'दस्तावेज़')}>
          <select
            name="kind"
            defaultValue={against ? 'grc' : 'po'}
            key={against?.id ?? 'new'}
          >
            {!against && (
              <option value="po">{bi('Purchase order', 'खरीद ऑर्डर')}</option>
            )}
            <option value="grc">
              {bi('Goods receipt (stock in)', 'माल प्राप्ति (स्टॉक में)')}
            </option>
          </select>
        </L>
        {!against && (
          <>
            <Pick
              label={bi('Legal entity', 'इकाई')}
              name="unit"
              list={units}
              value={unit}
              onChange={(id) => {
                setUnit(id);
                clearComparison();
              }}
            />
            <Pick
              label={bi('Deliver to', 'डिलीवरी कहाँ')}
              name="site"
              list={managed}
            />
            <Pick
              label={bi('Vendor', 'वेंडर')}
              name="vendor"
              list={vendors.filter((v) => v.active)}
              value={vendor}
              onChange={(id) => {
                setVendor(id);
                clearComparison();
              }}
            />
          </>
        )}
        <L label={bi('Date', 'तारीख')}>
          <input
            name="date"
            type="date"
            value={date}
            onChange={(e) => setDate(e.target.value)}
            required
          />
        </L>
        <L label={bi('Vendor bill no. (receipts)', 'वेंडर बिल नं. (प्राप्ति)')}>
          <input
            name="ref"
            maxLength={40}
            value={ref}
            onChange={(e) => {
              setRef(e.target.value);
              confirmSplit('');
            }}
          />
        </L>
        {ref.trim() && (
          <details className="tradeHelp">
            <summary>
              {bi(
                'Already received part of this bill?',
                'इस बिल की कुछ मात्रा पहले मिली है?',
              )}
            </summary>
            <label>
              <input
                type="checkbox"
                checked={split === refKey}
                onChange={(e) => confirmSplit(e.target.checked ? refKey : '')}
              />
              {bi(
                'I checked the earlier receipt. This is a separate delivery.',
                'पुरानी प्राप्ति जाँची। यह अलग खेप है।',
              )}
            </label>
          </details>
        )}
        <details className="tradeHelp invoiceCompare">
          <summary>
            {bi(
              'Match supplier invoice to open orders',
              'सप्लायर बिल को खुले ऑर्डर से मिलाएँ',
            )}
          </summary>
          <small>
            {bi(
              'Check the site and receipt date. If Labels already added this delivery to stock, do not receive it again.',
              'साइट और प्राप्ति तिथि जाँचें। लेबल्स में यह माल स्टॉक में जोड़ चुके हैं तो दोबारा न लें।',
            )}
          </small>
          <InvoicePhoto
            key={JSON.stringify([org, unit, receivingVendor, against?.id])}
            org={org}
            bi={bi}
            vendor={vendors.find((v) => v.id === receivingVendor)?.name ?? ''}
            review={(text, number) => {
              if (
                (invoice || ref) &&
                !window.confirm(
                  bi(
                    'Replace the comparison and bill reference?',
                    'तुलना और बिल नंबर बदलें?',
                  ),
                )
              )
                return;
              setInvoice(text);
              setRef(number);
              confirmSplit('');
              asPieces(true);
              requestAnimationFrame(() => {
                comparison.current?.focus({ preventScroll: true });
                comparison.current?.scrollIntoView({
                  block: 'center',
                  behavior: 'instant',
                });
              });
            }}
          />
          <label>
            {bi(
              'Paste SKU, quantity, unit ₹ from the invoice. Use one row per SKU.',
              'हर पंक्ति में SKU, मात्रा, प्रति यूनिट ₹ पेस्ट करें।',
            )}
            <textarea
              maxLength={32000}
              placeholder={'R-01,12,53.00'}
              value={invoice}
              onChange={(e) => {
                setInvoice(e.target.value);
                if (!e.target.value) asPieces(false);
              }}
            />
          </label>
          <div
            ref={comparison}
            tabIndex={-1}
            className="invoiceResults"
            aria-live="polite"
          >
            {invoice.trim() &&
              (!invoiceLines.length ? (
                <p role="alert">
                  {bi(
                    'Check columns, numbers or repeated SKUs.',
                    'कॉलम, अंक और दोहराए SKU जाँचें।',
                  )}
                </p>
              ) : !candidates.length ? (
                <p>
                  {bi(
                    'No matching open lines among recent orders for this entity and vendor.',
                    'इस इकाई और वेंडर के हाल के ऑर्डर में मिलान नहीं मिला।',
                  )}
                </p>
              ) : (
                candidates.slice(0, 5).map(({ p, checks }) => (
                  <div key={p.id}>
                    <b>
                      {p.docNo} · {sites.find((s) => s.id === p.site)?.code} ·{' '}
                      {p.date}
                    </b>
                    {checks.map(({ row, issue, line, remaining }) => (
                      <p
                        key={row.sku}
                        className="invoiceCheck"
                        data-ok={issue === 'ok'}
                      >
                        <b>
                          {
                            {
                              ok: bi('Match', 'मिलान'),
                              ambiguous: bi('Several lines', 'कई पंक्तियाँ'),
                              missing: bi('No open line', 'पंक्ति बाकी नहीं'),
                              excess: bi('Over quantity', 'अधिक मात्रा'),
                              price: bi('Rate differs', 'दर अलग'),
                            }[issue]
                          }
                          {issue === 'excess' &&
                            ' · +' + pcs(row.qty - remaining)}
                        </b>
                        <span>
                          {row.sku} · {pcs(row.qty)} × {rupees(row.rate)}
                        </span>
                        {line && issue !== 'ok' && (
                          <span>
                            {bi('Open on PO', 'ऑर्डर में बाकी')} · {pcs(remaining)}{' '}
                            × {rupees(line.rate)}
                          </span>
                        )}
                      </p>
                    ))}
                    {fromPhoto &&
                      checks.some((c) => c.line && c.line.uom !== 'PCS') && (
                        <p role="alert">
                          {bi(
                            'Check the order units. Photo comparison requires PCS.',
                            'ऑर्डर की इकाई जाँचें। फ़ोटो मिलान के लिए PCS चाहिए।',
                          )}
                        </p>
                      )}
                    {checks.every(
                      (c) =>
                        c.issue === 'ok' &&
                        (!fromPhoto || c.line?.uom === 'PCS'),
                    ) && (
                      <button
                        type="button"
                        onClick={() => {
                          if (
                            lines.length &&
                            !window.confirm(
                              bi(
                                'Replace the draft lines?',
                                'ड्राफ़्ट पंक्तियाँ बदलें?',
                              ),
                            )
                          )
                            return;
                          setAgainst(p);
                          confirmSplit('');
                          setLines(
                            checks.flatMap(({ line, row }) =>
                              line
                                ? [
                                    {
                                      item: line.item,
                                      sku: line.sku,
                                      qty: String(row.qty / 1000),
                                      rate: String(row.rate / 100),
                                      poLine: line.id,
                                      ordered: {
                                        item: line.item,
                                        sku: line.sku,
                                      },
                                    },
                                  ]
                                : [],
                            ),
                          );
                        }}
                      >
                        {bi('Review matched receipt', 'मिलान की समीक्षा')} ·{' '}
                        {p.docNo}
                      </button>
                    )}
                  </div>
                ))
              ))}
          </div>
        </details>
        <Lines
          key={[vendor, date, against?.id].join(':')}
          bi={bi}
          call={call}
          lines={lines}
          set={setLines}
          withRate
          listRate={listRate}
        />
        <button className="primary" disabled={pricing || !lines.length}>
          {bi('Save', 'सहेजें')}
        </button>
        {against && (
          <button
            type="button"
            onClick={() => {
              setAgainst(undefined);
              clearComparison();
              setLines([]);
            }}
          >
            {bi('Back to new order', 'नए ऑर्डर पर वापस')}
          </button>
        )}
      </form>
    </div>
  );
}

type Transfer = {
  id: string;
  docNo: string;
  date: string;
  status: string;
  version: number;
  value: string;
  from: string;
  to: string;
  receivedNo: string | null;
  lines: {
    id: string;
    sku: string;
    sent: number;
    received: number | null;
    shortage: number | null;
  }[];
};

export function TransfersTab({
  bi,
  units,
  sites,
  send,
  call,
  transfers,
  reload,
}: {
  bi: Bi;
  units: Named[];
  sites: Named[];
  send: SendFn;
  call: Call;
  transfers: Transfer[];
  reload: () => void;
}) {
  const [lines, setLines] = useState<Line[]>([]),
    [unit, setUnit] = useState(units[0]?.id ?? ''),
    [open, setOpen] = useState<Transfer>(),
    [got, setGot] = useState<Record<string, { qty: string; reason: string }>>(
      {},
    );
  const name = (id: string) => sites.find((s) => s.id === id)?.code ?? '—';
  const mine = sites.filter((s) => s.unit === unit);
  return (
    <div className="nejGrid">
      <section className="nejCard">
        <h3>{bi('Stock transfers', 'स्टॉक ट्रांसफ़र')}</h3>
        <p>
          {bi(
            'Between stores of the same GSTIN only. A transfer to another GSTIN is a sale and needs a tax invoice.',
            'केवल एक ही GSTIN के स्टोर के बीच। दूसरे GSTIN को भेजना बिक्री है, उसके लिए टैक्स इनवॉइस चाहिए।',
          )}
        </p>
        <div className="nejList">
          {transfers.map((t) => (
            <div className="erpRow" key={t.id}>
              <b>{t.docNo}</b>
              <span>
                {name(t.from)} → {name(t.to)}
              </span>
              <span>
                {t.date} · {rupees(t.value)}
              </span>
              <span>
                {t.status === 'in_transit' ? (
                  <button
                    type="button"
                    onClick={() => {
                      setOpen(t);
                      setGot(
                        Object.fromEntries(
                          t.lines.map((l) => [
                            l.id,
                            { qty: String(l.sent / 1000), reason: '' },
                          ]),
                        ),
                      );
                    }}
                  >
                    {bi('Receive', 'प्राप्त करें')}
                  </button>
                ) : (
                  bi('Received', 'प्राप्त') + ' ' + (t.receivedNo ?? '')
                )}
              </span>
            </div>
          ))}
        </div>
      </section>
      {open ? (
        <form
          className="nejCard"
          onSubmit={(e) => {
            e.preventDefault();
            const date = String(new FormData(e.currentTarget).get('date'));
            void send(
              {
                action: 'receive',
                transfer: open.id,
                version: open.version,
                date,
                lines: open.lines.map((l) => ({
                  line: l.id,
                  qty: milli(got[l.id]?.qty ?? '0'),
                  ...(got[l.id]?.reason ? { reason: got[l.id]?.reason } : {}),
                })),
              },
              bi('Transfer received', 'ट्रांसफ़र प्राप्त हुआ'),
            ).then((ok) => {
              if (ok) {
                setOpen(undefined);
                reload();
              }
            });
          }}
        >
          <h3>
            {bi(
              `Receive ${open.docNo} at ${name(open.to)}`,
              `${open.docNo} को ${name(open.to)} पर प्राप्त करें`,
            )}
          </h3>
          <L label={bi('Date', 'तारीख')}>
            <input
              name="date"
              type="date"
              defaultValue={today()}
              min={open.date}
              required
            />
          </L>
          {open.lines.map((l) => {
            const short = milli(got[l.id]?.qty ?? '0') < l.sent;
            return (
              <div className="erpLine erpReceive" key={l.id}>
                <b>
                  {l.sku} ({bi('sent', 'भेजा')} {pcs(l.sent)})
                </b>
                <input
                  aria-label={bi('Received', 'प्राप्त')}
                  inputMode="decimal"
                  value={got[l.id]?.qty ?? ''}
                  onChange={(e) =>
                    setGot({
                      ...got,
                      [l.id]: {
                        qty: e.target.value,
                        reason: got[l.id]?.reason ?? '',
                      },
                    })
                  }
                />
                {short && (
                  <input
                    aria-label={bi('Shortage reason', 'कमी का कारण')}
                    placeholder={bi('Reason for shortage', 'कमी का कारण')}
                    required
                    value={got[l.id]?.reason ?? ''}
                    onChange={(e) =>
                      setGot({
                        ...got,
                        [l.id]: {
                          qty: got[l.id]?.qty ?? '',
                          reason: e.target.value,
                        },
                      })
                    }
                  />
                )}
              </div>
            );
          })}
          <button className="primary">
            {bi('Receive into stock', 'स्टॉक में लें')}
          </button>
          <button type="button" onClick={() => setOpen(undefined)}>
            {bi('Close', 'बंद करें')}
          </button>
        </form>
      ) : (
        <form
          className="nejCard"
          onSubmit={(e) => {
            e.preventDefault();
            const d = new FormData(e.currentTarget),
              g = (n: string) => String(d.get(n) ?? '');
            void (async () => {
              const ok = await send(
                {
                  action: 'send',
                  unit,
                  from: g('from'),
                  to: g('to'),
                  date: g('date'),
                  lines: lines.map((l) => ({
                    item: l.item,
                    qty: milli(l.qty),
                  })),
                },
                bi(
                  'Transfer sent — goods are in transit',
                  'ट्रांसफ़र भेजा — माल रास्ते में है',
                ),
              );
              if (ok) {
                setLines([]);
                reload();
              }
            })();
          }}
        >
          <h3>{bi('Send stock', 'स्टॉक भेजें')}</h3>
          <Pick
            label={bi('Legal entity', 'इकाई')}
            name="unit"
            list={units}
            value={unit}
            onChange={setUnit}
          />
          <Pick label={bi('From', 'कहाँ से')} name="from" list={mine} />
          <Pick
            label={bi('To', 'कहाँ')}
            name="to"
            list={[...mine.slice(1), ...mine.slice(0, 1)]}
          />
          <L label={bi('Date', 'तारीख')}>
            <input name="date" type="date" defaultValue={today()} required />
          </L>
          <Lines
            bi={bi}
            call={call}
            lines={lines}
            set={setLines}
            withRate={false}
          />
          <p>
            {bi(
              'Cost is taken from the oldest stock first (FIFO). An e-way bill is flagged when the value exceeds ₹50,000.',
              'लागत सबसे पुराने स्टॉक से ली जाती है (FIFO)। ₹50,000 से अधिक पर ई-वे बिल का संकेत मिलेगा।',
            )}
          </p>
          <button className="primary" disabled={!lines.length}>
            {bi('Send', 'भेजें')}
          </button>
        </form>
      )}
    </div>
  );
}

type Row = {
  site: string;
  item: string;
  sku: string;
  style: string;
  qty: string;
  value: string;
};
type Move = {
  date: string;
  site: string;
  docType: string;
  reference: string;
  balance: string;
  qty: string;
  value: string;
};

function ItemHistory({
  bi,
  call,
  row,
  site,
  close,
}: {
  bi: Bi;
  call: Call;
  row: Row;
  site: string;
  close: () => void;
}) {
  const [filter, set] = useState({ from: '', to: '', q: '', page: 0 });
  const [editing, edit] = useState(false);
  const [invalid, warn] = useState(false);
  const [data, show] = useState<{ moves: Move[]; more: boolean }>(),
    [failed, fail] = useState(false);
  useEffect(() => {
    let active = true;
    show(undefined);
    fail(false);
    void call({
      action: 'moves',
      site: row.site,
      item: row.item,
      ...filter,
      from: filter.from || undefined,
      to: filter.to || undefined,
    })
      .then((r) => {
        if (active) show(r as { moves: Move[]; more: boolean });
      })
      .catch(() => {
        if (active) fail(true);
      });
    return () => {
      active = false;
    };
  }, [call, row, filter]);
  const head = [
    bi('Date', 'तारीख'),
    bi('Document', 'दस्तावेज़'),
    bi('Movement', 'मूवमेंट'),
    bi('In', 'आया'),
    bi('Out', 'गया'),
    bi('Balance', 'शेष'),
    bi('Cost change', 'लागत परिवर्तन'),
  ];
  return (
    <section className="item-history" aria-busy={!data && !failed}>
      <div className="erpFilters">
        <h3>
          {bi('Movements', 'मूवमेंट')} · {row.sku} · {site}
        </h3>
        <button onClick={close} type="button">
          {bi('Back to stock', 'स्टॉक पर लौटें')}
        </button>
      </div>
      <form
        className="erpFilters"
        onChange={() => {
          edit(true);
          warn(false);
        }}
        onSubmit={(e) => {
          e.preventDefault();
          const form = new FormData(e.currentTarget);
          const from = String(form.get('from'));
          const to = String(form.get('to'));
          if (from && to && from > to) {
            warn(true);
            return;
          }
          warn(false);
          edit(false);
          set({ q: String(form.get('q')).trim(), from, to, page: 0 });
        }}
      >
        <label>
          {bi('Document or movement', 'दस्तावेज़ या मूवमेंट')}
          <input name="q" type="search" maxLength={80} placeholder="TR/00001" />
        </label>
        <label>
          {bi('From', 'से')}
          <input name="from" type="date" />
        </label>
        <label>
          {bi('To', 'तक')}
          <input name="to" type="date" />
        </label>
        <button type="submit">{bi('Filter', 'फ़िल्टर')}</button>
      </form>
      {invalid ? (
        <p role="alert">
          {bi(
            'The end date is before the start date.',
            'आखिरी तारीख शुरू से पहले है।',
          )}
        </p>
      ) : editing ? (
        <p role="status">
          {bi(
            'Apply the filter to view and export movements.',
            'मूवमेंट देखने और डाउनलोड करने के लिए फ़िल्टर दबाएँ।',
          )}
        </p>
      ) : failed ? (
        <p role="alert">{bi('Could not load movements', 'मूवमेंट नहीं खुले')}</p>
      ) : !data ? (
        <p role="status">{bi('Loading…', 'लोड हो रहा है…')}</p>
      ) : (
        <>
          <div className="erpFilters">
            {!!data.moves.length && (
              <button
                type="button"
                onClick={() =>
                  csv(
                    'movements-' + (filter.page + 1) + '.csv',
                    ['SKU', 'Site', ...head],
                    data.moves.map((m) => [
                      row.sku,
                      site,
                      m.date,
                      m.reference,
                      m.docType,
                      Math.max(0, Number(m.qty)) / 1000,
                      Math.max(0, -Number(m.qty)) / 1000,
                      Number(m.balance) / 1000,
                      Number(m.value) / 100,
                    ]),
                  )
                }
              >
                {bi('Export page CSV', 'पेज CSV डाउनलोड')}
              </button>
            )}
            {(filter.page > 0 || data.more) && (
              <>
                <button
                  type="button"
                  disabled={!filter.page}
                  onClick={() => set({ ...filter, page: filter.page - 1 })}
                >
                  {bi('Newer', 'नए')}
                </button>
                {filter.page + 1}
                <button
                  type="button"
                  disabled={!data.more}
                  onClick={() => set({ ...filter, page: filter.page + 1 })}
                >
                  {bi('Older', 'पुराने')}
                </button>
              </>
            )}
          </div>
          <Table
            head={head}
            empty={bi('No matching movements', 'कोई मूवमेंट नहीं')}
            rows={data.moves.map((m) => [
              m.date,
              m.reference,
              m.docType.replace(/_/g, ' '),
              Number(m.qty) > 0 ? pcs(m.qty) : '—',
              Number(m.qty) < 0 ? pcs(-Number(m.qty)) : '—',
              pcs(m.balance),
              rupees(m.value),
            ])}
          />
        </>
      )}
    </section>
  );
}

export function StockTab({
  bi,
  sites,
  call,
}: {
  bi: Bi;
  sites: Named[];
  call: Call;
}) {
  const [rows, setRows] = useState<Row[]>(),
    [site, setSite] = useState(''),
    [q, setQ] = useState(''),
    [ledger, setLedger] = useState<Row>();
  const name = (id: string) => sites.find((s) => s.id === id)?.code ?? '—';
  const [failed, fail] = useState(false);
  const [search, apply] = useState({ site: '', q: '' });
  useEffect(() => {
    let active = true;
    fail(false);
    setRows(undefined);
    void call({
      action: 'stock',
      ...(search.site ? { site: search.site } : {}),
      q: search.q,
    })
      .then((r) => {
        if (active) setRows((r as { stock: Row[] }).stock);
      })
      .catch(() => {
        if (active) fail(true);
      });
    return () => {
      active = false;
    };
  }, [call, search]);
  if (ledger)
    return (
      <div className="nejCard">
        <ItemHistory
          bi={bi}
          call={call}
          row={ledger}
          site={name(ledger.site)}
          close={() => setLedger(undefined)}
        />
      </div>
    );
  const changed = q.trim() !== search.q || site !== search.site;
  const total = rows?.reduce((a, r) => a + Number(r.value), 0);
  return (
    <section className="nejCard">
      <h3>{bi('Stock book', 'स्टॉक बुक')}</h3>
      <form
        className="erpFilters"
        onSubmit={(event) => {
          event.preventDefault();
          apply({ site, q: q.trim() });
        }}
      >
        <select
          value={site}
          onChange={(e) => {
            setSite(e.target.value);
            apply({ site: e.target.value, q: q.trim() });
          }}
          aria-label={bi('Site', 'साइट')}
        >
          <option value="">{bi('All sites', 'सभी साइट')}</option>
          {sites.map((s) => (
            <option key={s.id} value={s.id}>
              {s.code}
            </option>
          ))}
        </select>
        <input
          type="search"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          aria-label={bi('SKU or style', 'SKU या स्टाइल')}
          placeholder={bi('SKU or style', 'SKU या स्टाइल')}
        />
        <button type="submit">{bi('Show', 'दिखाएँ')}</button>
      </form>
      {changed ? (
        <p role="status">
          {bi(
            'Press Enter or Show to search.',
            'खोजने के लिए Enter या दिखाएँ दबाएँ।',
          )}
        </p>
      ) : failed ? (
        <p role="alert">
          {bi(
            'Stock unavailable. Press Show to retry.',
            'स्टॉक नहीं खुला। दोबारा दिखाएँ दबाएँ।',
          )}
        </p>
      ) : total === undefined ? (
        <p role="status">{bi('Loading stock…', 'स्टॉक लोड हो रहा है…')}</p>
      ) : (
        <p>
          {bi('Stock value at FIFO cost', 'FIFO लागत पर स्टॉक मूल्य')}:{' '}
          <b>{rupees(total)}</b>
        </p>
      )}
      <div className="nejList">
        {!changed &&
          (rows ?? []).map((r) => (
            <button
              type="button"
              className="erpRow"
              key={r.site + r.item}
              onClick={() => setLedger(r)}
            >
              <b>{r.sku}</b>
              <span>{name(r.site)}</span>
              <span>{pcs(r.qty)}</span>
              <span>{rupees(r.value)}</span>
            </button>
          ))}
      </div>
    </section>
  );
}
