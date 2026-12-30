'use client';

import {
  SETUP_BASE,
  SETUP_ITEMS,
  SETUP_MAX_INR,
  SETUP_MIN_INR,
  setupQuote,
} from '@mba/contracts';
import { useLocale } from 'next-intl';
import { useState } from 'react';

import { NEWVORA_CONTACT } from './trader-model';

const inr = (n: number) => '₹' + n.toLocaleString('en-IN');
const GROUPS = [
  ['shop', 'Shop and counter', 'दुकान और काउंटर'],
  ['website', 'Website', 'वेबसाइट'],
  ['connections', 'Your other accounts', 'आपके दूसरे अकाउंट'],
] as const;

/** One-time setup fee, built from what the shop asks for. */
export function SetupEstimator({
  shopName,
  websiteInr,
}: {
  shopName?: string;
  /** The live website build price, so both screens quote the same. */
  websiteInr?: number;
}) {
  const hi = useLocale() === 'hi';
  const bi = (en: string, h: string) => (hi ? h : en);
  const [picked, setPicked] = useState<Record<string, number>>({});
  const prices = websiteInr ? { website: websiteInr } : {};
  const q = setupQuote(picked, prices);
  const set = (id: string, n: number) =>
    setPicked((p) => {
      const next = { ...p, [id]: n };
      // Only one stock import size can be chosen.
      if (id === 'stock_small' && n) next.stock_large = 0;
      if (id === 'stock_large' && n) next.stock_small = 0;
      return next;
    });
  const message =
    `Hi Newvora, setup quote${shopName ? ' for ' + shopName : ''}:\n` +
    q.lines
      .map(
        (l) => `• ${l.en}${l.units > 1 ? ' × ' + l.units : ''}: ${inr(l.inr)}`,
      )
      .join('\n') +
    `\nTotal: ${q.needsExpert ? 'over ' + inr(SETUP_MAX_INR) + ', please price it with me' : inr(q.totalInr)}`;
  const digits = NEWVORA_CONTACT.phoneHref.replace(/\D/g, '');
  return (
    <section className="setupEstimator" aria-labelledby="setup-heading">
      <div className="setupHead">
        <span>{bi('One-time setup, optional', 'एक बार का सेटअप, वैकल्पिक')}</span>
        <h2 id="setup-heading">
          {bi('Work out your setup fee', 'अपनी सेटअप फ़ीस निकालें')}
        </h2>
        <p>
          {bi(
            `Every shop starts with ${inr(SETUP_BASE.inr)} onboarding. Tick only what you want us to do; each item has a fixed price, so the fee comes to between ${inr(SETUP_MIN_INR)} and ${inr(SETUP_MAX_INR)}. The 14-day free trial and basic setup help are free either way.`,
            `हर दुकान ${inr(SETUP_BASE.inr)} ऑनबोर्डिंग से शुरू होती है। सिर्फ़ वही चुनें जो आप हमसे करवाना चाहते हैं; हर आइटम की तय कीमत है, इसलिए फ़ीस ${inr(SETUP_MIN_INR)} से ${inr(SETUP_MAX_INR)} के बीच आती है। 14 दिन का फ्री ट्रायल और बुनियादी सेटअप मदद हर हाल में मुफ़्त है।`,
          )}
        </p>
      </div>
      <div className="setupBody">
        <div className="setupItems">
          <p className="setupBase">
            <b>{bi(SETUP_BASE.en, SETUP_BASE.hi)}</b> · {inr(SETUP_BASE.inr)}
            <br />
            <small>{bi(SETUP_BASE.detailEn, SETUP_BASE.detailHi)}</small>
          </p>
          {GROUPS.map(([g, en, h]) => (
            <fieldset key={g}>
              <legend>{bi(en, h)}</legend>
              {SETUP_ITEMS.filter((i) => i.group === g).map((i) => {
                const n = picked[i.id] ?? 0;
                const unit =
                  (prices as Record<string, number>)[i.id] ?? i.unitInr;
                return (
                  <div key={i.id} className="setupItem">
                    {i.max === 1 ? (
                      <label>
                        <input
                          type="checkbox"
                          checked={n > 0}
                          onChange={(e) => set(i.id, e.target.checked ? 1 : 0)}
                        />
                        <span>
                          <b>{bi(i.en, i.hi)}</b> · {inr(unit)}
                          <small>{bi(i.detailEn, i.detailHi)}</small>
                        </span>
                      </label>
                    ) : (
                      <label>
                        <select
                          aria-label={bi(i.en, i.hi)}
                          value={n}
                          onChange={(e) => set(i.id, Number(e.target.value))}
                        >
                          {Array.from({ length: i.max + 1 }, (_, k) => (
                            <option key={k} value={k}>
                              {k}
                            </option>
                          ))}
                        </select>
                        <span>
                          <b>{bi(i.en, i.hi)}</b> · {inr(unit)}{' '}
                          {bi('each', 'हर एक')}
                          <small>{bi(i.detailEn, i.detailHi)}</small>
                        </span>
                      </label>
                    )}
                  </div>
                );
              })}
            </fieldset>
          ))}
        </div>
        <aside className="setupTotal" aria-live="polite">
          <h3>{bi('Your setup fee', 'आपकी सेटअप फ़ीस')}</h3>
          <ul>
            {q.lines.map((l) => (
              <li key={l.id}>
                <span>
                  {bi(l.en, l.hi)}
                  {l.units > 1 ? ' × ' + l.units : ''}
                </span>
                <b>{inr(l.inr)}</b>
              </li>
            ))}
          </ul>
          <p className="setupSum">
            {q.needsExpert ? (
              bi(
                `This is more than ${inr(SETUP_MAX_INR)} of work. An expert will plan it with you and agree a price before anything starts.`,
                `यह ${inr(SETUP_MAX_INR)} से ज़्यादा का काम है। एक एक्सपर्ट आपके साथ योजना बनाएगा और कुछ शुरू करने से पहले कीमत तय करेगा।`,
              )
            ) : (
              <>
                {bi('Total', 'कुल')} <b>{inr(q.totalInr)}</b>
                <small>
                  {bi(
                    ' one-time · no GST added (Newvora is not GST-registered)',
                    ' एक बार · कोई GST नहीं (Newvora GST में पंजीकृत नहीं)',
                  )}
                </small>
              </>
            )}
          </p>
          <p>
            <small>
              {bi(
                'Items marked "your" need your own account with that company; we set it up, they approve it. Nothing is charged until you agree the quote.',
                '"आपका" वाले आइटम के लिए उस कंपनी में आपका अपना अकाउंट चाहिए; हम सेटअप करते हैं, वे मंज़ूरी देते हैं। कोटेशन मानने से पहले कुछ नहीं लिया जाता।',
              )}
            </small>
          </p>
          <a
            className="button primary"
            href={
              'https://wa.me/' + digits + '?text=' + encodeURIComponent(message)
            }
            target="_blank"
            rel="noreferrer"
          >
            {bi(
              'Send this to an expert on WhatsApp',
              'यह WhatsApp पर एक्सपर्ट को भेजें',
            )}
          </a>
          <a
            href={
              'mailto:' +
              NEWVORA_CONTACT.email +
              '?subject=' +
              encodeURIComponent(
                'Setup quote' + (shopName ? ' · ' + shopName : ''),
              ) +
              '&body=' +
              encodeURIComponent(message)
            }
          >
            {bi('Or email it', 'या ईमेल करें')} · {NEWVORA_CONTACT.email}
          </a>
          <a
            href={NEWVORA_CONTACT.bookingHref}
            target="_blank"
            rel="noreferrer"
          >
            {bi('Book a free 30-minute call', '30 मिनट की मुफ़्त कॉल बुक करें')} ↗
          </a>
        </aside>
      </div>
    </section>
  );
}
