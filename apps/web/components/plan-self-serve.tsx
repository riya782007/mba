'use client';

import { type BillingView, PAUSE_DAYS_PER_YEAR, result } from '@mba/contracts';
import { format } from '@mba/money';
import { useLocale, useTranslations } from 'next-intl';
import { useRef, useState } from 'react';

import { accountRequest, AccountRequestError } from './account/client';

const money = (paise: number) =>
  format({ currency: 'INR', amountMinor: BigInt(paise) });

type Bi = (en: string, hi: string) => string;

/** What each reminder says, in the owner's language. */
function reminderText(
  r: BillingView['reminders'][number],
  bi: Bi,
  date: (iso: string) => string,
  plan: (code: string) => string,
) {
  const when = date(r.date);
  const amount = r.amount ? money(r.amount) : '';
  const name = r.code ? plan(r.code) : '';
  switch (r.kind) {
    case 'trial_ending':
      return bi(
        `Your free trial ends on ${when}. Choose a plan before then so billing and labels don't stop.`,
        `आपका फ्री ट्रायल ${when} को खत्म होगा। उससे पहले प्लान चुनें ताकि बिलिंग और लेबल न रुकें।`,
      );
    case 'trial_ended':
      return bi(
        `Your free trial ended on ${when}. Your data is safe; choose a plan to switch the tools back on.`,
        `आपका फ्री ट्रायल ${when} को खत्म हुआ। आपका डेटा सुरक्षित है; टूल फिर चालू करने के लिए प्लान चुनें।`,
      );
    case 'renewal':
      return bi(
        `${name}: ${amount} will be charged by autopay on ${when}.`,
        `${name}: ${when} को ऑटोपे से ${amount} कटेंगे।`,
      );
    case 'pay_manual':
      return bi(
        `${name}: pay ${amount} before ${when} to keep the tools on.`,
        `${name}: टूल चालू रखने के लिए ${when} से पहले ${amount} जमा करें।`,
      );
    case 'payment_failed':
      return bi(
        `${name}: the last payment of ${amount} failed. Tools stay on until ${when} while it is retried; check your card or UPI mandate.`,
        `${name}: ${amount} का पिछला भुगतान असफल रहा। दोबारा कोशिश के दौरान ${when} तक टूल चालू रहेंगे; अपना कार्ड या UPI मैंडेट जाँचें।`,
      );
    case 'paused':
      return bi(
        `${name} is paused. Nothing is charged; it resumes by itself on ${when}.`,
        `${name} रुका हुआ है। कुछ नहीं कटेगा; ${when} को अपने आप फिर शुरू होगा।`,
      );
    case 'resuming':
      return bi(
        `${name} resumes on ${when}, and autopay starts again then.`,
        `${name} ${when} को फिर शुरू होगा, और तब से ऑटोपे फिर चालू।`,
      );
  }
}

const urgent = new Set(['payment_failed', 'trial_ended', 'pay_manual']);

export function PlanReminders({
  data,
  date,
}: {
  data: BillingView;
  date: (iso: string) => string;
}) {
  const t = useTranslations('nej');
  const hi = useLocale() === 'hi';
  const bi: Bi = (en, h) => (hi ? h : en);
  if (!data.reminders.length) return null;
  return (
    <section className="planReminders" aria-label={bi('Reminders', 'रिमाइंडर')}>
      {data.reminders.map((r) => (
        <p
          key={r.kind + r.date}
          className={
            'planReminder ' + (urgent.has(r.kind) ? 'tone-warn' : 'tone-info')
          }
          role={urgent.has(r.kind) ? 'alert' : undefined}
        >
          {reminderText(r, bi, date, (c) => t(c))}
        </p>
      ))}
    </section>
  );
}

/** Pause an autopay plan for 7–90 days, or resume it early. */
export function PlanPause({
  data,
  date,
  reload,
}: {
  data: BillingView;
  date: (iso: string) => string;
  reload: () => void;
}) {
  const t = useTranslations('nej');
  const hi = useLocale() === 'hi';
  const bi: Bi = (en, h) => (hi ? h : en);
  const [days, setDays] = useState(30);
  const [state, setState] = useState<
    '' | 'busy' | 'done' | 'error' | 'conflict'
  >('');
  const lock = useRef(false);
  if (!data.shop.owner) return null;
  const now = Date.now();
  const autopay = data.subscriptions.find(
    (s) =>
      s.method === 'razorpay' &&
      s.code !== 'build' &&
      s.code !== 'website' &&
      ['activated', 'charged', 'active'].includes(s.status) &&
      !!s.periodEnd &&
      Date.parse(s.periodEnd) > now &&
      !s.next,
  );
  const paused = data.subscriptions.find(
    (s) => s.method === 'razorpay' && s.status === 'paused',
  );
  const left = data.pause.left;
  const max = Math.min(left, PAUSE_DAYS_PER_YEAR);
  async function send(body: Record<string, unknown>) {
    if (lock.current) return;
    lock.current = true;
    setState('busy');
    try {
      result.parse(
        await accountRequest('/api/me/plan-action', 'POST', {
          shop: data.shop.id,
          ...body,
        }),
      );
      setState('done');
      reload();
    } catch (e) {
      setState(
        e instanceof AccountRequestError && e.status === 409
          ? 'conflict'
          : 'error',
      );
    } finally {
      lock.current = false;
    }
  }
  return (
    <section className="planCard" aria-labelledby="plan-pause">
      <h2 id="plan-pause">{bi('Pause or resume', 'रोकें या फिर शुरू करें')}</h2>
      <p>
        {bi(
          `Going away, or a slow season? Pause autopay for 7 to ${PAUSE_DAYS_PER_YEAR} days, up to ${PAUSE_DAYS_PER_YEAR} days a year. Nothing is charged while paused, tools stay on until the end of the period you've paid for, and all your data is kept.`,
          `बाहर जा रहे हैं या सीज़न धीमा है? ऑटोपे 7 से ${PAUSE_DAYS_PER_YEAR} दिन के लिए रोकें, साल में ${PAUSE_DAYS_PER_YEAR} दिन तक। रुकने पर कुछ नहीं कटता, भुगतान की गई अवधि तक टूल चालू रहते हैं और पूरा डेटा सुरक्षित रहता है।`,
        )}
      </p>
      <p className="planNote">
        {bi(
          `Used this year: ${data.pause.used} days · left: ${left} days.`,
          `इस साल इस्तेमाल: ${data.pause.used} दिन · बाकी: ${left} दिन।`,
        )}
      </p>
      {paused ? (
        <>
          <p>
            <b>{t(paused.code)}</b>{' '}
            {data.pause.resumeAt
              ? bi(
                  `is paused and resumes by itself on ${date(data.pause.resumeAt)}.`,
                  `रुका है और ${date(data.pause.resumeAt)} को अपने आप शुरू होगा।`,
                )
              : bi('is paused.', 'रुका है।')}
          </p>
          <button
            type="button"
            className="button primary"
            disabled={state === 'busy' || !paused.version}
            onClick={() =>
              void send({
                action: 'resume',
                id: paused.id,
                version: paused.version,
              })
            }
          >
            {bi('Resume now', 'अभी फिर शुरू करें')}
          </button>
        </>
      ) : autopay && max >= 7 ? (
        <form
          className="planPauseForm"
          onSubmit={(e) => {
            e.preventDefault();
            const until = date(new Date(now + days * 86_400_000).toISOString());
            if (
              !window.confirm(
                bi(
                  `Pause ${t(autopay.code)} for ${days} days? It resumes by itself on ${until}.`,
                  `${t(autopay.code)} को ${days} दिन के लिए रोकें? ${until} को अपने आप फिर शुरू होगा।`,
                ),
              )
            )
              return;
            void send({
              action: 'pause',
              id: autopay.id,
              version: autopay.version,
              days,
            });
          }}
        >
          <label>
            {bi('Pause for', 'इतने दिन रोकें')}
            <select
              value={days}
              onChange={(e) => setDays(Number(e.target.value))}
            >
              {[7, 15, 30, 45, 60, 90]
                .filter((d) => d <= max)
                .map((d) => (
                  <option key={d} value={d}>
                    {bi(`${d} days`, `${d} दिन`)}
                  </option>
                ))}
            </select>
          </label>
          <button
            type="submit"
            className="button"
            disabled={state === 'busy' || !autopay.version}
          >
            {bi('Pause plan', 'प्लान रोकें')}
          </button>
        </form>
      ) : (
        <p>
          {autopay
            ? bi(
                "You've used this year's pause days.",
                'आपने इस साल के रुकने के दिन इस्तेमाल कर लिए हैं।',
              )
            : bi(
                'Pausing is for autopay plans. Plans paid in cash or by bank simply stop at the end of the paid period.',
                'रोकना ऑटोपे प्लान के लिए है। नकद या बैंक से भुगतान वाले प्लान भुगतान की अवधि खत्म होने पर अपने आप रुक जाते हैं।',
              )}
        </p>
      )}
      {state === 'done' && <p role="status">{bi('Done.', 'हो गया।')}</p>}
      {state === 'conflict' && (
        <p role="alert">
          {bi(
            'This plan changed a moment ago. Reload the page and try again.',
            'यह प्लान अभी बदला है। पेज दोबारा खोलकर फिर कोशिश करें।',
          )}
        </p>
      )}
      {state === 'error' && (
        <p role="alert">
          {bi(
            "That didn't go through. Please try again, or ask us on WhatsApp.",
            'यह नहीं हुआ। फिर कोशिश करें या WhatsApp पर हमसे पूछें।',
          )}
        </p>
      )}
    </section>
  );
}
