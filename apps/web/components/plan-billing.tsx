'use client';

import './console.css';

import { type BillingView, billingView, membership } from '@mba/contracts';
import { format } from '@mba/money';
import { useLocale, useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';

import { accountRequest } from './account/client';
import { ExpertHelp } from './expert-help';
import { ManualLink } from './manual-link';
import { PAID, receiptNumber } from './plan-document';
import { PlanPause, PlanReminders } from './plan-self-serve';

const money = (paise: number) =>
  format({ currency: 'INR', amountMinor: BigInt(paise) });

const uuid = /^[0-9a-f-]{36}$/i;

/** One shop's plan, payments, this month's usage and the terms its owner agreed to. */
export function PlanBilling({ shop: wanted }: { shop: string }) {
  const t = useTranslations('nej');
  const locale = useLocale();
  const bi = (en: string, hi: string) => (locale === 'hi' ? hi : en);
  const [shops, setShops] = useState<{ id: string; name: string }[]>([]);
  const [shop, setShop] = useState('');
  const [data, setData] = useState<BillingView>();
  const [error, setError] = useState(false);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    let current = true;
    void accountRequest('/api/me/access')
      .then((r) => {
        if (!current) return;
        const list = membership.parse(r).shops;
        const selected = wanted ? list.find((s) => s.id === wanted) : list[0];
        if (!selected || !uuid.test(selected.id)) {
          setError(true);
          return;
        }
        setShops(list.map((s) => ({ id: s.id, name: s.name })));
        setShop(selected.id);
      })
      .catch(() => {
        if (current) setError(true);
      });
    return () => {
      current = false;
    };
  }, [wanted]);

  useEffect(() => {
    if (!shop) return;
    let current = true;
    void accountRequest('/api/me/plan/' + shop)
      .then((r) => {
        if (!current) return;
        const result = billingView.parse(r);
        if (result.shop.id !== shop) {
          setError(true);
          return;
        }
        setData(result);
      })
      .catch(() => {
        if (current) setError(true);
      });
    return () => {
      current = false;
    };
  }, [shop, tick]);
  const date = (iso: string | null) =>
    iso
      ? new Date(iso).toLocaleDateString(locale === 'hi' ? 'hi-IN' : 'en-IN', {
          day: 'numeric',
          month: 'short',
          year: 'numeric',
        })
      : '';

  const statusWord: Record<string, [string, string, string]> = {
    trial: ['Free trial', 'फ्री ट्रायल', 'info'],
    active: ['Active', 'चालू', 'ok'],
    grace: ['Payment due', 'भुगतान बाकी', 'warn'],
    locked: ['Paused', 'रुका हुआ', 'danger'],
  };
  const paymentWord: Record<string, string> = {
    creating: bi('Not paid yet', 'अभी भुगतान नहीं'),
    created: bi('Not paid yet', 'अभी भुगतान नहीं'),
    authenticated: bi('Card or UPI linked', 'कार्ड या UPI जुड़ा'),
    activated: bi('Paid', 'भुगतान हुआ'),
    active: bi('Paid', 'भुगतान हुआ'),
    charged: bi('Paid', 'भुगतान हुआ'),
    paid: bi('Paid', 'भुगतान हुआ'),
    pending: bi('Payment retrying', 'भुगतान दोबारा कोशिश'),
    halted: bi('Payment failed', 'भुगतान असफल'),
    paused: bi('Paused', 'रुका'),
    changing: bi('Changing plan', 'प्लान बदल रहा'),
    cancelled: bi('Cancelled', 'रद्द'),
    completed: bi('Finished', 'पूरा'),
    expired: bi('Link expired', 'लिंक की अवधि खत्म'),
    failed: bi('Failed', 'असफल'),
  };
  const usageWord: Record<string, string> = {
    bills: bi('Bills made at the counter', 'काउंटर पर बने बिल'),
    ai: bi(
      'Bill reader attempts, including tests',
      'बिल पढ़ने के प्रयास, टेस्ट सहित',
    ),
    ai_brief: bi('AI summary attempts', 'AI सारांश के प्रयास'),
    stickers: bi('Purchase stickers queued', 'कतार में डाले गए खरीद स्टिकर'),
    whatsapp: bi('Bills sent on WhatsApp', 'WhatsApp पर भेजे बिल'),
    whatsapp_reply: bi('WhatsApp chat replies', 'WhatsApp चैट जवाब'),
  };

  if (error && !data)
    return (
      <main className="nej standalone planPage">
        <h1>{bi('Plan and billing', 'प्लान और बिलिंग')}</h1>
        <p role="alert">
          {shops.length
            ? bi(
                'This page did not load. Please try again.',
                'यह पेज नहीं खुला। कृपया फिर कोशिश करें।',
              )
            : bi(
                'Open your shop first to see its plan.',
                'प्लान देखने के लिए पहले अपनी दुकान खोलें।',
              )}
        </p>
        <button type="button" onClick={() => location.reload()}>
          {t('retry')}
        </button>
      </main>
    );
  if (!data)
    return (
      <main className="nej standalone planPage">
        <h1>{bi('Plan and billing', 'प्लान और बिलिंग')}</h1>
        <div className="nejSkeleton" />
      </main>
    );

  const s = data.shop;
  const [en, hi, tone] = statusWord[s.status] ?? [s.status, s.status, 'info'];
  const now = new Date();
  const currentPlans = data.subscriptions.filter(
    (x) =>
      x.code !== 'build' &&
      x.accessEnd &&
      new Date(x.accessEnd) > now &&
      !['cancelled', 'failed', 'expired'].includes(x.status),
  );
  const behind =
    data.terms.accepted !== null && data.terms.accepted !== data.terms.current;

  return (
    <main className="nej standalone planPage">
      <a className="planBack" href="/orgs">
        ← {bi('My shops', 'मेरी दुकानें')}
      </a>
      <ManualLink shop={shop} />
      <header className="planHead">
        <div>
          <h1>{bi('Plan and billing', 'प्लान और बिलिंग')}</h1>
          {shops.length > 1 ? (
            <label className="planShopPick">
              <span className="srOnly">{bi('Shop', 'दुकान')}</span>
              <select
                value={shop}
                onChange={(e) => {
                  const next = e.target.value;
                  if (next === shop) return;
                  setData(undefined);
                  setError(false);
                  setShop(next);
                  const url = new URL(window.location.href);
                  url.searchParams.set('shop', next);
                  window.history.replaceState(window.history.state, '', url);
                }}
              >
                {shops.map((x) => (
                  <option key={x.id} value={x.id}>
                    {x.name}
                  </option>
                ))}
              </select>
            </label>
          ) : (
            <p className="planShopName">{s.name}</p>
          )}
        </div>
        <a
          className="button primary"
          href={'/' + locale + '/plans?shop=' + encodeURIComponent(shop)}
        >
          {s.status === 'active'
            ? bi('Change plan', 'प्लान बदलें')
            : bi('Choose a plan', 'प्लान चुनें')}
        </a>
      </header>

      <PlanReminders data={data} date={(iso) => date(iso)} />
      <div className="planGrid">
        <section className="planCard" aria-labelledby="plan-now">
          <h2 id="plan-now">{bi('Your plan now', 'आपका मौजूदा प्लान')}</h2>
          <p className={'planStatus tone-' + tone}>{bi(en, hi)}</p>
          {s.status === 'trial' && (
            <p>
              {bi('Trial ends on ', 'ट्रायल खत्म होगा ')}
              <strong>{date(s.trialEnd)}</strong>
              {bi(` (${s.days} days left).`, ` (${s.days} दिन बाकी)।`)}
            </p>
          )}
          {currentPlans.map((live) => {
            const inPeriod = live.periodEnd && new Date(live.periodEnd) > now;
            return (
              <p key={live.id} className="planPeriod">
                <b>{t(live.code)}</b> · {money(live.amount)}
                <br />
                {inPeriod
                  ? bi('Period ends ', 'अवधि समाप्त ')
                  : bi('Access until ', 'एक्सेस की अंतिम तारीख ')}
                <strong>
                  {date(inPeriod ? live.periodEnd : live.accessEnd)}
                </strong>
                {live.next
                  ? bi(`, then ${t(live.next)}.`, `, फिर ${t(live.next)}।`)
                  : '.'}
              </p>
            );
          })}
          {s.status === 'locked' && (
            <p>
              {bi(
                'Your trial or plan has ended. Choose a plan to switch the tools back on.',
                'आपका ट्रायल या प्लान खत्म हो गया है। आपका डेटा सुरक्षित है; टूल फिर चालू करने के लिए प्लान चुनें।',
              )}
            </p>
          )}
          <div className="nejChips">
            {s.features.length ? (
              s.features.map((f) => <span key={f}>{t(f)}</span>)
            ) : (
              <span>{bi('No tools switched on', 'कोई टूल चालू नहीं')}</span>
            )}
          </div>
        </section>

        <section className="planCard" aria-labelledby="plan-usage">
          <h2 id="plan-usage">{bi('Used this month', 'इस महीने उपयोग')}</h2>
          {data.usage.length ? (
            <dl className="planUsage">
              {data.usage.map((u) => (
                <div key={u.metric}>
                  <dt>{usageWord[u.metric] ?? u.metric}</dt>
                  <dd>{u.units.toLocaleString('en-IN')}</dd>
                </div>
              ))}
            </dl>
          ) : (
            <p>
              {bi('Nothing used yet this month.', 'इस महीने अभी कोई उपयोग नहीं।')}
            </p>
          )}
        </section>

        <section className="planCard planPayments" aria-labelledby="plan-paid">
          <h2 id="plan-paid">{bi('Payments', 'भुगतान')}</h2>
          {!s.owner ? (
            <p>
              {bi(
                'Only the shop owner can see payments.',
                'भुगतान केवल दुकान मालिक देख सकते हैं।',
              )}
            </p>
          ) : data.subscriptions.length || data.setupOrders.length ? (
            <div className="planTableWrap">
              <table>
                <thead>
                  <tr>
                    <th scope="col">{bi('Date', 'तारीख')}</th>
                    <th scope="col">{bi('Plan', 'प्लान')}</th>
                    <th scope="col">{bi('Amount', 'राशि')}</th>
                    <th scope="col">{bi('Status', 'स्थिति')}</th>
                  </tr>
                </thead>
                <tbody>
                  {data.subscriptions.map((x) => (
                    <tr key={x.id}>
                      <td>{date(x.date)}</td>
                      <td>{t(x.code)}</td>
                      <td>{money(x.amount)}</td>
                      <td>
                        {paymentWord[x.status] ?? x.status}
                        {x.method !== 'razorpay' && ` · ${t(x.method)}`}
                        {PAID.has(x.status) && (
                          <a
                            className="planInvoice"
                            href={
                              '/' +
                              locale +
                              '/account/plan/receipt?shop=' +
                              encodeURIComponent(shop) +
                              '&id=' +
                              x.id
                            }
                          >
                            {bi(' · Receipt ', ' · रसीद ')}
                            {receiptNumber(x)}
                          </a>
                        )}
                      </td>
                    </tr>
                  ))}
                  {data.setupOrders.map((o) => (
                    <tr key={o.id}>
                      <td>{date(o.date)}</td>
                      <td>{bi('One-time setup', 'एक बार का सेटअप')}</td>
                      <td>{money(o.amount)}</td>
                      <td>
                        {o.status === 'paid'
                          ? bi('Paid', 'भुगतान हुआ')
                          : o.status === 'cancelled'
                            ? bi('Replaced by a newer quote', 'नए कोटेशन से बदला')
                            : bi('Waiting for payment', 'भुगतान बाकी')}
                        {o.status === 'paid' && (
                          <a
                            className="planInvoice"
                            href={
                              '/' +
                              locale +
                              '/account/plan/receipt?shop=' +
                              encodeURIComponent(shop) +
                              '&id=' +
                              o.id
                            }
                          >
                            {bi(' · Receipt ', ' · रसीद ')}
                            {receiptNumber({ id: o.id, invoice: null })}
                          </a>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p>{bi('No payments yet.', 'अभी कोई भुगतान नहीं।')}</p>
          )}
        </section>

        <section className="planCard" aria-labelledby="plan-terms">
          <h2 id="plan-terms">{bi('Agreement', 'समझौता')}</h2>
          <p>
            {data.terms.accepted
              ? bi(
                  `The shop accepted terms dated ${data.terms.accepted} on ${date(data.terms.at)}.`,
                  `आपने ${date(data.terms.at)} को ${data.terms.accepted} की शर्तें स्वीकार कीं।`,
                )
              : bi(
                  'You agree to the terms when you first pay for a plan.',
                  'पहली बार प्लान का भुगतान करते समय आप शर्तें स्वीकार करते हैं।',
                )}
          </p>
          {behind && (
            <p className="planNote">
              {bi(
                `The terms were updated on ${data.terms.current}. They apply from your next payment.`,
                `शर्तें ${data.terms.current} को बदली गईं। ये आपके अगले भुगतान से लागू होंगी।`,
              )}
            </p>
          )}
          <p className="planLinks">
            {s.owner && (
              <a
                href={
                  '/' +
                  locale +
                  '/account/plan/agreement?shop=' +
                  encodeURIComponent(shop)
                }
              >
                {bi('Print the agreement', 'समझौता प्रिंट करें')}
              </a>
            )}
            <a href="/terms">{bi('Terms of service', 'सेवा की शर्तें')}</a>
            <a href="/privacy">{bi('Privacy policy', 'गोपनीयता नीति')}</a>
            <a href="/refunds">{bi('Refund policy', 'रिफंड नीति')}</a>
          </p>
        </section>
        <PlanPause
          data={data}
          date={(iso) => date(iso)}
          reload={() => setTick((n) => n + 1)}
        />
      </div>
      <ExpertHelp topic="billing" compact />
    </main>
  );
}
