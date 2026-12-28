'use client';

import { type ReactNode, useCallback, useEffect, useState } from 'react';

import { Table } from './erp-gst';

// ERP E8 books: bank reconciliation (statement upload, auto and manual
// matching, booking charges), debit notes for goods sent back to vendors, and
// year-end closing.

type Bi = (en: string, hi: string) => string;
type Call = (body: Record<string, unknown>) => Promise<unknown>;
type Named = { id: string; code: string; name?: string };
type Account = {
  id: string;
  code: string;
  name: string;
  isCash: boolean;
  systemKey: string | null;
  kind: string;
};
type Line = {
  id: string;
  date: string;
  amount: number;
  ref?: string | null;
  description?: string;
  narration?: string;
};
type Brs = {
  asOf: string;
  bookBalance: number;
  bankBalance: number;
  notInBank: Line[];
  notInBooks: Line[];
};
type Bill = {
  id: string;
  docNo: string;
  date: string;
  vendorNo: string;
  vendor: string;
  total: number;
  returned: number;
};
type BillLine = {
  id: string;
  sku: string;
  qty: number;
  rate: number;
  returned: number;
};

const r = (p: number) =>
  (p < 0 ? '−₹' : '₹') +
  (Math.abs(p) / 100).toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
const today = () => new Date().toISOString().slice(0, 10);
const errText = (e: unknown) =>
  e && typeof e === 'object' && 'code' in e ? String(e.code) : 'SAVE_FAILED';
const LOCKED = new Set([
  'INVENTORY',
  'GOODS_IN_TRANSIT',
  'GRNI',
  'ACCOUNTS_PAYABLE',
  'CUSTOMER_RECEIVABLE',
  'WIP_AT_JOBBER',
  'RETAINED_EARNINGS',
]);

function L({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label>
      <span>{label}</span>
      {children}
    </label>
  );
}

// Bank statement CSV: date, description, reference, and either amount (+ in,
// − out) or separate withdrawal/deposit columns. Dates as dd/mm/yyyy or ISO.
export function parseStatement(text: string) {
  const rows = text
    .trim()
    .split(/\r?\n/)
    .map((l) =>
      l
        .split(/,(?=(?:[^"]*"[^"]*")*[^"]*$)/)
        .map((c) => c.trim().replace(/^"|"$/g, '')),
    );
  const head = (rows.shift() ?? []).map((h) => h.toLowerCase());
  const col = (...names: string[]) =>
    head.findIndex((h) => names.some((n) => h.includes(n)));
  const d = col('date'),
    desc = col('description', 'narration', 'particular', 'details'),
    ref = col('ref', 'cheque', 'chq', 'utr'),
    amt = col('amount'),
    out = col('withdrawal', 'debit'),
    inn = col('deposit', 'credit');
  const money = (v?: string) =>
    Math.round(Number((v ?? '').replace(/[₹,\s]/g, '') || 0) * 100);
  const iso = (v: string) => {
    const m = v.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/);
    return m
      ? `${m[3]}-${m[2]?.padStart(2, '0')}-${m[1]?.padStart(2, '0')}`
      : v.slice(0, 10);
  };
  return rows
    .map((c) => ({
      date: iso(c[d] ?? ''),
      description: (c[desc] ?? '').slice(0, 200) || '—',
      ...(ref >= 0 && c[ref] ? { reference: c[ref]?.slice(0, 60) } : {}),
      amount: amt >= 0 ? money(c[amt]) : money(c[inn]) - money(c[out]),
    }))
    .filter((x) => /^\d{4}-\d{2}-\d{2}$/.test(x.date) && x.amount !== 0);
}

export function BooksTab({
  bi,
  units,
  accounts,
  role,
  call,
}: {
  bi: Bi;
  units: Named[];
  accounts: Account[];
  role: string;
  call: Call;
}) {
  const banks = accounts.filter((a) => a.isCash && a.systemKey !== 'CASH');
  // The user can open this tab while finance setup is still loading accounts.
  const [selectedBank, setBank] = useState<string>();
  const bank = selectedBank ?? banks[0]?.id ?? '';
  const [asOf, setAsOf] = useState(today());
  const [rec, setRec] = useState<Brs | null>(null);
  const [against, setAgainst] = useState<Record<string, string>>({});
  const [msg, say] = useState('');
  const [bills, setBills] = useState<Bill[]>([]);
  const [bill, setBill] = useState<Bill | null>(null);
  const [lines, setLines] = useState<BillLine[]>([]);
  const [back, setBack] = useState<Record<string, string>>({});
  const unit = units[0]?.id ?? '';
  const run = async (body: Record<string, unknown>, ok: string) => {
    try {
      const res = (await call(body)) as Record<string, unknown>;
      say(ok + (res.docNo ? ' · ' + String(res.docNo) : ''));
      return res;
    } catch (e) {
      say(errText(e));
      return null;
    }
  };
  const loadRec = useCallback(async () => {
    if (!bank) return;
    try {
      setRec((await call({ action: 'brs', account: bank, asOf })) as Brs);
    } catch (e) {
      say(errText(e));
    }
  }, [bank, asOf, call]);
  useEffect(() => {
    void loadRec();
  }, [loadRec]);
  useEffect(() => {
    call({ action: 'purchaseBills' })
      .then((x) => setBills((x as { bills: Bill[] }).bills))
      .catch(() => setBills([]));
  }, [call]);
  const booking = accounts.filter(
    (a) => !a.isCash && !(a.systemKey && LOCKED.has(a.systemKey)),
  );

  return (
    <div className="nejGrid">
      {msg && (
        <p role="status" className="booksMsg">
          {msg}
        </p>
      )}
      <section className="nejCard">
        <h3>{bi('Bank reconciliation', 'बैंक मिलान')}</h3>
        {!banks.length && (
          <p className="erpEmpty">
            {bi('Switch on finance first.', 'पहले फ़ाइनेंस चालू करें।')}
          </p>
        )}
        <div className="erpFilters">
          <L label={bi('Bank account', 'बैंक खाता')}>
            <select value={bank} onChange={(e) => setBank(e.target.value)}>
              {banks.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.code} · {a.name}
                </option>
              ))}
            </select>
          </L>
          <L label={bi('As on', 'तारीख तक')}>
            <input
              type="date"
              value={asOf}
              onChange={(e) => setAsOf(e.target.value)}
            />
          </L>
        </div>
        <label>
          <span>
            {bi(
              'Bank statement (CSV: date, description, amount or withdrawal/deposit, reference)',
              'बैंक स्टेटमेंट (CSV: तारीख, विवरण, राशि या निकासी/जमा, संदर्भ)',
            )}
          </span>
          <input
            type="file"
            accept=".csv,text/csv"
            disabled={!bank}
            onChange={async (e) => {
              const f = e.target.files?.[0];
              if (!f) return;
              const parsed = parseStatement(await f.text());
              if (!parsed.length) return say('NO_LINES_FOUND');
              const res = await run(
                { action: 'bankImport', account: bank, lines: parsed },
                bi('Statement imported', 'स्टेटमेंट आयात हुआ'),
              );
              if (res) {
                await run(
                  { action: 'bankAutoMatch', account: bank },
                  bi(
                    `Imported ${String(res.added)} lines; matched automatically`,
                    `${String(res.added)} लाइनें आयात; अपने आप मिलान`,
                  ),
                );
                await loadRec();
              }
            }}
          />
        </label>
        {rec && (
          <>
            <dl className="posTotals">
              <dt>{bi('Balance as per books', 'किताबों के अनुसार शेष')}</dt>
              <dd>{r(rec.bookBalance)}</dd>
              <dt>
                {bi('In books, not yet in bank', 'किताबों में, बैंक में अभी नहीं')}
              </dt>
              <dd>
                {r(-rec.notInBank.reduce((a, x) => a + Number(x.amount), 0))}
              </dd>
              <dt>
                {bi('In bank, not yet in books', 'बैंक में, किताबों में अभी नहीं')}
              </dt>
              <dd>
                {r(rec.notInBooks.reduce((a, x) => a + Number(x.amount), 0))}
              </dd>
              <dt className="posDue">
                {bi('Balance as per bank', 'बैंक के अनुसार शेष')}
              </dt>
              <dd className="posDue">{r(rec.bankBalance)}</dd>
            </dl>
            <h4>{bi('On the statement only', 'केवल स्टेटमेंट में')}</h4>
            {!rec.notInBooks.length && (
              <p className="erpEmpty">
                {bi(
                  'Everything on the statement is in the books.',
                  'स्टेटमेंट की हर लाइन किताबों में है।',
                )}
              </p>
            )}
            {rec.notInBooks.map((x) => {
              const twins = rec.notInBank.filter(
                (b) => Number(b.amount) === Number(x.amount),
              );
              return (
                <div className="posLine posBank" key={x.id}>
                  <b>
                    {x.description}
                    <small>
                      {x.date} {x.ref ?? ''}
                    </small>
                  </b>
                  <span>{r(Number(x.amount))}</span>
                  {twins.length ? (
                    <select
                      aria-label={bi(
                        'Match with a book entry',
                        'किताब की प्रविष्टि से मिलाएँ',
                      )}
                      value=""
                      onChange={(e) =>
                        void run(
                          {
                            action: 'bankMatch',
                            bankLine: x.id,
                            journalLine: e.target.value,
                          },
                          bi('Matched', 'मिलान हुआ'),
                        ).then(loadRec)
                      }
                    >
                      <option value="">{bi('Match with…', 'मिलाएँ…')}</option>
                      {twins.map((t) => (
                        <option key={t.id} value={t.id}>
                          {t.date} · {t.ref} · {t.narration}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <select
                      aria-label={bi('Book to account', 'किस खाते में दर्ज करें')}
                      value={against[x.id] ?? ''}
                      onChange={(e) =>
                        setAgainst((a) => ({ ...a, [x.id]: e.target.value }))
                      }
                    >
                      <option value="">{bi('Book to…', 'दर्ज करें…')}</option>
                      {booking.map((a) => (
                        <option key={a.id} value={a.id}>
                          {a.code} · {a.name}
                        </option>
                      ))}
                    </select>
                  )}
                  {!twins.length && (
                    <button
                      type="button"
                      disabled={!against[x.id] || !unit}
                      onClick={() =>
                        void run(
                          {
                            action: 'bankBook',
                            bankLine: x.id,
                            unit,
                            against: against[x.id],
                          },
                          bi('Booked and matched', 'दर्ज और मिलान'),
                        ).then(loadRec)
                      }
                    >
                      {bi('Book', 'दर्ज करें')}
                    </button>
                  )}
                </div>
              );
            })}
            <h4>{bi('In the books only', 'केवल किताबों में')}</h4>
            <Table
              head={[
                bi('Date', 'तारीख'),
                bi('Reference', 'संदर्भ'),
                bi('Narration', 'विवरण'),
                bi('Amount', 'राशि'),
              ]}
              rows={rec.notInBank.map((x) => [
                x.date,
                x.ref ?? '',
                x.narration ?? '',
                r(Number(x.amount)),
              ])}
              empty={bi('Nothing pending.', 'कुछ बाकी नहीं।')}
            />
          </>
        )}
      </section>

      <section className="nejCard">
        <h3>
          {bi(
            'Goods back to a vendor (debit note)',
            'वेंडर को माल वापसी (डेबिट नोट)',
          )}
        </h3>
        <L label={bi('Vendor bill', 'वेंडर बिल')}>
          <select
            value={bill?.id ?? ''}
            onChange={async (e) => {
              const b = bills.find((x) => x.id === e.target.value) ?? null;
              setBill(b);
              setBack({});
              setLines(
                b
                  ? (
                      (await call({ action: 'billLines', invoice: b.id })) as {
                        lines: BillLine[];
                      }
                    ).lines
                  : [],
              );
            }}
          >
            <option value="">{bi('Choose a bill…', 'बिल चुनें…')}</option>
            {bills.map((b) => (
              <option key={b.id} value={b.id}>
                {b.docNo} · {b.vendor} · {b.vendorNo} · {r(Number(b.total))}
              </option>
            ))}
          </select>
        </L>
        {lines.map((l) => {
          const left = (Number(l.qty) - Number(l.returned)) / 1000;
          return (
            <div className="posLine" key={l.id}>
              <b>
                {l.sku}
                <small>
                  {bi('billed at', 'बिल दर')} {r(Number(l.rate))} ·{' '}
                  {bi('can return', 'वापसी योग्य')} {left}
                </small>
              </b>
              <input
                aria-label={bi('Pieces back', 'वापस पीस')}
                type="number"
                min={0}
                max={left}
                step="0.001"
                value={back[l.id] ?? ''}
                disabled={!left}
                onChange={(e) =>
                  setBack((v) => ({ ...v, [l.id]: e.target.value }))
                }
              />
              <span />
              <span />
            </div>
          );
        })}
        {bill && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const f = new FormData(e.currentTarget);
              void run(
                {
                  action: 'purchaseReturn',
                  invoice: bill.id,
                  date: String(f.get('date')),
                  reason: String(f.get('reason')).trim(),
                  lines: lines
                    .filter((l) => Number(back[l.id] || 0) > 0)
                    .map((l) => ({
                      line: l.id,
                      qty: Math.round(Number(back[l.id]) * 1000),
                    })),
                },
                bi('Debit note made', 'डेबिट नोट बना'),
              ).then((res) => res && (setBill(null), setLines([])));
            }}
          >
            <L label={bi('Reason', 'कारण')}>
              <input name="reason" required minLength={2} maxLength={120} />
            </L>
            <L label={bi('Date', 'तारीख')}>
              <input name="date" type="date" defaultValue={today()} required />
            </L>
            <button
              className="primary"
              disabled={!Object.values(back).some((v) => Number(v) > 0)}
            >
              {bi('Make debit note', 'डेबिट नोट बनाएँ')}
            </button>
          </form>
        )}
      </section>

      {role === 'owner' && (
        <form
          className="nejCard"
          onSubmit={(e) => {
            e.preventDefault();
            const f = new FormData(e.currentTarget);
            void run(
              {
                action: 'yearClose',
                unit: String(f.get('unit')),
                fiscalYear: String(f.get('fy')),
              },
              bi('Year closed and locked', 'वर्ष बंद और लॉक'),
            );
          }}
        >
          <h3>{bi('Close the financial year', 'वित्त वर्ष बंद करें')}</h3>
          <p>
            {bi(
              "Moves the year's profit or loss to retained earnings and locks the year for accounts and stock. This cannot be undone here.",
              'वर्ष का लाभ या हानि रिटेन्ड अर्निंग में जाता है और वर्ष खातों व स्टॉक के लिए लॉक हो जाता है। इसे यहाँ वापस नहीं किया जा सकता।',
            )}
          </p>
          <L label={bi('Legal entity', 'कानूनी इकाई')}>
            <select name="unit">
              {units.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.code}
                </option>
              ))}
            </select>
          </L>
          <L label={bi('Financial year', 'वित्त वर्ष')}>
            <input
              name="fy"
              required
              pattern="20[0-9]{2}-[0-9]{2}"
              placeholder="2026-27"
            />
          </L>
          <button className="primary">{bi('Close year', 'वर्ष बंद करें')}</button>
        </form>
      )}
    </div>
  );
}
