'use client';

import { type ReactNode, useCallback, useEffect, useState } from 'react';

import { LineEntry } from './erp-line-entry';
import { PaymentLinks } from './erp-payment-links';
import { Shipments } from './erp-shipments';
import { FranchiseTab, SisTab } from './erp-sis';
import { WhatsAppButton } from './erp-whatsapp';
import { DocNotes } from './erp-workspace';

// ERP E4 sales and distribution screens: customers with credit limits, B2B
// price lists, sales orders (credit hold and release, pick list), delivery
// challans, GST invoices, credit notes, receipts and service invoices.

type Bi = (en: string, hi: string) => string;
type Call = (body: Record<string, unknown>) => Promise<unknown>;
type Named = { id: string; code: string; name?: string; legalName?: string };
type Site = Named & { kind: string; unit: string };
type Account = { id: string; code: string; name: string; isCash: boolean };
type Customer = {
  id: string;
  code: string;
  name: string;
  gstin: string | null;
  stateCode: string;
  creditLimit: number | null;
  creditDays: number;
  priceList: string | null;
  outstanding: number;
  version: number;
  active: boolean;
  phone?: string | null;
  address?: string | null;
  city?: string | null;
  pin?: string | null;
};
type PriceList = { id: string; code: string; name: string };
type Doc = Record<string, unknown> & {
  id: string;
  docNo: string;
  date: string;
};
type SoLine = {
  id: string;
  sku: string;
  qty: number;
  sent: number;
  rate: number;
  rule: string | null;
};

const rupees = (p: number | string | null | undefined) => {
  const v = Number(p ?? 0) / 100;
  return (
    (v < 0 ? '−₹' : '₹') +
    Math.abs(v).toLocaleString('en-IN', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    })
  );
};
const paise = (v: string) => Math.round(Number(v || 0) * 100);
const today = () => {
  const d = new Date();
  d.setMinutes(d.getMinutes() - d.getTimezoneOffset());
  return d.toISOString().slice(0, 10);
};
const pcs = (milli: number) => Number(milli) / 1000;
const errText = (e: unknown) =>
  e && typeof e === 'object' && 'code' in e ? String(e.code) : 'SAVE_FAILED';

type Problem = { code: string; party?: 'seller' | 'buyer'; line?: number };

/** Plain words for what stops the government portal registering an invoice. */
function problemText(bi: Bi, p: Problem) {
  const who =
    p.party === 'seller'
      ? bi('Your legal entity (Setup)', 'आपकी कंपनी (सेटअप)')
      : bi('The customer', 'ग्राहक');
  switch (p.code) {
    case 'GSTIN_MISSING':
      return p.party === 'buyer'
        ? bi(
            'The customer has no GSTIN. E-invoices are only for registered buyers.',
            'ग्राहक का GSTIN नहीं है। ई-इनवॉइस केवल पंजीकृत खरीदारों के लिए है।',
          )
        : bi('Your legal entity has no GSTIN.', 'आपकी कंपनी का GSTIN नहीं है।');
    case 'ADDRESS_MISSING':
      return `${who}: ${bi('add the address.', 'पता जोड़ें।')}`;
    case 'CITY_MISSING':
      return `${who}: ${bi('add the town or city.', 'शहर जोड़ें।')}`;
    case 'PIN_MISSING':
      return `${who}: ${bi('add a 6-digit PIN code.', '6 अंकों का पिन कोड जोड़ें।')}`;
    case 'SAME_GSTIN':
      return bi(
        'Seller and buyer have the same GSTIN.',
        'विक्रेता और खरीदार का GSTIN एक ही है।',
      );
    case 'LINE_TOTAL':
      return bi(
        `Line ${p.line}: the taxable value is more than quantity × rate.`,
        `लाइन ${p.line}: कर योग्य मूल्य मात्रा × दर से अधिक है।`,
      );
    case 'TOTALS_MISMATCH':
      return bi(
        "The invoice totals don't match its lines.",
        'इनवॉइस का कुल उसकी लाइनों से मेल नहीं खाता।',
      );
    default:
      return p.code;
  }
}

function L({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label>
      <span>{label}</span>
      {children}
    </label>
  );
}

const VIEWS = [
  'orders',
  'invoices',
  'receipts',
  'customers',
  'prices',
  'sis',
  'franchise',
] as const;

export function SalesTab({
  bi,
  units,
  sites,
  accounts,
  call,
}: {
  bi: Bi;
  units: Named[];
  sites: Site[];
  accounts: Account[];
  call: Call;
}) {
  const [view, go] = useState<(typeof VIEWS)[number]>('orders');
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [lists, setLists] = useState<PriceList[]>([]);
  const [msg, say] = useState('');
  const load = useCallback(async () => {
    try {
      setCustomers(
        ((await call({ action: 'customers' })) as { customers: Customer[] })
          .customers,
      );
      setLists(
        ((await call({ action: 'priceLists' })) as { priceLists: PriceList[] })
          .priceLists,
      );
    } catch (e) {
      say(errText(e));
    }
  }, [call]);
  useEffect(() => {
    void load();
  }, [load]);
  const run = async (body: Record<string, unknown>, ok: string) => {
    try {
      const r = (await call(body)) as Record<string, unknown>;
      say(ok + (r.docNo ? ' · ' + String(r.docNo) : ''));
      await load();
      return r;
    } catch (e) {
      say(errText(e));
      return null;
    }
  };
  const name: Record<(typeof VIEWS)[number], string> = {
    orders: bi('Orders & dispatch', 'ऑर्डर व डिस्पैच'),
    invoices: bi('Invoices & credit notes', 'इनवॉइस व क्रेडिट नोट'),
    receipts: bi('Receipts', 'प्राप्तियाँ'),
    customers: bi('Customers', 'ग्राहक'),
    prices: bi('Price lists', 'प्राइस लिस्ट'),
    sis: bi('Shop-in-shop', 'शॉप-इन-शॉप'),
    franchise: bi('Franchise stores', 'फ्रैंचाइज़ी स्टोर'),
  };
  return (
    <>
      <div
        className="erpFilters"
        role="group"
        aria-label={bi('Sales', 'बिक्री')}
      >
        {VIEWS.map((v) => (
          <button
            key={v}
            type="button"
            aria-pressed={view === v}
            onClick={() => go(v)}
          >
            {name[v]}
          </button>
        ))}
      </div>
      {msg && <p role="status">{msg}</p>}
      {view === 'customers' && (
        <Customers bi={bi} customers={customers} lists={lists} run={run} />
      )}
      {view === 'prices' && <Prices bi={bi} lists={lists} run={run} />}
      {view === 'sis' && (
        <SisTab bi={bi} sites={sites} customers={customers} call={call} />
      )}
      {view === 'franchise' && (
        <FranchiseTab bi={bi} sites={sites} call={call} />
      )}
      {view === 'orders' && (
        <Orders
          bi={bi}
          units={units}
          sites={sites}
          customers={customers}
          call={call}
          run={run}
        />
      )}
      {view === 'invoices' && (
        <Invoices
          bi={bi}
          units={units}
          customers={customers}
          accounts={accounts}
          call={call}
          run={run}
        />
      )}
      {view === 'receipts' && (
        <Receipts
          bi={bi}
          units={units}
          customers={customers}
          accounts={accounts}
          call={call}
          run={run}
        />
      )}
    </>
  );
}

type Run = (
  body: Record<string, unknown>,
  ok: string,
) => Promise<Record<string, unknown> | null>;

function Customers({
  bi,
  customers,
  lists,
  run,
}: {
  bi: Bi;
  customers: Customer[];
  lists: PriceList[];
  run: Run;
}) {
  return (
    <div className="nejGrid">
      <section className="nejList">
        {!customers.length && (
          <p className="erpEmpty">
            {bi('No customers yet.', 'अभी कोई ग्राहक नहीं।')}
          </p>
        )}
        {customers.map((c) => (
          <div className="erpRow" key={c.id}>
            <b>
              {c.code} · {c.name}
            </b>
            <span>
              {c.gstin ?? bi('Unregistered', 'अपंजीकृत') + ' · ' + c.stateCode}
            </span>
            <span>
              {bi('Limit', 'सीमा')}{' '}
              {c.creditLimit === null ? '—' : rupees(c.creditLimit)}
            </span>
            <span
              className={
                c.creditLimit !== null && c.outstanding > c.creditLimit
                  ? 'erpWarn'
                  : undefined
              }
            >
              {bi('Owes', 'बकाया')} {rupees(c.outstanding)}
            </span>
            {c.gstin && (
              <details>
                <summary>
                  {c.pin
                    ? `${c.city ?? ''} ${c.pin}`
                    : bi('Add e-invoice address', 'ई-इनवॉइस पता जोड़ें')}
                </summary>
                <form
                  aria-label={bi('E-invoice address', 'ई-इनवॉइस पता')}
                  onSubmit={(e) => {
                    e.preventDefault();
                    const f = new FormData(e.currentTarget);
                    const g = (n: string) => String(f.get(n) ?? '').trim();
                    void run(
                      {
                        action: 'customer',
                        id: c.id,
                        version: c.version,
                        code: c.code,
                        name: c.name,
                        gstin: c.gstin ?? undefined,
                        creditLimit: c.creditLimit,
                        creditDays: c.creditDays,
                        priceList: c.priceList,
                        ...(c.phone ? { phone: c.phone } : {}),
                        active: c.active,
                        ...(g('address') ? { address: g('address') } : {}),
                        ...(g('city') ? { city: g('city') } : {}),
                        ...(g('pin') ? { pin: g('pin') } : {}),
                      },
                      bi('Address saved', 'पता सहेजा गया'),
                    );
                  }}
                >
                  <L label={bi('Billing address', 'बिलिंग पता')}>
                    <input
                      name="address"
                      maxLength={100}
                      defaultValue={c.address ?? ''}
                    />
                  </L>
                  <L label={bi('Town or city', 'शहर')}>
                    <input
                      name="city"
                      minLength={3}
                      maxLength={50}
                      defaultValue={c.city ?? ''}
                    />
                  </L>
                  <L label={bi('PIN code', 'पिन कोड')}>
                    <input
                      name="pin"
                      pattern="[1-9][0-9]{5}"
                      maxLength={6}
                      inputMode="numeric"
                      defaultValue={c.pin ?? ''}
                    />
                  </L>
                  <button>{bi('Save address', 'पता सहेजें')}</button>
                </form>
              </details>
            )}
          </div>
        ))}
      </section>
      <form
        className="nejCard"
        onSubmit={(e) => {
          e.preventDefault();
          const f = new FormData(e.currentTarget);
          const g = (n: string) => String(f.get(n) ?? '').trim();
          const el = e.currentTarget;
          void run(
            {
              action: 'customer',
              code: g('code').toUpperCase(),
              name: g('name'),
              ...(g('gstin')
                ? { gstin: g('gstin') }
                : { stateCode: g('state') }),
              creditLimit: g('limit') === '' ? null : paise(g('limit')),
              creditDays: Number(g('days') || 30),
              priceList: g('list') || null,
              ...(g('phone') ? { phone: g('phone') } : {}),
              ...(g('address') ? { address: g('address') } : {}),
              ...(g('city') ? { city: g('city') } : {}),
              ...(g('pin') ? { pin: g('pin') } : {}),
            },
            bi('Customer saved', 'ग्राहक सहेजा गया'),
          ).then((r) => r && el.reset());
        }}
      >
        <h3>{bi('Add customer', 'ग्राहक जोड़ें')}</h3>
        <L label={bi('Code', 'कोड')}>
          <input name="code" required maxLength={12} />
        </L>
        <L label={bi('Name', 'नाम')}>
          <input name="name" required minLength={2} maxLength={100} />
        </L>
        <L label="GSTIN">
          <input name="gstin" maxLength={15} />
        </L>
        <L label={bi('State code (if no GSTIN)', 'राज्य कोड (GSTIN न हो तो)')}>
          <input name="state" maxLength={2} inputMode="numeric" />
        </L>
        <L
          label={bi(
            'Credit limit ₹ (blank = no limit, 0 = cash only)',
            'क्रेडिट सीमा ₹ (खाली = कोई सीमा नहीं, 0 = केवल नकद)',
          )}
        >
          <input name="limit" type="number" min={0} step="1" />
        </L>
        <L label={bi('Credit days', 'क्रेडिट दिन')}>
          <input
            name="days"
            type="number"
            min={0}
            max={365}
            defaultValue={30}
          />
        </L>
        <L label={bi('Price list', 'प्राइस लिस्ट')}>
          <select name="list" defaultValue="">
            <option value="">
              {bi('Wholesale price (WSP)', 'थोक मूल्य (WSP)')}
            </option>
            {lists.map((l) => (
              <option key={l.id} value={l.id}>
                {l.code} · {l.name}
              </option>
            ))}
          </select>
        </L>
        <L label={bi('Mobile', 'मोबाइल')}>
          <input name="phone" maxLength={10} inputMode="numeric" />
        </L>
        <L
          label={bi(
            'Billing address (for e-invoice)',
            'बिलिंग पता (ई-इनवॉइस के लिए)',
          )}
        >
          <input name="address" maxLength={100} />
        </L>
        <L label={bi('Town or city', 'शहर')}>
          <input name="city" minLength={3} maxLength={50} />
        </L>
        <L label={bi('PIN code', 'पिन कोड')}>
          <input
            name="pin"
            pattern="[1-9][0-9]{5}"
            maxLength={6}
            inputMode="numeric"
          />
        </L>
        <button className="primary">{bi('Save', 'सहेजें')}</button>
      </form>
    </div>
  );
}

type Rule = {
  id: string;
  priority: string;
  field: string;
  value: string;
  mode: string;
  basis: string;
  amount: string;
};
const blankRule = (n: number): Rule => ({
  id: 'r' + n,
  priority: String(n * 10),
  field: 'category',
  value: '',
  mode: 'markdown',
  basis: 'rsp',
  amount: '',
});

function Prices({ bi, lists, run }: { bi: Bi; lists: PriceList[]; run: Run }) {
  const [rules, setRules] = useState<Rule[]>([blankRule(1)]);
  const set = (i: number, k: keyof Rule, v: string) =>
    setRules((r) => r.map((x, j) => (j === i ? { ...x, [k]: v } : x)));
  return (
    <div className="nejGrid">
      <section className="nejList">
        {!lists.length && (
          <p className="erpEmpty">
            {bi(
              'No price lists yet. Customers without one pay the wholesale price.',
              'अभी कोई प्राइस लिस्ट नहीं। बिना लिस्ट वाले ग्राहक थोक मूल्य देते हैं।',
            )}
          </p>
        )}
        {lists.map((l) => (
          <div className="erpRow" key={l.id}>
            <b>{l.code}</b>
            <span>{l.name}</span>
          </div>
        ))}
      </section>
      <form
        className="nejCard"
        onSubmit={(e) => {
          e.preventDefault();
          const f = new FormData(e.currentTarget);
          const el = e.currentTarget;
          void run(
            {
              action: 'priceList',
              code: String(f.get('code')).trim().toUpperCase(),
              name: String(f.get('name')).trim(),
              rules: rules.map((r) => ({
                id: r.id,
                priority: Number(r.priority || 100),
                match: r.value.trim() ? { [r.field]: r.value.trim() } : {},
                mode: r.mode,
                ...(r.mode === 'fixed'
                  ? { price: paise(r.amount) }
                  : { basis: r.basis, bp: Math.round(Number(r.amount) * 100) }),
              })),
            },
            bi('Price list saved', 'प्राइस लिस्ट सहेजी गई'),
          ).then((ok) => ok && (el.reset(), setRules([blankRule(1)])));
        }}
      >
        <h3>{bi('New price list', 'नई प्राइस लिस्ट')}</h3>
        <L label={bi('Code', 'कोड')}>
          <input name="code" required maxLength={12} />
        </L>
        <L label={bi('Name', 'नाम')}>
          <input name="name" required minLength={2} maxLength={80} />
        </L>
        <p>
          {bi(
            'Rules: the lowest priority number wins; between equal priorities the more specific rule wins. Two rules that could clash are refused when saving.',
            'नियम: सबसे कम प्राथमिकता नंबर जीतता है; बराबर हो तो ज़्यादा खास नियम। टकराने वाले नियम सहेजे नहीं जाते।',
          )}
        </p>
        {rules.map((r, i) => (
          <fieldset className="posSlabs" key={r.id}>
            <legend>
              {bi('Rule', 'नियम')} {i + 1}
            </legend>
            <div className="erpVoucherLine">
              <select
                aria-label={bi('Applies to', 'किस पर')}
                value={r.field}
                onChange={(e) => set(i, 'field', e.target.value)}
              >
                <option value="category">{bi('Category', 'श्रेणी')}</option>
                <option value="brand">{bi('Brand', 'ब्रांड')}</option>
                <option value="style">{bi('Style code', 'स्टाइल कोड')}</option>
              </select>
              <input
                aria-label={bi('Value (blank = everything)', 'मान (खाली = सब)')}
                placeholder={bi('Value (blank = all)', 'मान (खाली = सब)')}
                value={r.value}
                onChange={(e) => set(i, 'value', e.target.value)}
              />
              <input
                aria-label={bi('Priority', 'प्राथमिकता')}
                type="number"
                min={1}
                max={999}
                value={r.priority}
                onChange={(e) => set(i, 'priority', e.target.value)}
              />
            </div>
            <div className="erpVoucherLine">
              <select
                aria-label={bi('Price type', 'मूल्य प्रकार')}
                value={r.mode}
                onChange={(e) => set(i, 'mode', e.target.value)}
              >
                <option value="markdown">{bi('% below', '% कम')}</option>
                <option value="markup">{bi('% above', '% ज़्यादा')}</option>
                <option value="fixed">{bi('Fixed ₹', 'तय ₹')}</option>
              </select>
              {r.mode !== 'fixed' && (
                <select
                  aria-label={bi('Of', 'किसका')}
                  value={r.basis}
                  onChange={(e) => set(i, 'basis', e.target.value)}
                >
                  <option value="rsp">{bi('Retail price', 'रिटेल मूल्य')}</option>
                  <option value="wsp">
                    {bi('Wholesale price', 'थोक मूल्य')}
                  </option>
                </select>
              )}
              <input
                aria-label={
                  r.mode === 'fixed'
                    ? bi('Price ₹', 'मूल्य ₹')
                    : bi('Percent', 'प्रतिशत')
                }
                type="number"
                min={0}
                step="0.01"
                required
                value={r.amount}
                onChange={(e) => set(i, 'amount', e.target.value)}
              />
            </div>
          </fieldset>
        ))}
        <button
          type="button"
          onClick={() => setRules((v) => [...v, blankRule(v.length + 1)])}
        >
          {bi('Add rule', 'नियम जोड़ें')}
        </button>{' '}
        <button className="primary">{bi('Save', 'सहेजें')}</button>
      </form>
    </div>
  );
}

function Orders({
  bi,
  units,
  sites,
  customers,
  call,
  run,
}: {
  bi: Bi;
  units: Named[];
  sites: Site[];
  customers: Customer[];
  call: Call;
  run: Run;
}) {
  const [docs, setDocs] = useState<
    (Doc & {
      status: string;
      version: number;
      customer: string;
      value: number;
      lines: SoLine[];
    })[]
  >([]);
  const [lines, setLines] = useState<
    { item: string; sku: string; qty: string; disc: string }[]
  >([]);
  const [open, setOpen] = useState('');
  const [send, setSend] = useState<Record<string, string>>({});
  const load = useCallback(async () => {
    try {
      setDocs(
        (
          (await call({ action: 'salesDocs', kind: 'so' })) as {
            documents: typeof docs;
          }
        ).documents,
      );
    } catch {
      setDocs([]);
    }
  }, [call]);
  useEffect(() => {
    void load();
  }, [load]);
  const stores = sites.filter((s) => s.kind !== 'unmanaged');
  const cur = docs.find((d) => d.id === open);
  return (
    <div className="nejGrid">
      <section className="nejList">
        {!docs.length && (
          <p className="erpEmpty">
            {bi('No sales orders yet.', 'अभी कोई सेल्स ऑर्डर नहीं।')}
          </p>
        )}
        {docs.map((d) => (
          <div className="erpRow" key={d.id}>
            <b>{d.docNo}</b>
            <span>{d.customer}</span>
            <span className={d.status === 'held' ? 'erpWarn' : undefined}>
              {d.status === 'held' ? bi('Credit hold', 'क्रेडिट होल्ड') : d.status}
            </span>
            <span>{rupees(d.value)}</span>
            <span>
              {d.status === 'held' && (
                <button
                  type="button"
                  onClick={() =>
                    void run(
                      { action: 'soRelease', so: d.id, version: d.version },
                      bi('Released', 'रिलीज़ किया'),
                    ).then(load)
                  }
                >
                  {bi('Release', 'रिलीज़')}
                </button>
              )}
              {d.status === 'open' && (
                <button
                  type="button"
                  onClick={() => (setOpen(d.id), setSend({}))}
                >
                  {bi('Pick & dispatch', 'पिक व डिस्पैच')}
                </button>
              )}
              {(d.status === 'open' || d.status === 'held') && (
                <button
                  type="button"
                  onClick={() =>
                    void run(
                      { action: 'soCancel', so: d.id, version: d.version },
                      bi('Order closed', 'ऑर्डर बंद'),
                    ).then(load)
                  }
                >
                  {bi('Close', 'बंद करें')}
                </button>
              )}
            </span>
          </div>
        ))}
      </section>

      {cur ? (
        <form
          className="nejCard"
          onSubmit={(e) => {
            e.preventDefault();
            const f = new FormData(e.currentTarget);
            void run(
              {
                action: 'challan',
                so: cur.id,
                date: String(f.get('date')),
                lines: cur.lines
                  .filter((l) => Number(send[l.id] || 0) > 0)
                  .map((l) => ({
                    soLine: l.id,
                    qty: Math.round(Number(send[l.id]) * 1000),
                  })),
              },
              bi('Challan made', 'चालान बना'),
            ).then((r) => r && (setOpen(''), load()));
          }}
        >
          <h3>
            {bi('Pick list and dispatch', 'पिक लिस्ट व डिस्पैच')} · {cur.docNo}
          </h3>
          {cur.lines.map((l) => {
            const left = pcs(l.qty - l.sent);
            return (
              <div className="posLine" key={l.id}>
                <b>
                  {l.sku}
                  <small>
                    {bi('to pick', 'पिक करना')} {left} · {rupees(l.rate)}{' '}
                    {l.rule && l.rule !== 'manual' ? '· ' + l.rule : ''}
                  </small>
                </b>
                <input
                  aria-label={bi('Dispatch', 'डिस्पैच')}
                  type="number"
                  min={0}
                  max={left}
                  step="1"
                  value={send[l.id] ?? ''}
                  disabled={!left}
                  onChange={(e) =>
                    setSend((s) => ({ ...s, [l.id]: e.target.value }))
                  }
                />
                <span />
                <span />
              </div>
            );
          })}
          <L label={bi('Date', 'तारीख')}>
            <input name="date" type="date" defaultValue={today()} required />
          </L>
          <button type="button" onClick={() => setOpen('')}>
            {bi('Back', 'वापस')}
          </button>{' '}
          <button
            className="primary"
            disabled={!Object.values(send).some((v) => Number(v) > 0)}
          >
            {bi('Make delivery challan', 'डिलीवरी चालान बनाएँ')}
          </button>
        </form>
      ) : (
        <form
          className="nejCard"
          onSubmit={(e) => {
            e.preventDefault();
            const f = new FormData(e.currentTarget);
            const g = (n: string) => String(f.get(n) ?? '');
            void run(
              {
                action: 'so',
                unit: g('unit'),
                site: g('site'),
                customer: g('customer'),
                date: g('date'),
                lines: lines.map((l) => ({
                  item: l.item,
                  qty: Math.round(Number(l.qty) * 1000),
                  discountBp: Math.round(Number(l.disc || 0) * 100),
                })),
              },
              bi('Sales order saved', 'सेल्स ऑर्डर सहेजा गया'),
            ).then((r) => r && (setLines([]), load()));
          }}
        >
          <h3>{bi('New sales order', 'नया सेल्स ऑर्डर')}</h3>
          <L label={bi('Legal entity', 'कानूनी इकाई')}>
            <select name="unit" required>
              {units.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.code}
                </option>
              ))}
            </select>
          </L>
          <L label={bi('Dispatch from', 'कहाँ से डिस्पैच')}>
            <select name="site" required>
              {stores.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.code} · {s.name}
                </option>
              ))}
            </select>
          </L>
          <L label={bi('Customer', 'ग्राहक')}>
            <select name="customer" required>
              {customers
                .filter((c) => c.active)
                .map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.code} · {c.name}
                  </option>
                ))}
            </select>
          </L>
          <L label={bi('Date', 'तारीख')}>
            <input name="date" type="date" defaultValue={today()} required />
          </L>
          <LineEntry
            sales
            bi={bi}
            call={call}
            pick={(f) => {
              setLines((v) => [
                ...v,
                { item: f.id, sku: f.sku, qty: '1', disc: '' },
              ]);
              return lines.length;
            }}
          >
            {lines.map((l, i) => (
              <div className="erpLine" key={l.item + i}>
                <b>{l.sku}</b>
                <input
                  aria-label={bi('Quantity', 'मात्रा')}
                  type="number"
                  min={1}
                  value={l.qty}
                  onChange={(e) =>
                    setLines((v) =>
                      v.map((x, j) =>
                        j === i ? { ...x, qty: e.target.value } : x,
                      ),
                    )
                  }
                />
                <input
                  aria-label={bi('Discount %', 'छूट %')}
                  placeholder={bi('Disc %', 'छूट %')}
                  type="number"
                  min={0}
                  max={100}
                  step="0.5"
                  value={l.disc}
                  onChange={(e) =>
                    setLines((v) =>
                      v.map((x, j) =>
                        j === i ? { ...x, disc: e.target.value } : x,
                      ),
                    )
                  }
                />
                <button
                  type="button"
                  aria-label={bi('Remove', 'हटाएँ')}
                  onClick={() => setLines((v) => v.filter((_, j) => j !== i))}
                >
                  ×
                </button>
              </div>
            ))}
          </LineEntry>
          <p>
            {bi(
              "Rates come from the customer's price list. An order that takes the customer over the credit limit goes on hold until the owner or an admin releases it.",
              'दरें ग्राहक की प्राइस लिस्ट से आती हैं। क्रेडिट सीमा पार करने वाला ऑर्डर तब तक होल्ड रहता है जब तक मालिक या एडमिन रिलीज़ न करें।',
            )}
          </p>
          <button
            className="primary"
            disabled={!lines.length || !customers.length}
          >
            {bi('Save order', 'ऑर्डर सहेजें')}
          </button>
        </form>
      )}
    </div>
  );
}

function Invoices({
  bi,
  units,
  customers,
  accounts,
  call,
  run,
}: {
  bi: Bi;
  units: Named[];
  customers: Customer[];
  accounts: Account[];
  call: Call;
  run: Run;
}) {
  const [challans, setChallans] = useState<
    (Doc & {
      invoiced: boolean;
      customer: string;
      customerId: string;
      soNo: string;
      cost: number;
    })[]
  >([]);
  const [invoices, setInvoices] = useState<
    (Doc & {
      total: number;
      customer: string;
      kind: string;
      dueDate: string;
      ewbRequired: boolean;
      lines: { id: string; sku: string; qty: number; returned: number }[];
    })[]
  >([]);
  const [pickedCustomer, setCust] = useState('');
  const [picked, setPicked] = useState<string[]>([]);
  const [ret, setRet] = useState('');
  const [notesOn, setNotesOn] = useState('');
  const [back, setBack] = useState<Record<string, string>>({});
  const [ein, setEin] = useState<{ docNo: string; problems: Problem[] }>();
  const [pay, setPay] = useState('');
  const einvoice = async (id: string, docNo: string) => {
    try {
      const r = (await call({ action: 'einvoice', invoice: id })) as {
        payload: unknown;
        problems: Problem[];
      };
      if (r.problems.length) return setEin({ docNo, problems: r.problems });
      setEin(undefined);
      const a = document.createElement('a');
      a.href = URL.createObjectURL(
        new Blob([JSON.stringify(r.payload, null, 2)], {
          type: 'application/json',
        }),
      );
      a.download = `einvoice-${docNo.replace(/[^A-Za-z0-9-]/g, '_')}.json`;
      a.click();
      URL.revokeObjectURL(a.href);
    } catch {
      /* shown by the shell */
    }
  };
  const load = useCallback(async () => {
    try {
      setChallans(
        (
          (await call({ action: 'salesDocs', kind: 'challan' })) as {
            documents: typeof challans;
          }
        ).documents,
      );
      setInvoices(
        (
          (await call({ action: 'salesDocs', kind: 'invoice' })) as {
            documents: typeof invoices;
          }
        ).documents,
      );
    } catch {
      /* shown by the shell */
    }
  }, [call]);
  useEffect(() => {
    void load();
  }, [load]);
  const pending = challans.filter((c) => !c.invoiced);
  const inv = invoices.find((i) => i.id === ret);
  return (
    <div className="nejGrid">
      <section className="nejCard">
        <h3>{bi('Invoice dispatched goods', 'भेजे गए माल का इनवॉइस')}</h3>
        {!pending.length && (
          <p className="erpEmpty">
            {bi('Every challan is invoiced.', 'हर चालान का इनवॉइस बन चुका।')}
          </p>
        )}
        {pending.map((c) => (
          <label className="posToggle" key={c.id}>
            <input
              type="checkbox"
              checked={picked.includes(c.id)}
              disabled={!!pickedCustomer && pickedCustomer !== c.customerId}
              onChange={() => {
                const next = picked.includes(c.id)
                  ? picked.filter((x) => x !== c.id)
                  : [...picked, c.id];
                setPicked(next);
                setCust(next.length ? c.customerId : '');
              }}
            />{' '}
            {c.docNo} · {c.customer} · {c.date} · {bi('order', 'ऑर्डर')} {c.soNo}
          </label>
        ))}
        <button
          className="primary"
          disabled={!picked.length}
          onClick={() =>
            void run(
              { action: 'salesInvoice', challans: picked, date: today() },
              bi('Invoice made', 'इनवॉइस बना'),
            ).then((r) => {
              if (r) {
                setPicked([]);
                setCust('');
                void load();
              }
            })
          }
        >
          {bi('Make GST invoice', 'GST इनवॉइस बनाएँ')}
        </button>
      </section>

      <section className="nejList">
        {invoices.map((i) => (
          <div className="erpRow" key={i.id}>
            <b>{i.docNo}</b>
            <span>{i.customer}</span>
            <span>
              {bi('due', 'देय')} {i.dueDate}
            </span>
            {i.ewbRequired && (
              <span className="erpWarn">
                {bi('E-way bill needed', 'ई-वे बिल ज़रूरी')}
              </span>
            )}
            <span>
              {rupees(i.total)}
              {i.kind === 'goods' && (
                <button
                  type="button"
                  onClick={() => (setRet(i.id), setBack({}))}
                >
                  {bi('Credit note', 'क्रेडिट नोट')}
                </button>
              )}
              <button
                type="button"
                onClick={() => void einvoice(i.id, i.docNo)}
              >
                {bi('E-invoice JSON', 'ई-इनवॉइस JSON')}
              </button>
              <button type="button" onClick={() => setPay(i.id)}>
                {bi('Payment link', 'भुगतान लिंक')}
              </button>
              <WhatsAppButton bi={bi} call={call} kind="invoice" id={i.id} />
              <button
                type="button"
                aria-expanded={notesOn === i.docNo}
                onClick={() => setNotesOn(notesOn === i.docNo ? '' : i.docNo)}
              >
                {bi('Team notes', 'टीम नोट')}
              </button>
            </span>
          </div>
        ))}
        {notesOn && (
          <DocNotes
            key={notesOn}
            bi={bi}
            call={call}
            type="invoice"
            docRef={notesOn}
          />
        )}
        {ein && (
          <div className="nejCard" role="alert">
            <h3>
              {bi(
                `${ein.docNo} can't be e-invoiced yet`,
                `${ein.docNo} का ई-इनवॉइस अभी नहीं बन सकता`,
              )}
            </h3>
            <ul>
              {ein.problems.map((p) => (
                <li key={`${p.code}${p.party ?? ''}${p.line ?? ''}`}>
                  {problemText(bi, p)}
                </li>
              ))}
            </ul>
          </div>
        )}
      </section>

      {invoices
        .filter((i) => i.id === pay)
        .map((i) => (
          <PaymentLinks
            key={i.id}
            bi={bi}
            call={call}
            invoice={i}
            accounts={accounts}
            close={() => setPay('')}
          />
        ))}

      {inv && (
        <form
          className="nejCard"
          onSubmit={(e) => {
            e.preventDefault();
            const f = new FormData(e.currentTarget);
            void run(
              {
                action: 'salesReturn',
                invoice: inv.id,
                date: String(f.get('date')),
                reason: String(f.get('reason')).trim(),
                lines: inv.lines
                  .filter((l) => Number(back[l.id] || 0) > 0)
                  .map((l) => ({
                    line: l.id,
                    qty: Math.round(Number(back[l.id]) * 1000),
                  })),
              },
              bi('Credit note made', 'क्रेडिट नोट बना'),
            ).then((r) => r && (setRet(''), load()));
          }}
        >
          <h3>
            {bi('Goods returned against', 'माल वापसी, इनवॉइस')} {inv.docNo}
          </h3>
          {inv.lines.map((l) => {
            const left = pcs(l.qty - l.returned);
            return (
              <div className="posLine" key={l.id}>
                <b>
                  {l.sku}
                  <small>
                    {bi('can return', 'वापसी योग्य')} {left}
                  </small>
                </b>
                <input
                  aria-label={bi('Pieces back', 'वापस पीस')}
                  type="number"
                  min={0}
                  max={left}
                  value={back[l.id] ?? ''}
                  disabled={!left}
                  onChange={(e) =>
                    setBack((b) => ({ ...b, [l.id]: e.target.value }))
                  }
                />
                <span />
                <span />
              </div>
            );
          })}
          <L label={bi('Reason', 'कारण')}>
            <input name="reason" required minLength={2} maxLength={120} />
          </L>
          <L label={bi('Date', 'तारीख')}>
            <input name="date" type="date" defaultValue={today()} required />
          </L>
          <button type="button" onClick={() => setRet('')}>
            {bi('Back', 'वापस')}
          </button>{' '}
          <button className="primary">
            {bi('Make credit note', 'क्रेडिट नोट बनाएँ')}
          </button>
        </form>
      )}

      <Shipments bi={bi} call={call} challans={challans} />

      <ServiceInvoice
        bi={bi}
        units={units}
        customers={customers}
        run={run}
        done={load}
      />
    </div>
  );
}

function ServiceInvoice({
  bi,
  units,
  customers,
  run,
  done,
}: {
  bi: Bi;
  units: Named[];
  customers: Customer[];
  run: Run;
  done: () => void;
}) {
  return (
    <form
      className="nejCard"
      onSubmit={(e) => {
        e.preventDefault();
        const f = new FormData(e.currentTarget);
        const g = (n: string) => String(f.get(n) ?? '').trim();
        const el = e.currentTarget;
        void run(
          {
            action: 'serviceInvoice',
            unit: g('unit'),
            customer: g('customer'),
            date: g('date'),
            lines: [
              {
                description: g('what'),
                sac: g('sac'),
                rate: paise(g('amount')),
                taxBp: Math.round(Number(g('gst')) * 100),
              },
            ],
          },
          bi('Service invoice made', 'सेवा इनवॉइस बना'),
        ).then((r) => r && (el.reset(), done()));
      }}
    >
      <h3>{bi('Service invoice', 'सेवा इनवॉइस')}</h3>
      <L label={bi('Legal entity', 'कानूनी इकाई')}>
        <select name="unit">
          {units.map((u) => (
            <option key={u.id} value={u.id}>
              {u.code}
            </option>
          ))}
        </select>
      </L>
      <L label={bi('Customer', 'ग्राहक')}>
        <select name="customer">
          {customers.map((c) => (
            <option key={c.id} value={c.id}>
              {c.code} · {c.name}
            </option>
          ))}
        </select>
      </L>
      <L label={bi('Service', 'सेवा')}>
        <input name="what" required minLength={2} maxLength={120} />
      </L>
      <L label={bi('SAC code', 'SAC कोड')}>
        <input
          name="sac"
          required
          pattern="99[0-9]{4}"
          maxLength={6}
          inputMode="numeric"
          defaultValue="998599"
        />
      </L>
      <L label={bi('Amount before GST (₹)', 'GST से पहले राशि (₹)')}>
        <input name="amount" type="number" min={0.01} step="0.01" required />
      </L>
      <L label={bi('GST %', 'GST %')}>
        <select name="gst" defaultValue="18">
          {['0', '5', '12', '18', '28'].map((r) => (
            <option key={r} value={r}>
              {r}%
            </option>
          ))}
        </select>
      </L>
      <L label={bi('Date', 'तारीख')}>
        <input name="date" type="date" defaultValue={today()} required />
      </L>
      <button className="primary" disabled={!customers.length}>
        {bi('Make invoice', 'इनवॉइस बनाएँ')}
      </button>
    </form>
  );
}

function Receipts({
  bi,
  units,
  customers,
  accounts,
  call,
  run,
}: {
  bi: Bi;
  units: Named[];
  customers: Customer[];
  accounts: Account[];
  call: Call;
  run: Run;
}) {
  const [docs, setDocs] = useState<
    (Doc & {
      amount: number;
      mode: string;
      customer: string;
      reference: string | null;
    })[]
  >([]);
  const load = useCallback(async () => {
    try {
      setDocs(
        (
          (await call({ action: 'salesDocs', kind: 'receipt' })) as {
            documents: typeof docs;
          }
        ).documents,
      );
    } catch {
      setDocs([]);
    }
  }, [call]);
  useEffect(() => {
    void load();
  }, [load]);
  const cash = accounts.filter((a) => a.isCash);
  return (
    <div className="nejGrid">
      <section className="nejList">
        {!docs.length && (
          <p className="erpEmpty">
            {bi('No receipts yet.', 'अभी कोई प्राप्ति नहीं।')}
          </p>
        )}
        {docs.map((d) => (
          <div className="erpRow" key={d.id}>
            <b>{d.docNo}</b>
            <span>{d.customer}</span>
            <span>
              {d.mode.toUpperCase()} {d.reference ?? ''}
            </span>
            <span>{rupees(d.amount)}</span>
          </div>
        ))}
      </section>
      <form
        className="nejCard"
        onSubmit={(e) => {
          e.preventDefault();
          const f = new FormData(e.currentTarget);
          const g = (n: string) => String(f.get(n) ?? '').trim();
          const el = e.currentTarget;
          void run(
            {
              action: 'receipt',
              unit: g('unit'),
              customer: g('customer'),
              account: g('account'),
              date: g('date'),
              amount: paise(g('amount')),
              mode: g('mode'),
              ...(g('ref') ? { reference: g('ref') } : {}),
            },
            bi('Receipt saved', 'प्राप्ति सहेजी गई'),
          ).then((r) => r && (el.reset(), load()));
        }}
      >
        <h3>{bi('Money received from a customer', 'ग्राहक से प्राप्त राशि')}</h3>
        <L label={bi('Legal entity', 'कानूनी इकाई')}>
          <select name="unit">
            {units.map((u) => (
              <option key={u.id} value={u.id}>
                {u.code}
              </option>
            ))}
          </select>
        </L>
        <L label={bi('Customer', 'ग्राहक')}>
          <select name="customer">
            {customers.map((c) => (
              <option key={c.id} value={c.id}>
                {c.code} · {c.name} · {bi('owes', 'बकाया')}{' '}
                {rupees(c.outstanding)}
              </option>
            ))}
          </select>
        </L>
        <L label={bi('Into', 'किसमें')}>
          <select name="account">
            {cash.map((a) => (
              <option key={a.id} value={a.id}>
                {a.code} · {a.name}
              </option>
            ))}
          </select>
        </L>
        <L label={bi('Mode', 'तरीका')}>
          <select name="mode" defaultValue="neft">
            {['neft', 'rtgs', 'imps', 'upi', 'cheque', 'cash'].map((m) => (
              <option key={m} value={m}>
                {m.toUpperCase()}
              </option>
            ))}
          </select>
        </L>
        <L label={bi('Amount (₹)', 'राशि (₹)')}>
          <input name="amount" type="number" min={0.01} step="0.01" required />
        </L>
        <L label={bi('UTR / cheque no.', 'UTR / चेक नं.')}>
          <input name="ref" maxLength={40} />
        </L>
        <L label={bi('Date', 'तारीख')}>
          <input name="date" type="date" defaultValue={today()} required />
        </L>
        <button
          className="primary"
          disabled={!cash.length || !customers.length}
        >
          {bi('Save receipt', 'प्राप्ति सहेजें')}
        </button>
        {!cash.length && (
          <p className="erpEmpty">
            {bi('Switch on finance first.', 'पहले फ़ाइनेंस चालू करें।')}
          </p>
        )}
      </form>
    </div>
  );
}
