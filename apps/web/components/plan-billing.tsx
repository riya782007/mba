'use client';

import './console.css';

import { type BillingView, billingView, membership } from '@mba/contracts';
import { format } from '@mba/money';
import { useLocale, useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';

import { accountRequest } from './account/client';
import { ExpertHelp } from './expert-help';

const money = (paise: number) =>
  format({ currency: 'INR', amountMinor: BigInt(paise) });

const uuid = /^[0-9a-f-]{36}$/i;

/** One shop's plan, payments, this month's usage and the terms its owner agreed to. */
export function PlanBilling({ shop: wanted }: { shop: string }) {
  const t = useTranslations('nej');
  const locale = useLocale();
  const bi = (en: string, hi: string) => (locale === 'hi' ? hi : en);
  const [shops, setShops] = useState<{ id: string; name: string }[]>([]);
  const [shop, setShop] = useState(uuid.test(wanted) ? wanted : '');
  const [data, setData] = useState<BillingView>();
  const [error, setError] = useState(false);

  useEffect(() => {
    void accountRequest('/api/me/access')
      .then((r) => {
        const list = membership.parse(r).shops;
        setShops(list.map((s) => ({ id: s.id, name: s.name })));
        setShop((current) =>
          current && list.some((s) => s.id === current)
            ? current
            : (list[0]?.id ?? ''),
        );
        if (!list.length) setError(true);
      })
      .catch(() => setError(true));
  }, []);

  useEffect(() => {
    if (!shop) return;
    setData(undefined);
    setError(false);
    void accountRequest('/api/me/plan/' + shop)
      .then((r) => setData(billingView.parse(r)))
      .catch(() => setError(true));
  }, [shop]);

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
    ai: bi('Bill photos read by AI', 'AI से पढ़ी गई बिल फोटो'),
    ai_brief: bi('AI daily summaries', 'AI दैनिक सारांश'),
    stickers: bi('Stickers printed', 'छपे स्टिकर'),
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
  const live = data.subscriptions.find(
    (x) =>
      x.code !== 'build' &&
      x.accessEnd &&
      new Date(x.accessEnd) > new Date() &&
      !['cancelled', 'failed', 'expired'].includes(x.status),
  );
  const behind =
    data.terms.accepted !== null && data.terms.accepted !== data.terms.current;

  return (
    <main className="nej standalone planPage">
      <header className="planHead">
        <div>
          <h1>{bi('Plan and billing', 'प्लान और बिलिंग')}</h1>
          {shops.length > 1 ? (
            <label className="planShopPick">
              <span className="srOnly">{bi('Shop', 'दुकान')}</span>
              <select value={shop} onChange={(e) => setShop(e.target.value)}>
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
        <a className="button primary" href="/plans">
          {s.status === 'active'
            ? bi('Change plan', 'प्लान बदलें')
            : bi('Choose a plan', 'प्लान चुनें')}
        </a>
      </header>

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
          {live && (
            <p>
              {t(live.code)} · {money(live.amount)}
              {live.code === 'build' ? '' : bi(' a month', ' प्रति माह')}
              <br />
              {s.status === 'grace'
                ? bi('Access stays on until ', 'सुविधा चालू रहेगी ')
                : bi('Renews on ', 'नवीनीकरण ')}
              <strong>
                {date(s.status === 'grace' ? live.accessEnd : live.periodEnd)}
              </strong>
              {live.next
                ? bi(`, then ${t(live.next)}.`, `, फिर ${t(live.next)}।`)
                : '.'}
            </p>
          )}
          {s.status === 'locked' && (
            <p>
              {bi(
                'Your trial or plan has ended. Your data is safe; choose a plan to switch the tools back on.',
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
          ) : data.subscriptions.length ? (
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
                        {x.invoice && (
                          <span className="planInvoice">
                            {bi(' · Receipt ', ' · रसीद ')}
                            {x.invoice}
                          </span>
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
                  `You agreed to the terms dated ${data.terms.accepted} on ${date(data.terms.at)}.`,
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
            <a href="/terms">{bi('Terms of service', 'सेवा की शर्तें')}</a>
            <a href="/privacy">{bi('Privacy policy', 'गोपनीयता नीति')}</a>
            <a href="/refunds">{bi('Refund policy', 'रिफंड नीति')}</a>
          </p>
        </section>
      </div>
      <ExpertHelp topic="billing" compact />
    </main>
  );
}
