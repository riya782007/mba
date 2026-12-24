'use client';

import { useCallback, useEffect, useState } from 'react';

// Payment links on a GST invoice: a Razorpay link made with the shop's own
// keys from Connections. The shop shares the link with its customer; a
// check books the receipt once Razorpay says it is paid.

type Bi = (en: string, hi: string) => string;
type Call = (body: Record<string, unknown>) => Promise<unknown>;
type Account = {
  id: string;
  code: string;
  name: string;
  isCash: boolean;
  systemKey?: string | null;
};
type Link = {
  id: string;
  url: string;
  amount: number;
  status: 'created' | 'paid' | 'cancelled' | 'expired';
  receiptNo: string | null;
  createdAt: string;
};

const rupees = (p: number) =>
  '₹' +
  (Number(p) / 100).toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });

const codeOf = (e: unknown) =>
  e && typeof e === 'object' && 'code' in e ? String(e.code) : 'SAVE_FAILED';

export function linkProblem(bi: Bi, code: string) {
  const t: Record<string, string> = {
    RAZORPAY_NOT_CONNECTED: bi(
      'Connect Razorpay first, on Setup › Stores & warehouses › Connections.',
      'पहले Razorpay जोड़ें: सेटअप › स्टोर और गोदाम › कनेक्शन।',
    ),
    RAZORPAY_KEYS_REFUSED: bi(
      'Razorpay refused the saved keys. Check them under Connections.',
      'Razorpay ने सहेजी कुंजियाँ नहीं मानीं। कनेक्शन में जाँचें।',
    ),
    RAZORPAY_UNREACHABLE: bi(
      "Razorpay didn't answer. Try again in a minute.",
      'Razorpay ने जवाब नहीं दिया। एक मिनट बाद फिर कोशिश करें।',
    ),
    RAZORPAY_REFUSED: bi(
      'Razorpay turned the request down. Check the account in Razorpay.',
      'Razorpay ने अनुरोध नहीं माना। Razorpay में खाता जाँचें।',
    ),
    NOT_A_BANK_ACCOUNT: bi(
      'Pick the bank account that Razorpay pays into, not cash.',
      'वह बैंक खाता चुनें जिसमें Razorpay पैसे भेजता है, कैश नहीं।',
    ),
    MORE_THAN_INVOICE: bi(
      "A link can't ask for more than the invoice total.",
      'लिंक इनवॉइस की कुल राशि से ज़्यादा नहीं माँग सकता।',
    ),
    AMOUNT_TOO_SMALL: bi(
      'Razorpay needs at least ₹1.',
      'Razorpay को कम से कम ₹1 चाहिए।',
    ),
    LINK_ALREADY_OPEN: bi(
      'This invoice already has an open link. Cancel it to make a new one.',
      'इस इनवॉइस का एक लिंक पहले से खुला है। नया बनाने के लिए उसे रद्द करें।',
    ),
    FINANCE_NOT_SET_UP: bi(
      'Set up the books first, so the receipt can be posted.',
      'पहले खाते सेट करें, ताकि प्राप्ति दर्ज हो सके।',
    ),
  };
  return t[code] ?? bi('Something went wrong.', 'कुछ गलत हुआ।');
}

function statusText(bi: Bi, l: Link) {
  switch (l.status) {
    case 'paid':
      return bi(
        `Paid, receipt ${l.receiptNo ?? ''}`,
        `भुगतान हुआ, प्राप्ति ${l.receiptNo ?? ''}`,
      );
    case 'cancelled':
      return bi('Cancelled', 'रद्द');
    case 'expired':
      return bi('Expired', 'समय खत्म');
    default:
      return bi('Waiting for payment', 'भुगतान का इंतज़ार');
  }
}

export function PaymentLinks({
  bi,
  call,
  invoice,
  accounts,
  close,
}: {
  bi: Bi;
  call: Call;
  invoice: { id: string; docNo: string; total: number };
  accounts: Account[];
  close: () => void;
}) {
  const [links, setLinks] = useState<Link[]>([]);
  const [msg, say] = useState('');
  const [busy, setBusy] = useState(false);
  const banks = accounts.filter((a) => a.isCash && a.systemKey !== 'CASH');
  const load = useCallback(async () => {
    try {
      setLinks(
        (
          (await call({ action: 'paymentLinks', invoice: invoice.id })) as {
            links: Link[];
          }
        ).links,
      );
    } catch {
      /* shown by the shell */
    }
  }, [call, invoice.id]);
  useEffect(() => {
    void load();
  }, [load]);
  const act = async (body: Record<string, unknown>, done: string) => {
    setBusy(true);
    try {
      const r = (await call(body)) as { status?: string; receiptNo?: string };
      say(
        r.status === 'paid'
          ? bi(
              `Paid. Receipt ${r.receiptNo ?? ''} is in the books.`,
              `भुगतान हुआ। प्राप्ति ${r.receiptNo ?? ''} खातों में दर्ज।`,
            )
          : r.status === 'created' && body.action === 'paymentLinkCheck'
            ? bi('Not paid yet.', 'अभी भुगतान नहीं हुआ।')
            : done,
      );
      await load();
    } catch (e) {
      say(linkProblem(bi, codeOf(e)));
    } finally {
      setBusy(false);
    }
  };
  const open = links.find((l) => l.status === 'created');
  return (
    <section
      className="nejCard"
      aria-label={bi(
        `Payment link for ${invoice.docNo}`,
        `${invoice.docNo} का भुगतान लिंक`,
      )}
    >
      <h3>
        {bi('Payment link for', 'भुगतान लिंक,')} {invoice.docNo}
      </h3>
      <p>
        {bi(
          'The customer pays into your own Razorpay account. Share the link yourself; Razorpay sends nothing.',
          'ग्राहक आपके अपने Razorpay खाते में भुगतान करता है। लिंक खुद भेजें; Razorpay कुछ नहीं भेजता।',
        )}
      </p>
      {links.map((l) => (
        <div className="erpRow" key={l.id}>
          <b>{rupees(l.amount)}</b>
          <span>{statusText(bi, l)}</span>
          {l.status === 'created' && (
            <span>
              <input
                readOnly
                value={l.url}
                aria-label={bi('Link', 'लिंक')}
                onFocus={(e) => e.currentTarget.select()}
              />
              <button
                type="button"
                onClick={() =>
                  void navigator.clipboard
                    ?.writeText(l.url)
                    .then(() => say(bi('Link copied.', 'लिंक कॉपी हुआ।')))
                    .catch(() => undefined)
                }
              >
                {bi('Copy link', 'लिंक कॉपी करें')}
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() =>
                  void act({ action: 'paymentLinkCheck', id: l.id }, '')
                }
              >
                {bi('Check payment', 'भुगतान जाँचें')}
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() =>
                  window.confirm(
                    bi(
                      'Cancel this link? The customer can no longer pay with it.',
                      'यह लिंक रद्द करें? ग्राहक इससे भुगतान नहीं कर पाएगा।',
                    ),
                  ) &&
                  void act(
                    { action: 'paymentLinkCancel', id: l.id },
                    bi('Link cancelled.', 'लिंक रद्द हुआ।'),
                  )
                }
              >
                {bi('Cancel link', 'लिंक रद्द करें')}
              </button>
            </span>
          )}
        </div>
      ))}
      {!open && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const f = new FormData(e.currentTarget);
            const amount = Math.round(Number(f.get('amount') || 0) * 100);
            void act(
              {
                action: 'paymentLink',
                invoice: invoice.id,
                account: String(f.get('account')),
                ...(amount && amount !== Number(invoice.total)
                  ? { amount }
                  : {}),
              },
              bi(
                'Link made. Copy it and send it to the customer.',
                'लिंक बना। कॉपी करके ग्राहक को भेजें।',
              ),
            );
          }}
        >
          <label>
            {bi('Paid into', 'किस खाते में')}
            <select name="account" required defaultValue={banks[0]?.id}>
              {banks.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.code} · {a.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            {bi('Amount (₹)', 'राशि (₹)')}
            <input
              name="amount"
              type="number"
              min={1}
              step="0.01"
              max={Number(invoice.total) / 100}
              defaultValue={Number(invoice.total) / 100}
              required
            />
          </label>
          <button className="primary" disabled={busy || !banks.length}>
            {bi('Make payment link', 'भुगतान लिंक बनाएँ')}
          </button>
        </form>
      )}
      {msg && <p role="status">{msg}</p>}
      <button type="button" onClick={close}>
        {bi('Close', 'बंद करें')}
      </button>
    </section>
  );
}
