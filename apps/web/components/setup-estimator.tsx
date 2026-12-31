'use client';

import {
  result,
  SETUP_BASE,
  SETUP_ITEMS,
  SETUP_MAX_INR,
  SETUP_MIN_INR,
  setupQuote,
  TERMS_VERSION,
} from '@mba/contracts';
import { useLocale } from 'next-intl';
import { useRef, useState } from 'react';

import { accountRequest, AccountRequestError } from './account/client';
import { NEWVORA_CONTACT } from './trader-model';

const inr = (n: number) => '₹' + n.toLocaleString('en-IN');
const GROUPS = [
  ['shop', 'Shop and counter', 'दुकान और काउंटर'],
  ['website', 'Website', 'वेबसाइट'],
  ['connections', 'Your other accounts', 'आपके दूसरे अकाउंट'],
] as const;

/** One-time setup fee, built from what the shop asks for. */
export function SetupEstimator({
  shopId,
  owner = false,
  shopName,
  websiteInr,
  blocked = false,
  chargeGst = false,
  onBusy,
  websiteOrdered = false,
}: {
  blocked?: boolean;
  chargeGst?: boolean;
  onBusy?: (busy: boolean) => void;
  websiteOrdered?: boolean;
  /** With the owner's shop, the fee can be paid here by Razorpay. */
  shopId?: string;
  owner?: boolean;
  shopName?: string;
  /** The live website build price, so both screens quote the same. */
  websiteInr?: number;
}) {
  const hi = useLocale() === 'hi';
  const bi = (en: string, h: string) => (hi ? h : en);
  const [picked, setPicked] = useState<Record<string, number>>({});
  const [agreed, setAgreed] = useState(false);
  const [pay, setPay] = useState<'' | 'busy' | 'stale' | 'error'>('');
  const lock = useRef(false);
  async function checkout() {
    if (
      !shopId ||
      !owner ||
      !agreed ||
      blocked ||
      lock.current ||
      pay === 'busy' ||
      q.needsExpert
    )
      return;
    onBusy?.(true);
    lock.current = true;
    setPay('busy');
    try {
      const r = result.parse(
        await accountRequest('/api/me/setup-checkout', 'POST', {
          shop: shopId,
          picked: Object.fromEntries(
            Object.entries(picked).filter(([, n]) => n > 0),
          ),
          total: q.totalInr,
          terms: TERMS_VERSION,
        }),
      );
      if (r.url) window.location.assign(r.url);
      else setPay('error');
    } catch (e) {
      setPay(
        e instanceof AccountRequestError && e.status === 409
          ? 'stale'
          : 'error',
      );
    }
    lock.current = false;
    onBusy?.(false);
  }
  const prices = websiteInr ? { website: websiteInr } : {};
  const q = setupQuote(picked, prices);
  // setupQuote is in whole rupees. Use the tax treatment of the live shop quote.
  const payable = chargeGst ? (q.totalInr * 118) / 100 : q.totalInr;
  const set = (id: string, n: number) => {
    if (blocked || pay === 'busy') return;
    setAgreed(false);
    setPay('');
    setPicked((p) => {
      const next = { ...p, [id]: n };
      // Only one stock import size can be chosen.
      if (id === 'stock_small' && n) next.stock_large = 0;
      if (id === 'stock_large' && n) next.stock_small = 0;
      return next;
    });
  };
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
            `Basic help and the trial are free. Optional expert setup starts at ${inr(SETUP_MIN_INR)}. Above ${inr(SETUP_MAX_INR)}, ask for a quote.`,
            `ट्रायल और बुनियादी सहायता मुफ़्त हैं। वैकल्पिक विशेषज्ञ सेटअप ${inr(SETUP_MIN_INR)} से शुरू होता है। ${inr(SETUP_MAX_INR)} से ज़्यादा के लिए कोटेशन लें।`,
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
            <fieldset key={g} disabled={blocked || pay === 'busy'}>
              <legend>{bi(en, h)}</legend>
              {SETUP_ITEMS.filter((i) => i.group === g).map((i) => {
                if (websiteOrdered && i.id === 'website')
                  return (
                    <p key={i.id}>
                      {bi(
                        'Website setup already ordered. Check Billing for status.',
                        'वेबसाइट सेटअप का ऑर्डर पहले ही दिया गया है। स्थिति बिलिंग में देखें।',
                      )}
                    </p>
                  );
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
                {bi('Total', 'कुल')} <b>{inr(payable)}</b>
                <small>
                  {chargeGst
                    ? bi(
                        ' one-time · includes 18% GST',
                        ' एक बार · 18% GST सहित',
                      )
                    : bi(' one-time · no GST added', ' एक बार · कोई GST नहीं')}
                </small>
              </>
            )}
          </p>
          <p>
            <small>
              {bi(
                'Items marked "your" need your own account with that company; we set it up, they approve it. Nothing is charged until you pay. Not sure? Send it to an expert first.',
                '"आपका" वाले आइटम के लिए उस कंपनी में आपका अपना अकाउंट चाहिए; हम सेटअप करते हैं, वे मंज़ूरी देते हैं। भुगतान से पहले कुछ नहीं लिया जाता। पक्का नहीं? पहले एक्सपर्ट को भेजें।',
              )}
            </small>
          </p>
          {owner && shopId && !q.needsExpert && (
            <div className="setupPay">
              <label>
                <input
                  type="checkbox"
                  disabled={blocked || pay === 'busy'}
                  checked={agreed}
                  onChange={(e) => setAgreed(e.target.checked)}
                />
                <span>
                  {bi('I agree to the ', 'मैं ')}
                  <a href="/terms" target="_blank" rel="noreferrer">
                    {bi('Terms', 'शर्तों')}
                  </a>
                  {bi(' and ', ' और ')}
                  <a href="/refunds" target="_blank" rel="noreferrer">
                    {bi('Refund policy', 'रिफंड नीति')}
                  </a>
                  {bi('.', ' से सहमत हूँ।')}
                </span>
              </label>
              <button
                type="button"
                className="button primary"
                disabled={blocked || !agreed || pay === 'busy'}
                onClick={() => void checkout()}
              >
                {bi(
                  `Pay ${inr(payable)} securely with Razorpay`,
                  `Razorpay से ${inr(payable)} सुरक्षित भुगतान करें`,
                )}
              </button>
              {pay === 'stale' && (
                <p role="alert">
                  {bi(
                    'The price changed a moment ago. Reload the page to see the current total.',
                    'कीमत अभी बदली है। नया कुल देखने के लिए पेज दोबारा खोलें।',
                  )}
                </p>
              )}
              {pay === 'error' && (
                <p role="alert">
                  {bi(
                    "Payment couldn't start. Try again, or send the quote on WhatsApp.",
                    'भुगतान शुरू नहीं हुआ। फिर कोशिश करें या कोटेशन WhatsApp पर भेजें।',
                  )}
                </p>
              )}
            </div>
          )}
          <a
            className={
              owner && shopId && !q.needsExpert ? 'button' : 'button primary'
            }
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
