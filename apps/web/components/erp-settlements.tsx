'use client';

import { useState } from 'react';

import { payoutChecks } from '../lib/trade-review';
import { csv, Table } from './erp-gst';

// Card and UPI payouts. The payment provider pays a store's card and UPI
// takings into the bank a day or two later, less its charge (MDR) and GST on
// it. Enter each payout from the provider's report; the books clear what the
// counter took, book the charge and match the bank line. "Check takings"
// shows, day by day, what the provider has paid against what the counter took.

type Bi = (en: string, hi: string) => string;
type Call = (body: Record<string, unknown>) => Promise<unknown>;
type Site = { id: string; code: string; name?: string; kind?: string };
type Account = {
  id: string;
  code: string;
  name: string;
  isCash?: boolean;
  systemKey?: string | null;
};
type Mode = 'card' | 'upi' | 'wallet';
type Status = 'matched' | 'waiting' | 'not_settled' | 'short' | 'over';
type MatchRow = {
  date: string;
  mode: Mode;
  pos: number;
  settled: number;
  fee: number;
  difference: number;
  status: Status;
};
type Match = {
  from: string;
  to: string;
  rows: MatchRow[];
  summary: {
    pos: number;
    settled: number;
    fee: number;
    due: number;
    matched: number;
    waiting: number;
    notSettled: number;
    short: number;
    over: number;
  };
};
type Payout = {
  id: string;
  siteName: string;
  provider: string;
  reference: string;
  settledOn: string;
  gross: number;
  fee: number;
  feeGst: number;
  net: number;
  mdrBp: number;
  accountName: string;
  cancelledAt: string | null;
  bankMatched: boolean;
};
type Line = {
  date: string;
  mode: Mode;
  gross: string;
  fee: string;
  feeGst: string;
};

const rupees = (p: number) =>
  (p < 0 ? '−₹' : '₹') +
  (Math.abs(p) / 100).toLocaleString('en-IN', { minimumFractionDigits: 2 });
// Rupees as typed ("1,234.50") to paise; NaN when it is not a number.
const paise = (v: string) => {
  const t = v.replace(/[₹,\s]/g, '');
  return /^-?\d+(\.\d{1,2})?$/.test(t) ? Math.round(Number(t) * 100) : NaN;
};
const SELLS = new Set(['store_coco', 'store_fofo', 'shop_in_shop']);
const today = () => new Date().toISOString().slice(0, 10);
const blank = (): Line => ({
  date: '',
  mode: 'card',
  gross: '',
  fee: '0',
  feeGst: '0',
});
const errorCode = (e: unknown) =>
  e && typeof e === 'object' && 'code' in e ? String(e.code) : '';

// Paste from a spreadsheet: date, mode, amount, charge, GST on charge, one row
// per line, separated by commas or tabs. A header row is skipped.
export function parseLines(text: string): Line[] {
  return text
    .split(/\r?\n/)
    .map((r) =>
      r
        .split(/\t|,(?=(?:[^"]*"[^"]*")*[^"]*$)/)
        .map((c) => c.trim().replace(/^"|"$/g, '')),
    )
    .filter((c) => /^\d{4}-\d{2}-\d{2}$/.test(c[0] ?? ''))
    .map(([date = '', mode = '', gross = '', fee = '0', feeGst = '0']) => ({
      date,
      mode: (['card', 'upi', 'wallet'].includes(mode.toLowerCase())
        ? mode.toLowerCase()
        : 'card') as Mode,
      gross,
      fee: fee || '0',
      feeGst: feeGst || '0',
    }));
}

export function SettlementsCard({
  bi,
  sites,
  accounts,
  call,
}: {
  bi: Bi;
  sites: Site[];
  accounts: Account[];
  call: Call;
}) {
  const stores = sites.filter((s) => s.kind && SELLS.has(s.kind));
  const banks = accounts.filter((a) => a.isCash && a.systemKey !== 'CASH');
  const [site, setSite] = useState(stores[0]?.id ?? ''),
    [lag, setLag] = useState(3),
    [match, setMatch] = useState<Match>(),
    [list, setList] = useState<Payout[]>(),
    [form, setForm] = useState({
      provider: '',
      reference: '',
      settledOn: today(),
      account: '',
      feeTax: 'igst',
    }),
    [lines, setLines] = useState<Line[]>([blank()]),
    [paste, setPaste] = useState(''),
    [cancel, setCancel] = useState<{ id: string; reason: string }>(),
    [msg, say] = useState(''),
    [busy, wait] = useState(false);
  const MODE: Record<Mode, string> = {
    card: bi('Card', 'कार्ड'),
    upi: 'UPI',
    wallet: bi('Wallet', 'वॉलेट'),
  };
  const STATUS: Record<Status, string> = {
    matched: bi('Paid in full', 'पूरा मिला'),
    waiting: bi('Not paid yet', 'अभी नहीं मिला'),
    not_settled: bi('Overdue', 'देर हो गई'),
    short: bi('Paid less', 'कम मिला'),
    over: bi('Paid more', 'ज़्यादा मिला'),
  };
  const PROBLEM: Record<string, string> = {
    SETTLEMENT_ALREADY_SAVED: bi(
      'This payout reference is already entered.',
      'यह पेआउट रेफ़रेंस पहले से दर्ज है।',
    ),
    SETTLED_BEFORE_SALE: bi(
      'A line is dated after the payout date.',
      'कोई लाइन पेआउट की तारीख के बाद की है।',
    ),
    SETTLEMENT_NOT_POSITIVE: bi(
      'Charges are more than the amount paid.',
      'चार्ज, मिली रकम से ज़्यादा हैं।',
    ),
    SETTLEMENT_MATCHED_TO_BANK: bi(
      'This payout is matched to a bank line. Unmatch it in bank reconciliation first.',
      'यह पेआउट बैंक लाइन से मिलाया गया है। पहले बैंक मिलान में उसे हटाएँ।',
    ),
    FINANCE_NOT_SET_UP: bi('Switch on the books first.', 'पहले खाते चालू करें।'),
    FINANCE_PERIOD_LOCKED: bi(
      'The books are locked for that date.',
      'उस तारीख के खाते लॉक हैं।',
    ),
    NOT_A_BANK_ACCOUNT: bi('Choose a bank account.', 'बैंक खाता चुनें।'),
  };
  const problem = (e: unknown, fallback: string) =>
    say(PROBLEM[errorCode(e)] ?? fallback);

  const load = async () => {
    if (!site) return;
    wait(true);
    say('');
    try {
      setMatch(
        (await call({
          action: 'settlementMatch',
          site,
          lagDays: lag,
        })) as Match,
      );
      setList(
        (
          (await call({ action: 'settlements', site })) as {
            settlements: Payout[];
          }
        ).settlements,
      );
    } catch (e) {
      problem(e, bi('Could not load payouts', 'पेआउट नहीं खुले'));
    } finally {
      wait(false);
    }
  };

  const amounts = lines.map((l) => ({
    date: l.date,
    mode: l.mode,
    gross: paise(l.gross),
    fee: paise(l.fee || '0'),
    feeGst: paise(l.feeGst || '0'),
  }));
  const valid =
    amounts.length > 0 &&
    amounts.every(
      (l) =>
        /^\d{4}-\d{2}-\d{2}$/.test(l.date) &&
        Number.isFinite(l.gross) &&
        Number.isFinite(l.fee) &&
        l.fee >= 0 &&
        Number.isFinite(l.feeGst) &&
        l.feeGst >= 0,
    );
  const total = valid
    ? amounts.reduce((n, l) => n + l.gross - l.fee - l.feeGst, 0)
    : NaN;

  const save = async () => {
    wait(true);
    say('');
    try {
      const r = (await call({
        action: 'settlementSave',
        site,
        provider: form.provider.trim(),
        reference: form.reference.trim(),
        settledOn: form.settledOn,
        feeTax: form.feeTax,
        ...(form.account ? { account: form.account } : {}),
        lines: amounts,
      })) as { net: number; mdrBp: number; gstLooksOff: boolean };
      setLines([blank()]);
      setPaste('');
      setForm((f) => ({ ...f, reference: '' }));
      await load();
      say(
        bi(
          `Saved: ${rupees(r.net)} to the bank, charge ${(r.mdrBp / 100).toFixed(2)}%.`,
          `सहेजा: बैंक में ${rupees(r.net)}, चार्ज ${(r.mdrBp / 100).toFixed(2)}%।`,
        ) +
          (r.gstLooksOff
            ? ' ' +
              bi(
                'GST on the charge is not 18%; check the report.',
                'चार्ज पर GST 18% नहीं है; रिपोर्ट जाँचें।',
              )
            : ''),
      );
    } catch (e) {
      problem(e, bi('Could not save the payout', 'पेआउट नहीं सहेजा'));
    } finally {
      wait(false);
    }
  };

  const cancelNow = async () => {
    if (!cancel) return;
    wait(true);
    try {
      await call({
        action: 'settlementCancel',
        settlement: cancel.id,
        reason: cancel.reason.trim(),
      });
      setCancel(undefined);
      await load();
      say(bi('Payout cancelled', 'पेआउट रद्द हुआ'));
    } catch (e) {
      problem(e, bi('Could not cancel the payout', 'पेआउट रद्द नहीं हुआ'));
    } finally {
      wait(false);
    }
  };

  const set = (i: number, k: keyof Line, v: string) =>
    setLines((ls) => ls.map((l, j) => (j === i ? { ...l, [k]: v } : l)));
  const s = match?.summary;
  const review = payoutChecks(match?.rows ?? [], list ?? []);
  return (
    <section className="nejCard erpImport" aria-busy={busy}>
      <h3>{bi('Card and UPI payouts', 'कार्ड और UPI पेआउट')}</h3>
      <p>
        {bi(
          'Your payment provider pays card and UPI takings into the bank a day or two later, less its charge. Enter each payout from its report to see what is still due and to match the bank line.',
          'पेमेंट प्रोवाइडर कार्ड और UPI की बिक्री एक-दो दिन बाद, अपना चार्ज काटकर बैंक में देता है। हर पेआउट उसकी रिपोर्ट से दर्ज करें, ताकि बकाया दिखे और बैंक लाइन मिल सके।',
        )}
      </p>
      <label>
        <span>{bi('Store', 'स्टोर')}</span>
        <select value={site} onChange={(e) => setSite(e.target.value)}>
          {stores.map((x) => (
            <option key={x.id} value={x.id}>
              {x.code} · {x.name}
            </option>
          ))}
        </select>
      </label>
      <label>
        <span>
          {bi(
            'Provider usually pays within (days)',
            'प्रोवाइडर आमतौर पर इतने दिन में देता है',
          )}
        </span>
        <input
          type="number"
          min={0}
          max={30}
          value={lag}
          onChange={(e) =>
            setLag(Math.max(0, Math.min(30, Number(e.target.value) || 0)))
          }
        />
      </label>
      <div className="erpImportActions">
        <button
          type="button"
          className="primary"
          disabled={busy || !site}
          onClick={() => void load()}
        >
          {bi('Check takings', 'बिक्री जाँचें')}
        </button>
      </div>
      <p role="status" aria-live="polite">
        {msg}
      </p>
      {(review.exceptions.length > 0 || review.checks.length > 0) && (
        <details className="tradeHelp">
          <summary>
            {bi('Review payout exceptions', 'पेआउट की जाँच')} ·{' '}
            {review.exceptions.length} {bi('days / modes', 'दिन / माध्यम')} ·{' '}
            {review.checks.length} {bi('payouts', 'पेआउट')}
          </summary>
          {review.exceptions.map((r) => (
            <p key={r.date + r.mode}>
              <b>
                {r.date} · {MODE[r.mode as Mode]}
              </b>{' '}
              · {STATUS[r.status as Status]} · {rupees(Math.abs(r.difference))}{' '}
              ·{' '}
              {r.status === 'over'
                ? bi(
                    'Compare provider dates and duplicate batches.',
                    'तारीख और दोहरी बैच जाँचें।',
                  )
                : bi(
                    'Check the gross settlement before fees, then the bank credit.',
                    'पहले शुल्क से पूर्व राशि, फिर बैंक जमा जाँचें।',
                  )}
            </p>
          ))}
          {review.checks.map((p, i) => (
            <p key={i}>
              <b>
                {p.provider} · {p.reference}
              </b>{' '}
              · {rupees(p.net)} ·{' '}
              {p.issue === 'bank'
                ? bi(
                    'Match the net credit on the statement.',
                    'स्टेटमेंट में शुद्ध जमा मिलाएँ।',
                  )
                : p.issue === 'reference'
                  ? bi(
                      'Repeated provider reference. Compare batches.',
                      'दोहराया रेफ़रेंस। बैच मिलाएँ।',
                    )
                  : bi(
                      'Recheck gross less fee and GST.',
                      'सकल राशि से शुल्क और GST घटाकर जाँचें।',
                    )}
            </p>
          ))}
        </details>
      )}
      {match && s && (
        <>
          <dl className="erpImportSummary">
            <div>
              <dt>{bi('Counter took', 'काउंटर पर मिला')}</dt>
              <dd>{rupees(s.pos)}</dd>
            </div>
            <div>
              <dt>{bi('Still due', 'बकाया')}</dt>
              <dd>{rupees(s.due)}</dd>
            </div>
            <div>
              <dt>{bi('Charges', 'चार्ज')}</dt>
              <dd>{rupees(s.fee)}</dd>
            </div>
            <div>
              <dt>{STATUS.not_settled}</dt>
              <dd>{s.notSettled}</dd>
            </div>
          </dl>
          <Table
            label={bi('Takings against payouts', 'बिक्री बनाम पेआउट')}
            head={[
              bi('Day', 'दिन'),
              bi('Mode', 'तरीका'),
              bi('Counter took', 'काउंटर पर मिला'),
              bi('Provider paid', 'प्रोवाइडर ने दिया'),
              bi('Charge', 'चार्ज'),
              bi('Difference', 'अंतर'),
              bi('Status', 'स्थिति'),
            ]}
            rows={match.rows.map((r) => [
              r.date,
              MODE[r.mode],
              rupees(r.pos),
              rupees(r.settled),
              rupees(r.fee),
              rupees(r.difference),
              STATUS[r.status],
            ])}
            empty={bi(
              'No card or UPI takings in the last 30 days.',
              'पिछले 30 दिन में कोई कार्ड या UPI बिक्री नहीं।',
            )}
          />
          {match.rows.length > 0 && (
            <button
              type="button"
              onClick={() =>
                csv(
                  'card-upi-payouts.csv',
                  [
                    'Day',
                    'Mode',
                    'Counter took',
                    'Provider paid',
                    'Charge',
                    'Difference',
                    'Status',
                  ],
                  match.rows.map((r) => [
                    r.date,
                    r.mode,
                    r.pos / 100,
                    r.settled / 100,
                    r.fee / 100,
                    r.difference / 100,
                    r.status,
                  ]),
                )
              }
            >
              {bi('Download CSV', 'CSV डाउनलोड करें')}
            </button>
          )}
        </>
      )}

      <details>
        <summary>{bi('Enter a payout', 'पेआउट दर्ज करें')}</summary>
        <label>
          <span>{bi('Provider', 'प्रोवाइडर')}</span>
          <input
            maxLength={40}
            placeholder="Pine Labs, Razorpay, HDFC POS…"
            value={form.provider}
            onChange={(e) =>
              setForm((f) => ({ ...f, provider: e.target.value }))
            }
          />
        </label>
        <label>
          <span>{bi('Payout reference (UTR)', 'पेआउट रेफ़रेंस (UTR)')}</span>
          <input
            maxLength={40}
            value={form.reference}
            onChange={(e) =>
              setForm((f) => ({ ...f, reference: e.target.value }))
            }
          />
        </label>
        <label>
          <span>{bi('Paid into the bank on', 'बैंक में आया')}</span>
          <input
            type="date"
            value={form.settledOn}
            onChange={(e) =>
              setForm((f) => ({ ...f, settledOn: e.target.value }))
            }
          />
        </label>
        <label>
          <span>{bi('Bank account', 'बैंक खाता')}</span>
          <select
            value={form.account}
            onChange={(e) =>
              setForm((f) => ({ ...f, account: e.target.value }))
            }
          >
            <option value="">{bi('Main bank account', 'मुख्य बैंक खाता')}</option>
            {banks.map((a) => (
              <option key={a.id} value={a.id}>
                {a.code} · {a.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          <span>{bi('GST on the charge', 'चार्ज पर GST')}</span>
          <select
            value={form.feeTax}
            onChange={(e) => setForm((f) => ({ ...f, feeTax: e.target.value }))}
          >
            <option value="igst">IGST</option>
            <option value="cgst_sgst">CGST + SGST</option>
          </select>
        </label>
        <label>
          <span>
            {bi(
              'Paste from the report: date, mode, amount, charge, GST (one day per row)',
              'रिपोर्ट से पेस्ट करें: तारीख, तरीका, रकम, चार्ज, GST (हर पंक्ति एक दिन)',
            )}
          </span>
          <textarea
            rows={3}
            value={paste}
            placeholder="2026-12-19,card,12500.00,187.50,33.75"
            onChange={(e) => {
              setPaste(e.target.value);
              const got = parseLines(e.target.value);
              if (got.length) setLines(got);
            }}
          />
        </label>
        {lines.map((l, i) => (
          <fieldset key={i} className="payLine">
            <legend>{bi(`Day ${i + 1}`, `दिन ${i + 1}`)}</legend>
            <label>
              <span>{bi('Sales day', 'बिक्री का दिन')}</span>
              <input
                type="date"
                value={l.date}
                onChange={(e) => set(i, 'date', e.target.value)}
              />
            </label>
            <label>
              <span>{bi('Mode', 'तरीका')}</span>
              <select
                value={l.mode}
                onChange={(e) => set(i, 'mode', e.target.value)}
              >
                {(Object.keys(MODE) as Mode[]).map((m) => (
                  <option key={m} value={m}>
                    {MODE[m]}
                  </option>
                ))}
              </select>
            </label>
            {(['gross', 'fee', 'feeGst'] as const).map((k) => (
              <label key={k}>
                <span>
                  {
                    {
                      gross: bi('Amount (₹)', 'रकम (₹)'),
                      fee: bi('Charge (₹)', 'चार्ज (₹)'),
                      feeGst: bi('GST on charge (₹)', 'चार्ज पर GST (₹)'),
                    }[k]
                  }
                </span>
                <input
                  inputMode="decimal"
                  value={l[k]}
                  onChange={(e) => set(i, k, e.target.value)}
                />
              </label>
            ))}
            {lines.length > 1 && (
              <button
                type="button"
                onClick={() => setLines((ls) => ls.filter((_, j) => j !== i))}
              >
                {bi(`Remove day ${i + 1}`, `दिन ${i + 1} हटाएँ`)}
              </button>
            )}
          </fieldset>
        ))}
        <div className="erpImportActions">
          <button
            type="button"
            onClick={() => setLines((ls) => [...ls, blank()])}
          >
            {bi('Add a day', 'एक दिन जोड़ें')}
          </button>
          <button
            type="button"
            className="primary"
            disabled={
              busy ||
              !site ||
              !valid ||
              !(total > 0) ||
              form.provider.trim().length < 2 ||
              !form.reference.trim()
            }
            onClick={() => void save()}
          >
            {Number.isFinite(total) && total > 0
              ? bi(
                  `Save payout of ${rupees(total)}`,
                  `${rupees(total)} का पेआउट सहेजें`,
                )
              : bi('Save payout', 'पेआउट सहेजें')}
          </button>
        </div>
      </details>

      {list && (
        <Table
          label={bi('Payouts entered', 'दर्ज पेआउट')}
          head={[
            bi('Paid on', 'तारीख'),
            bi('Provider', 'प्रोवाइडर'),
            bi('Reference', 'रेफ़रेंस'),
            bi('To bank', 'बैंक में'),
            bi('Charge', 'चार्ज'),
            bi('Bank line', 'बैंक लाइन'),
            bi('Action', 'कार्रवाई'),
          ]}
          rows={list.map((p) => [
            p.settledOn,
            p.provider,
            p.reference,
            rupees(p.net),
            `${rupees(p.fee + p.feeGst)} (${(p.mdrBp / 100).toFixed(2)}%)`,
            p.cancelledAt
              ? bi('Cancelled', 'रद्द')
              : p.bankMatched
                ? bi('Matched', 'मिला')
                : bi('Not matched yet', 'अभी नहीं मिला'),
            p.cancelledAt ? (
              ''
            ) : cancel?.id === p.id ? (
              <span key={p.id}>
                <input
                  aria-label={bi('Reason for cancelling', 'रद्द करने का कारण')}
                  maxLength={200}
                  value={cancel.reason}
                  onChange={(e) =>
                    setCancel({ id: p.id, reason: e.target.value })
                  }
                />
                <button
                  type="button"
                  disabled={busy || cancel.reason.trim().length < 3}
                  onClick={() => void cancelNow()}
                >
                  {bi('Confirm cancel', 'रद्द पक्का करें')}
                </button>
              </span>
            ) : (
              <button
                key={p.id}
                type="button"
                onClick={() => setCancel({ id: p.id, reason: '' })}
              >
                {bi('Cancel', 'रद्द करें')}
              </button>
            ),
          ])}
          empty={bi('No payouts entered yet.', 'अभी कोई पेआउट दर्ज नहीं।')}
        />
      )}
    </section>
  );
}
