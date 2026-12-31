'use client';

import './console.css';

import {
  type BillingView,
  billingView,
  PAUSE_DAYS_PER_YEAR,
} from '@mba/contracts';
import { format } from '@mba/money';
import { useLocale, useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';

import { accountRequest } from './account/client';

const money = (paise: number) =>
  format({ currency: 'INR', amountMinor: BigInt(paise) });
const uuid = /^[0-9a-f-]{36}$/i;
/** Statuses that mean money was received. */
export const PAID = new Set([
  'activated',
  'charged',
  'active',
  'paid',
  'paused',
]);

/** The receipt or tax-invoice number for one payment. */
export function receiptNumber(x: { id: string; invoice: string | null }) {
  return x.invoice ?? 'NV-' + x.id.replace(/-/g, '').slice(-10).toUpperCase();
}

/** A printable receipt for one payment, or the shop's agreement summary. */
export function PlanDocument({
  kind,
  shop,
  payment,
}: {
  kind: 'receipt' | 'agreement';
  shop: string;
  payment?: string;
}) {
  const t = useTranslations('nej');
  const locale = useLocale();
  const bi = (en: string, hi: string) => (locale === 'hi' ? hi : en);
  const [data, setData] = useState<BillingView>();
  const [error, setError] = useState(false);
  useEffect(() => {
    if (!uuid.test(shop)) {
      setError(true);
      return;
    }
    let live = true;
    void accountRequest('/api/me/plan/' + shop)
      .then((r) => {
        if (live) setData(billingView.parse(r));
      })
      .catch(() => {
        if (live) setError(true);
      });
    return () => {
      live = false;
    };
  }, [shop]);
  const date = (iso: string | null) =>
    iso
      ? new Date(iso).toLocaleDateString(locale === 'hi' ? 'hi-IN' : 'en-IN', {
          day: 'numeric',
          month: 'long',
          year: 'numeric',
        })
      : '';
  const back = '/' + locale + '/account/plan?shop=' + encodeURIComponent(shop);
  if (error)
    return (
      <main className="nej standalone planDoc">
        <p role="alert">
          {bi(
            'This page did not load. Only the shop owner can open receipts and the agreement.',
            'यह पेज नहीं खुला। रसीद और समझौता केवल दुकान मालिक खोल सकते हैं।',
          )}
        </p>
        <a href={back}>← {bi('Plan and billing', 'प्लान और बिलिंग')}</a>
      </main>
    );
  if (!data)
    return (
      <main className="nej standalone planDoc">
        <div className="nejSkeleton" />
      </main>
    );
  const seller = data.seller;
  const buyer = data.buyer;
  const toolbar = (
    <nav className="planDocBar" aria-label={bi('Page actions', 'पेज विकल्प')}>
      <a href={back}>← {bi('Plan and billing', 'प्लान और बिलिंग')}</a>
      <button
        type="button"
        className="button primary"
        onClick={() => window.print()}
      >
        {bi('Print or save as PDF', 'प्रिंट करें या PDF सहेजें')}
      </button>
    </nav>
  );
  const parties = seller && buyer && (
    <div className="planDocParties">
      <div>
        <h2>{bi('From', 'जारीकर्ता')}</h2>
        <p>
          <b>{seller.name}</b>
          <br />
          {seller.address}
          <br />
          {seller.gstin
            ? 'GSTIN ' + seller.gstin
            : bi('Not registered for GST', 'GST में पंजीकृत नहीं') +
              (seller.udyam
                ? ' · Udyam ' + seller.udyam
                : seller.pan
                  ? ' · PAN ' + seller.pan
                  : '')}
          <br />
          {seller.phone} · {seller.email}
        </p>
      </div>
      <div>
        <h2>{bi('To', 'प्राप्तकर्ता')}</h2>
        <p>
          <b>{buyer.name}</b>
          {buyer.address && (
            <>
              <br />
              {buyer.address}
            </>
          )}
          {buyer.gstin && (
            <>
              <br />
              GSTIN {buyer.gstin}
            </>
          )}
        </p>
      </div>
    </div>
  );

  if (kind === 'receipt') {
    const setup = data.setupOrders.find(
      (o) => o.id === payment && o.status === 'paid',
    );
    const x = setup
      ? {
          id: setup.id,
          code: 'build' as const,
          status: 'paid',
          method: 'razorpay',
          amount: setup.amount,
          periodEnd: null,
          invoice: null,
          date: setup.date,
        }
      : data.subscriptions.find((s) => s.id === payment);
    if (!x || !PAID.has(x.status))
      return (
        <main className="nej standalone planDoc">
          {toolbar}
          <p role="alert">
            {bi(
              'No paid payment with this number for this shop.',
              'इस दुकान के लिए इस नंबर का कोई भुगतान नहीं मिला।',
            )}
          </p>
        </main>
      );
    const taxed = !!seller?.gstin;
    const taxable = taxed ? Math.round(x.amount / 1.18) : x.amount;
    const gst = x.amount - taxable;
    const sameState =
      !!seller?.gstin &&
      !!buyer?.gstin &&
      seller.gstin.slice(0, 2) === buyer.gstin.slice(0, 2);
    return (
      <main className="nej standalone planDoc">
        {toolbar}
        <article className="planDocPaper">
          <header>
            <h1>
              {taxed
                ? bi('Tax invoice', 'टैक्स इनवॉइस')
                : bi('Payment receipt', 'भुगतान रसीद')}
            </h1>
            <p>
              {bi('No. ', 'संख्या ')}
              <b>{receiptNumber(x)}</b> · {date(x.date)}
            </p>
          </header>
          {parties}
          <table>
            <thead>
              <tr>
                <th scope="col">{bi('Description', 'विवरण')}</th>
                <th scope="col" className="num">
                  {bi('Amount', 'राशि')}
                </th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td>
                  {setup ? (
                    <>
                      {bi('Newvora one-time setup', 'Newvora एक बार का सेटअप')}
                      <ul className="planDocLines">
                        {setup.lines.map((l) => (
                          <li key={l.id}>
                            {bi(l.en, l.hi)}
                            {l.units > 1 ? ' × ' + l.units : ''} · ₹
                            {l.inr.toLocaleString('en-IN')}
                          </li>
                        ))}
                      </ul>
                    </>
                  ) : x.code === 'build' ? (
                    bi(
                      'Newvora website setup (one-time)',
                      'Newvora वेबसाइट सेटअप (एक बार)',
                    )
                  ) : (
                    bi(
                      `Newvora ${t(x.code)}, monthly subscription`,
                      `Newvora ${t(x.code)}, मासिक सदस्यता`,
                    )
                  )}
                  {x.periodEnd && x.code !== 'build' && (
                    <>
                      <br />
                      <small>
                        {bi('Paid period ends ', 'भुगतान अवधि समाप्त ')}
                        {date(x.periodEnd)}
                      </small>
                    </>
                  )}
                </td>
                <td className="num">{money(taxable)}</td>
              </tr>
              {taxed &&
                (sameState ? (
                  <>
                    <tr>
                      <td colSpan={1}>CGST 9%</td>
                      <td className="num">{money(Math.floor(gst / 2))}</td>
                    </tr>
                    <tr>
                      <td colSpan={1}>SGST 9%</td>
                      <td className="num">
                        {money(gst - Math.floor(gst / 2))}
                      </td>
                    </tr>
                  </>
                ) : (
                  <tr>
                    <td colSpan={1}>IGST 18%</td>
                    <td className="num">{money(gst)}</td>
                  </tr>
                ))}
            </tbody>
            <tfoot>
              <tr>
                <th scope="row">{bi('Total paid', 'कुल भुगतान')}</th>
                <td className="num">
                  <b>{money(x.amount)}</b>
                </td>
              </tr>
            </tfoot>
          </table>
          <p className="planNote">
            {x.method === 'razorpay'
              ? bi('Paid online through Razorpay.', 'Razorpay से ऑनलाइन भुगतान।')
              : bi(`Paid by ${t(x.method)}.`, `${t(x.method)} से भुगतान।`)}{' '}
            {!taxed &&
              bi(
                'Newvora is not registered for GST, so no GST is charged.',
                'Newvora GST में पंजीकृत नहीं है, इसलिए कोई GST नहीं लिया गया।',
              )}
          </p>
        </article>
      </main>
    );
  }

  const plan = data.subscriptions.find(
    (s) => s.code !== 'build' && s.code !== 'website' && PAID.has(s.status),
  );
  return (
    <main className="nej standalone planDoc">
      {toolbar}
      <article className="planDocPaper">
        <header>
          <h1>{bi('Subscription agreement', 'सदस्यता समझौता')}</h1>
          <p>
            {data.terms.accepted
              ? bi(
                  `Terms dated ${data.terms.accepted}, accepted on ${date(data.terms.at)} by the shop owner.`,
                  `${data.terms.accepted} की शर्तें, दुकान मालिक ने ${date(data.terms.at)} को स्वीकार कीं।`,
                )
              : bi(
                  'Not accepted yet. The owner accepts these terms when first paying for a plan.',
                  'अभी स्वीकार नहीं। पहली बार प्लान का भुगतान करते समय मालिक ये शर्तें स्वीकार करते हैं।',
                )}
          </p>
        </header>
        {parties}
        <h2>{bi('What was agreed', 'क्या तय हुआ')}</h2>
        <dl className="planDocTerms">
          <dt>{bi('Plan', 'प्लान')}</dt>
          <dd>
            {plan
              ? `${t(plan.code)} · ${money(plan.amount)}${bi('/month', '/माह')}`
              : bi(
                  'No paid plan yet (free trial).',
                  'अभी कोई भुगतान वाला प्लान नहीं (फ्री ट्रायल)।',
                )}
          </dd>
          <dt>{bi('Billing', 'बिलिंग')}</dt>
          <dd>
            {bi(
              'Monthly in advance by Razorpay autopay, or by cash or bank transfer recorded by Newvora. The price shown before paying is the price charged.',
              'हर महीने पहले से, Razorpay ऑटोपे से, या Newvora द्वारा दर्ज नकद या बैंक ट्रांसफ़र से। भुगतान से पहले दिखी कीमत ही ली जाती है।',
            )}
          </dd>
          <dt>{bi('Free trial and support', 'फ्री ट्रायल और मदद')}</dt>
          <dd>
            {bi(
              '14 days of every plan tool after the shop is set up, with free setup help. Optional setup work is quoted item by item before it starts.',
              'दुकान सेटअप के बाद हर प्लान टूल 14 दिन मुफ़्त, मुफ़्त सेटअप मदद के साथ। अतिरिक्त सेटअप काम की कीमत शुरू होने से पहले हर आइटम के हिसाब से बताई जाती है।',
            )}
          </dd>
          <dt>{bi('Reminders', 'रिमाइंडर')}</dt>
          <dd>
            {bi(
              'Shown in Plan and billing before the trial ends, before each autopay charge, before a cash or bank plan runs out and when a payment fails. A failed payment keeps tools on for 7 more days while it is retried.',
              'प्लान और बिलिंग में दिखते हैं: ट्रायल खत्म होने से पहले, हर ऑटोपे से पहले, नकद या बैंक प्लान खत्म होने से पहले और भुगतान असफल होने पर। असफल भुगतान पर दोबारा कोशिश के दौरान 7 दिन और टूल चालू रहते हैं।',
            )}
          </dd>
          <dt>{bi('Pause and resume', 'रोकना और फिर शुरू करना')}</dt>
          <dd>
            {bi(
              `The owner can pause autopay for 7 to ${PAUSE_DAYS_PER_YEAR} days, up to ${PAUSE_DAYS_PER_YEAR} days in any 12 months. Nothing is charged while paused, data is kept, and the plan resumes by itself on the chosen date or earlier on Resume.`,
              `मालिक ऑटोपे 7 से ${PAUSE_DAYS_PER_YEAR} दिन तक रोक सकते हैं, किसी भी 12 महीनों में ${PAUSE_DAYS_PER_YEAR} दिन तक। रुकने पर कुछ नहीं कटता, डेटा सुरक्षित रहता है, और प्लान चुनी तारीख को अपने आप या 'फिर शुरू करें' दबाने पर पहले शुरू होता है।`,
            )}
          </dd>
          <dt>{bi('Cancelling', 'रद्द करना')}</dt>
          <dd>
            {bi(
              'Cancel any time; tools stay on until the end of the paid period. Refunds follow the Refund policy.',
              'कभी भी रद्द करें; भुगतान की अवधि खत्म होने तक टूल चालू रहते हैं। रिफंड, रिफंड नीति के अनुसार।',
            )}
          </dd>
          <dt>{bi('Your data', 'आपका डेटा')}</dt>
          <dd>
            {bi(
              "Each shop is a separate account; only people the owner adds can see it. The shop's data belongs to the shop, and a copy is given on request.",
              'हर दुकान अलग खाता है; केवल मालिक द्वारा जोड़े गए लोग इसे देख सकते हैं। दुकान का डेटा दुकान का है, और माँगने पर उसकी कॉपी दी जाती है।',
            )}
          </dd>
        </dl>
        <p className="planNote">
          {bi(
            'This is a summary. The full Terms of service, Privacy policy and Refund policy apply: ',
            'यह सारांश है। पूरी सेवा की शर्तें, गोपनीयता नीति और रिफंड नीति लागू होती हैं: ',
          )}
          <a href="/terms">/terms</a> · <a href="/privacy">/privacy</a> ·{' '}
          <a href="/refunds">/refunds</a>
        </p>
      </article>
    </main>
  );
}
