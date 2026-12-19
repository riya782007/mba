'use client';

import { type ReactNode, useCallback, useEffect, useState } from 'react';

// ERP E2 finance screens: switch finance on, trial balance with profit and the
// balance sheet totals, vendor bills against goods receipts, vendor payments,
// journal vouchers, and account / vendor ledgers.

type Bi = (en: string, hi: string) => string;
type SendFn = (body: Record<string, unknown>, ok: string) => Promise<boolean>;
type Call = (body: Record<string, unknown>) => Promise<unknown>;
export type Account = {
  id: string;
  code: string;
  name: string;
  kind: string;
  systemKey: string | null;
  isCash: boolean;
  active: boolean;
};
type Named = { id: string; code: string; name?: string; legalName?: string };

const rupees = (p: number | string) => {
  const v = Number(p) / 100;
  return (
    (v < 0 ? '−₹' : '₹') +
    Math.abs(v).toLocaleString('en-IN', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    })
  );
};
const paise = (v: string) => Math.round(Number(v || 0) * 100);
const today = () => new Date().toISOString().slice(0, 10);
const PROTECTED = new Set([
  'INVENTORY',
  'GOODS_IN_TRANSIT',
  'GRNI',
  'ACCOUNTS_PAYABLE',
]);

function L({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label>
      <span>{label}</span>
      {children}
    </label>
  );
}

const VIEWS = ['trial', 'bills', 'payments', 'journal', 'ledger'] as const;

export function FinanceTab({
  bi,
  ready,
  isOwner,
  units,
  vendors,
  accounts,
  send,
  call,
}: {
  bi: Bi;
  ready: boolean;
  isOwner: boolean;
  units: Named[];
  vendors: Named[];
  accounts: Account[];
  send: SendFn;
  call: Call;
}) {
  const [view, go] = useState<(typeof VIEWS)[number]>('trial');
  if (!ready)
    return (
      <section className="nejCard">
        <h3>{bi('Switch on finance', 'फ़ाइनेंस चालू करें')}</h3>
        <p>
          {bi(
            'Creates a standard Indian retail chart of accounts and posts every goods receipt and transfer made so far, in date order. Later documents post their entries automatically.',
            'मानक भारतीय रिटेल खाता-सूची बनाता है और अब तक की हर माल प्राप्ति और ट्रांसफ़र की एंट्री तारीख़ के क्रम में पोस्ट करता है। आगे के दस्तावेज़ अपने-आप पोस्ट होंगे।',
          )}
        </p>
        {isOwner ? (
          <button
            className="primary"
            type="button"
            onClick={() =>
              void send(
                { action: 'financeSetup' },
                bi('Finance is on', 'फ़ाइनेंस चालू है'),
              )
            }
          >
            {bi('Switch on finance', 'फ़ाइनेंस चालू करें')}
          </button>
        ) : (
          <p>
            {bi(
              'Only the owner can switch finance on.',
              'केवल मालिक फ़ाइनेंस चालू कर सकते हैं।',
            )}
          </p>
        )}
      </section>
    );
  const label: Record<(typeof VIEWS)[number], string> = {
    trial: bi('Trial balance', 'ट्रायल बैलेंस'),
    bills: bi('Vendor bills', 'वेंडर बिल'),
    payments: bi('Payments', 'भुगतान'),
    journal: bi('Journal voucher', 'जर्नल वाउचर'),
    ledger: bi('Ledgers', 'खाता बही'),
  };
  return (
    <>
      <div
        className="erpFilters"
        role="group"
        aria-label={bi('Finance views', 'फ़ाइनेंस व्यू')}
      >
        {VIEWS.map((v) => (
          <button
            key={v}
            type="button"
            aria-pressed={view === v}
            onClick={() => go(v)}
          >
            {label[v]}
          </button>
        ))}
      </div>
      {view === 'trial' && <Trial bi={bi} units={units} call={call} />}
      {view === 'bills' && (
        <Bills
          bi={bi}
          units={units}
          vendors={vendors}
          send={send}
          call={call}
        />
      )}
      {view === 'payments' && (
        <Payments
          bi={bi}
          units={units}
          vendors={vendors}
          accounts={accounts}
          send={send}
        />
      )}
      {view === 'journal' && (
        <Voucher bi={bi} units={units} accounts={accounts} send={send} />
      )}
      {view === 'ledger' && (
        <Ledger bi={bi} vendors={vendors} accounts={accounts} call={call} />
      )}
    </>
  );
}

type TrialRow = {
  id: string;
  code: string;
  name: string;
  kind: string;
  debit: string;
  credit: string;
};
type TrialData = {
  accounts: TrialRow[];
  debit: number;
  credit: number;
  profit: number;
  assets: number;
  liabilities: number;
  equity: number;
};

function Trial({ bi, units, call }: { bi: Bi; units: Named[]; call: Call }) {
  const [unit, setUnit] = useState(''),
    [from, setFrom] = useState(''),
    [to, setTo] = useState(''),
    [data, setData] = useState<TrialData>();
  const load = useCallback(
    async () =>
      setData(
        (await call({
          action: 'trial',
          ...(unit ? { unit } : {}),
          ...(from ? { from } : {}),
          ...(to ? { to } : {}),
        })) as TrialData,
      ),
    [call, unit, from, to],
  );
  useEffect(() => {
    void load();
  }, [load]);
  const used = (data?.accounts ?? []).filter(
    (a) => Number(a.debit) || Number(a.credit),
  );
  return (
    <section className="nejCard">
      <h3>{bi('Trial balance', 'ट्रायल बैलेंस')}</h3>
      <div className="erpFilters">
        <select
          aria-label={bi('Legal entity', 'इकाई')}
          value={unit}
          onChange={(e) => setUnit(e.target.value)}
        >
          <option value="">{bi('All entities', 'सभी इकाइयाँ')}</option>
          {units.map((u) => (
            <option key={u.id} value={u.id}>
              {u.code}
            </option>
          ))}
        </select>
        <input
          type="date"
          aria-label={bi('From', 'से')}
          value={from}
          onChange={(e) => setFrom(e.target.value)}
        />
        <input
          type="date"
          aria-label={bi('To', 'तक')}
          value={to}
          onChange={(e) => setTo(e.target.value)}
        />
      </div>
      {data && (
        <>
          <div className="nejStats">
            {[
              [bi('Profit', 'मुनाफ़ा'), data.profit],
              [bi('Assets', 'संपत्ति'), data.assets],
              [bi('Liabilities', 'देनदारी'), data.liabilities],
              [bi('Equity', 'पूंजी'), data.equity],
            ].map(([k, v]) => (
              <div key={String(k)}>
                <span>{k}</span>
                <strong>{rupees(v as number)}</strong>
              </div>
            ))}
          </div>
          <p role="status">
            {data.debit === data.credit
              ? bi('Debits equal credits ✓', 'डेबिट = क्रेडिट ✓')
              : bi('Out of balance', 'बैलेंस नहीं')}{' '}
            · {rupees(data.debit)}
          </p>
          <div className="nejList">
            {used.map((a) => {
              const bal = Number(a.debit) - Number(a.credit);
              return (
                <div className="erpRow" key={a.id}>
                  <b>
                    {a.code} {a.name}
                  </b>
                  <span>{a.kind}</span>
                  <span>
                    {bal >= 0
                      ? bi('Dr', 'डे') + ' ' + rupees(bal)
                      : bi('Cr', 'क्रे') + ' ' + rupees(-bal)}
                  </span>
                </div>
              );
            })}
          </div>
        </>
      )}
    </section>
  );
}

type Grc = {
  id: string;
  docNo: string;
  date: string;
  value: string;
  vendorRef: string | null;
  lines: {
    id: string;
    sku: string;
    hsn: string;
    qty: number;
    rate: number;
    value: number;
  }[];
};

function Bills({
  bi,
  units,
  vendors,
  send,
  call,
}: {
  bi: Bi;
  units: Named[];
  vendors: Named[];
  send: SendFn;
  call: Call;
}) {
  const [vendor, setVendor] = useState(''),
    [grcs, setGrcs] = useState<Grc[]>([]),
    [picked, pick] = useState<string[]>([]),
    [rates, setRates] = useState<Record<string, string>>({});
  useEffect(() => {
    if (vendor)
      void call({ action: 'uninvoiced', vendor }).then((r) => {
        setGrcs((r as { grcs: Grc[] }).grcs);
        pick([]);
        setRates({});
      });
  }, [vendor, call]);
  const chosen = grcs.filter((g) => picked.includes(g.id));
  return (
    <div className="nejGrid">
      <section className="nejCard">
        <h3>{bi('Goods received, not yet billed', 'प्राप्त माल, बिल बाकी')}</h3>
        <L label={bi('Vendor', 'वेंडर')}>
          <select value={vendor} onChange={(e) => setVendor(e.target.value)}>
            <option value="">—</option>
            {vendors.map((v) => (
              <option key={v.id} value={v.id}>
                {v.code} · {v.name}
              </option>
            ))}
          </select>
        </L>
        <div className="nejList">
          {grcs.map((g) => (
            <label className="erpRow" key={g.id}>
              <b>
                <input
                  type="checkbox"
                  checked={picked.includes(g.id)}
                  onChange={(e) =>
                    pick(
                      e.target.checked
                        ? [...picked, g.id]
                        : picked.filter((p) => p !== g.id),
                    )
                  }
                />{' '}
                {g.docNo}
              </b>
              <span>{g.date}</span>
              <span>{g.vendorRef ?? ''}</span>
              <span>{rupees(g.value)}</span>
            </label>
          ))}
          {vendor && !grcs.length && (
            <p className="erpEmpty">
              {bi('Nothing waiting for a bill.', 'कोई बिल बाकी नहीं।')}
            </p>
          )}
        </div>
      </section>
      <form
        className="nejCard"
        onSubmit={(e) => {
          e.preventDefault();
          const d = new FormData(e.currentTarget),
            g = (n: string) => String(d.get(n) ?? '').trim();
          const tds = Math.round(Number(g('tds') || 0) * 100);
          void send(
            {
              action: 'invoice',
              unit: g('unit'),
              vendor,
              grcs: picked,
              vendorInvoiceNo: g('no'),
              vendorInvoiceDate: g('billDate'),
              date: g('date'),
              lines: Object.entries(rates)
                .filter(([, v]) => v !== '')
                .map(([grcLine, v]) => ({ grcLine, rate: paise(v) })),
              tdsBp: tds,
              ...(tds ? { tdsSection: g('section') || '194Q' } : {}),
            },
            bi('Vendor bill booked', 'वेंडर बिल दर्ज हुआ'),
          ).then((ok) => {
            if (ok) {
              setGrcs([]);
              pick([]);
              setVendor('');
            }
          });
        }}
      >
        <h3>{bi('Book vendor bill', 'वेंडर बिल दर्ज करें')}</h3>
        <L label={bi('Legal entity', 'इकाई')}>
          <select name="unit" required>
            {units.map((u) => (
              <option key={u.id} value={u.id}>
                {u.code}
              </option>
            ))}
          </select>
        </L>
        <L label={bi('Vendor bill number', 'वेंडर बिल नंबर')}>
          <input
            name="no"
            required
            maxLength={16}
            pattern="[A-Za-z0-9/-]{1,16}"
          />
        </L>
        <L label={bi('Vendor bill date', 'वेंडर बिल तारीख')}>
          <input name="billDate" type="date" required defaultValue={today()} />
        </L>
        <L label={bi('Booking date', 'दर्ज करने की तारीख')}>
          <input name="date" type="date" required defaultValue={today()} />
        </L>
        {chosen.flatMap((g) =>
          g.lines.map((l) => (
            <div className="erpLine erpReceive" key={l.id}>
              <b>
                {l.sku} · {(l.qty / 1000).toLocaleString('en-IN')} ×{' '}
                {rupees(l.rate)}
              </b>
              <input
                aria-label={bi(
                  'Billed rate ₹ (if different)',
                  'बिल दर ₹ (अलग हो तो)',
                )}
                placeholder={bi(
                  'Billed rate ₹ if different',
                  'बिल दर ₹ अलग हो तो',
                )}
                inputMode="decimal"
                value={rates[l.id] ?? ''}
                onChange={(e) => setRates({ ...rates, [l.id]: e.target.value })}
              />
            </div>
          )),
        )}
        <L label={bi('TDS % (e.g. 0.1 under 194Q)', 'TDS % (जैसे 194Q में 0.1)')}>
          <input name="tds" inputMode="decimal" defaultValue="0" />
        </L>
        <L label={bi('TDS section', 'TDS धारा')}>
          <input name="section" placeholder="194Q" maxLength={5} />
        </L>
        <p>
          {bi(
            'GST is worked out per item from its HSN and the vendor’s state. A billed rate different from the receipt goes to purchase price variance; stock keeps its receipt cost.',
            'GST हर आइटम के HSN और वेंडर के राज्य से निकलता है। रसीद से अलग बिल दर का अंतर खरीद मूल्य अंतर में जाता है; स्टॉक रसीद की लागत पर रहता है।',
          )}
        </p>
        <button className="primary" disabled={!picked.length}>
          {bi('Book bill', 'बिल दर्ज करें')}
        </button>
      </form>
    </div>
  );
}

function Payments({
  bi,
  units,
  vendors,
  accounts,
  send,
}: {
  bi: Bi;
  units: Named[];
  vendors: Named[];
  accounts: Account[];
  send: SendFn;
}) {
  return (
    <form
      className="nejCard"
      onSubmit={(e) => {
        e.preventDefault();
        const d = new FormData(e.currentTarget),
          g = (n: string) => String(d.get(n) ?? '').trim(),
          el = e.currentTarget;
        void send(
          {
            action: 'payment',
            unit: g('unit'),
            vendor: g('vendor'),
            account: g('account'),
            date: g('date'),
            amount: paise(g('amount')),
            mode: g('mode'),
            ...(g('ref') ? { reference: g('ref') } : {}),
          },
          bi('Payment recorded', 'भुगतान दर्ज हुआ'),
        ).then((ok) => ok && el.reset());
      }}
    >
      <h3>{bi('Pay a vendor', 'वेंडर को भुगतान')}</h3>
      <L label={bi('Legal entity', 'इकाई')}>
        <select name="unit" required>
          {units.map((u) => (
            <option key={u.id} value={u.id}>
              {u.code}
            </option>
          ))}
        </select>
      </L>
      <L label={bi('Vendor', 'वेंडर')}>
        <select name="vendor" required>
          {vendors.map((v) => (
            <option key={v.id} value={v.id}>
              {v.code} · {v.name}
            </option>
          ))}
        </select>
      </L>
      <L label={bi('Paid from', 'किस खाते से')}>
        <select name="account" required>
          {accounts
            .filter((a) => a.isCash && a.active)
            .map((a) => (
              <option key={a.id} value={a.id}>
                {a.code} · {a.name}
              </option>
            ))}
        </select>
      </L>
      <L label={bi('Mode', 'माध्यम')}>
        <select name="mode">
          {['neft', 'rtgs', 'imps', 'upi', 'cheque', 'cash'].map((m) => (
            <option key={m} value={m}>
              {m.toUpperCase()}
            </option>
          ))}
        </select>
      </L>
      <L label={bi('Amount ₹', 'राशि ₹')}>
        <input name="amount" inputMode="decimal" required />
      </L>
      <L label={bi('Date', 'तारीख')}>
        <input name="date" type="date" required defaultValue={today()} />
      </L>
      <L label={bi('UTR / cheque no.', 'UTR / चेक नं.')}>
        <input name="ref" maxLength={40} />
      </L>
      <button className="primary">
        {bi('Record payment', 'भुगतान दर्ज करें')}
      </button>
    </form>
  );
}

function Voucher({
  bi,
  units,
  accounts,
  send,
}: {
  bi: Bi;
  units: Named[];
  accounts: Account[];
  send: SendFn;
}) {
  const usable = accounts.filter(
    (a) => a.active && !(a.systemKey && PROTECTED.has(a.systemKey)),
  );
  const blank = () => ({ account: usable[0]?.id ?? '', debit: '', credit: '' });
  const [lines, setLines] = useState([blank(), blank()]);
  const dr = lines.reduce((s, l) => s + paise(l.debit), 0),
    cr = lines.reduce((s, l) => s + paise(l.credit), 0);
  return (
    <form
      className="nejCard"
      onSubmit={(e) => {
        e.preventDefault();
        const d = new FormData(e.currentTarget),
          g = (n: string) => String(d.get(n) ?? '').trim();
        void send(
          {
            action: 'journal',
            unit: g('unit'),
            date: g('date'),
            narration: g('narration'),
            lines: lines.map((l) => ({
              account: l.account,
              debit: paise(l.debit),
              credit: paise(l.credit),
            })),
          },
          bi('Journal posted', 'जर्नल पोस्ट हुआ'),
        ).then((ok) => ok && setLines([blank(), blank()]));
      }}
    >
      <h3>{bi('Journal voucher', 'जर्नल वाउचर')}</h3>
      <p>
        {bi(
          'Inventory, goods in transit, GRNI and vendor payables are posted only by their documents, so they cannot be chosen here.',
          'इन्वेंटरी, रास्ते का माल, GRNI और वेंडर देनदारी केवल अपने दस्तावेज़ों से पोस्ट होते हैं, इसलिए यहाँ नहीं चुने जा सकते।',
        )}
      </p>
      <L label={bi('Legal entity', 'इकाई')}>
        <select name="unit" required>
          {units.map((u) => (
            <option key={u.id} value={u.id}>
              {u.code}
            </option>
          ))}
        </select>
      </L>
      <L label={bi('Date', 'तारीख')}>
        <input name="date" type="date" required defaultValue={today()} />
      </L>
      <L label={bi('Narration', 'विवरण')}>
        <input name="narration" required minLength={2} maxLength={200} />
      </L>
      {lines.map((l, i) => (
        <div className="erpVoucherLine" key={i}>
          <select
            aria-label={bi('Account', 'खाता')}
            value={l.account}
            onChange={(e) =>
              setLines(
                lines.map((x, j) =>
                  j === i ? { ...x, account: e.target.value } : x,
                ),
              )
            }
          >
            {usable.map((a) => (
              <option key={a.id} value={a.id}>
                {a.code} · {a.name}
              </option>
            ))}
          </select>
          <input
            aria-label={bi('Debit ₹', 'डेबिट ₹')}
            placeholder={bi('Debit ₹', 'डेबिट ₹')}
            inputMode="decimal"
            value={l.debit}
            onChange={(e) =>
              setLines(
                lines.map((x, j) =>
                  j === i
                    ? {
                        ...x,
                        debit: e.target.value,
                        credit: e.target.value ? '' : x.credit,
                      }
                    : x,
                ),
              )
            }
          />
          <input
            aria-label={bi('Credit ₹', 'क्रेडिट ₹')}
            placeholder={bi('Credit ₹', 'क्रेडिट ₹')}
            inputMode="decimal"
            value={l.credit}
            onChange={(e) =>
              setLines(
                lines.map((x, j) =>
                  j === i
                    ? {
                        ...x,
                        credit: e.target.value,
                        debit: e.target.value ? '' : x.debit,
                      }
                    : x,
                ),
              )
            }
          />
        </div>
      ))}
      <button type="button" onClick={() => setLines([...lines, blank()])}>
        {bi('Add line', 'लाइन जोड़ें')}
      </button>
      <p aria-live="polite">
        {bi('Debit', 'डेबिट')} {rupees(dr)} · {bi('Credit', 'क्रेडिट')}{' '}
        {rupees(cr)}
        {dr !== cr && (
          <span className="erpWarn"> — {bi('not balanced', 'बैलेंस नहीं')}</span>
        )}
      </p>
      <button className="primary" disabled={dr !== cr || dr === 0}>
        {bi('Post', 'पोस्ट करें')}
      </button>
    </form>
  );
}

type LedgerLine = {
  date: string;
  reference: string;
  narration: string | null;
  debit: string;
  credit: string;
  balance: string;
};

function Ledger({
  bi,
  vendors,
  accounts,
  call,
}: {
  bi: Bi;
  vendors: Named[];
  accounts: Account[];
  call: Call;
}) {
  const [target, setTarget] = useState(''),
    [data, setData] = useState<{ opening: number; lines: LedgerLine[] }>();
  useEffect(() => {
    if (!target) return;
    const [kind, id] = target.split(':');
    void call({
      action: 'ledger',
      ...(kind === 'v' ? { vendor: id } : { account: id }),
    }).then((r) => setData(r as typeof data));
  }, [target, call]);
  return (
    <section className="nejCard">
      <h3>{bi('Ledgers', 'खाता बही')}</h3>
      <L label={bi('Account or vendor', 'खाता या वेंडर')}>
        <select value={target} onChange={(e) => setTarget(e.target.value)}>
          <option value="">—</option>
          <optgroup label={bi('Vendors', 'वेंडर')}>
            {vendors.map((v) => (
              <option key={v.id} value={'v:' + v.id}>
                {v.code} · {v.name}
              </option>
            ))}
          </optgroup>
          <optgroup label={bi('Accounts', 'खाते')}>
            {accounts.map((a) => (
              <option key={a.id} value={'a:' + a.id}>
                {a.code} · {a.name}
              </option>
            ))}
          </optgroup>
        </select>
      </L>
      {data && (
        <div className="nejList">
          {data.lines.map((l, i) => {
            const bal = Number(l.balance);
            return (
              <div className="erpRow" key={i}>
                <b>{l.date}</b>
                <span>
                  {l.reference}
                  {l.narration ? ' · ' + l.narration : ''}
                </span>
                <span>
                  {Number(l.debit)
                    ? bi('Dr', 'डे') + ' ' + rupees(l.debit)
                    : bi('Cr', 'क्रे') + ' ' + rupees(l.credit)}
                </span>
                <span>
                  {bal >= 0
                    ? rupees(bal) + ' ' + bi('Dr', 'डे')
                    : rupees(-bal) + ' ' + bi('Cr', 'क्रे')}
                </span>
              </div>
            );
          })}
          {!data.lines.length && (
            <p className="erpEmpty">
              {bi('No entries yet.', 'अभी कोई एंट्री नहीं।')}
            </p>
          )}
        </div>
      )}
    </section>
  );
}
