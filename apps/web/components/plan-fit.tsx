'use client';
import './plan-fit.css';

import { useState } from 'react';

import {
  bestPlan,
  type Core,
  type Need,
  type Rates,
  valueOfTime,
} from '../lib/plan-fit';
import { CORE_PLANS } from './trader-model';

const tasks: [Need, string, string][] = [
  ['ai_labels', 'Print labels', 'लेबल प्रिंट'],
  ['billing', 'Shop POS', 'दुकान POS'],
  ['catalogue_stock', 'Rack stock', 'रैक स्टॉक'],
  ['erp', 'ERP & branches', 'ERP और शाखाएँ'],
  ['website_retail', 'Website', 'वेबसाइट'],
];
const rupees = (p: number) =>
  '₹' + (p / 100).toLocaleString('en-IN', { maximumFractionDigits: 2 });
const digits = (s: string) =>
  s.replace(/[०-९]/g, (c) => String(c.charCodeAt(0) - 2406));

export function PlanFit({
  hi,
  rates,
  choose,
  built = false,
  disabled = false,
}: {
  hi: boolean;
  rates: Rates;
  choose?: (code: Core) => void;
  built?: boolean;
  disabled?: boolean;
}) {
  const t = (en: string, h: string) => (hi ? h : en);
  const [needs, set] = useState<Need[]>([]);
  const [values, edit] = useState(['', '26', '']);
  const fit = bestPlan(needs, rates);
  const plan = CORE_PLANS.find((p) => p.code === fit?.base);
  const [mins, days, price] = values.map((v) =>
    /^\d+$/.test(v) ? Number(v) : NaN,
  );
  const estimate =
    fit && valueOfTime(fit.monthly, mins ?? NaN, days ?? NaN, price ?? NaN);
  return (
    <div className="nv-fit">
      <fieldset disabled={disabled}>
        <legend>{t('What do you need?', 'आपको क्या चाहिए?')}</legend>
        <div className="nv-needs">
          {tasks.map(([id, en, h]) => (
            <button
              key={id}
              type="button"
              aria-pressed={needs.includes(id)}
              onClick={() =>
                set((prev) =>
                  prev.includes(id)
                    ? prev.filter((key) => key !== id)
                    : [...prev, id],
                )
              }
            >
              {needs.includes(id) ? '✓ ' : '＋ '}
              {t(en, h)}
            </button>
          ))}
        </div>
      </fieldset>
      <div className="nv-suggestion" role="status">
        {fit ? (
          <>
            <div>
              <strong>
                {plan ? plan.title[hi ? 1 : 0] : t('Website', 'वेबसाइट')}
                {plan && fit.site ? t(' + website', ' + वेबसाइट') : ''} ·{' '}
                {rupees(fit.monthly)}
                {t('/month', '/माह')}
              </strong>
              <small>
                {choose
                  ? t('Using the current shop quote.', 'दुकान के मौजूदा दाम पर।')
                  : t('Before applicable GST.', 'लागू GST से पहले।')}{' '}
                {fit.site && (
                  <>
                    {t('Website billed separately.', 'वेबसाइट का बिल अलग है।')}{' '}
                    {!built &&
                      (rates.build != null
                        ? t('One-time setup ', 'एक बार सेटअप ') +
                          rupees(rates.build)
                        : t('Confirm setup price.', 'सेटअप शुल्क जाँचें।'))}
                  </>
                )}
              </small>
            </div>
            {choose && fit.base && (
              <button
                type="button"
                disabled={disabled}
                onClick={() => {
                  if (fit.base) choose(fit.base);
                }}
              >
                {t('Review base plan', 'मुख्य प्लान देखें')} →
              </button>
            )}
          </>
        ) : (
          <span>
            {needs.length
              ? t('Ask for a current quote.', 'मौजूदा दाम पूछें।')
              : t(
                  'Select your tasks to find the lowest priced match.',
                  'काम चुनें और सबसे कम कीमत वाला सही प्लान देखें।',
                )}
          </span>
        )}
      </div>
      {fit && (
        <details>
          <summary>
            {t(
              'How much time would cover this price?',
              'कितना समय बचने पर खर्च निकलेगा?',
            )}
          </summary>
          <div className="nv-inputs">
            {[
              t('Minutes saved per day', 'रोज़ बचे मिनट'),
              t('Workdays per month', 'महीने में काम के दिन'),
              t('Value of one hour (₹)', 'एक घंटे का मूल्य (₹)'),
            ].map((text, i) => (
              <label key={text}>
                {text}
                <input
                  type="text"
                  inputMode="numeric"
                  maxLength={6}
                  value={values[i]}
                  onChange={(e) => {
                    const n = digits(e.target.value);
                    edit(values.map((v, index) => (i === index ? n : v)));
                  }}
                />
              </label>
            ))}
          </div>
          <output>
            {estimate ? (
              <>
                <strong>
                  {t('Break-even', 'खर्च की भरपाई')} · {estimate.minutesToCover}{' '}
                  {t('minutes/day', 'मिनट/दिन')}
                </strong>
                <br />
                {(estimate.monthlyMinutes / 60).toFixed(1)}{' '}
                {t('hours/month', 'घंटे/माह')} × {rupees((price ?? 0) * 100)} ≈{' '}
                {rupees(estimate.value)} ·{' '}
                {estimate.net >= 0
                  ? t('Above monthly fee', 'मासिक शुल्क से अधिक')
                  : t('Below monthly fee', 'मासिक शुल्क से कम')}{' '}
                {rupees(Math.abs(estimate.net))}
              </>
            ) : (
              t(
                'Enter 0–1,440 minutes, 1–31 workdays and ₹1–1,00,000 per hour.',
                '0–1,440 मिनट, 1–31 दिन और ₹1–1,00,000 प्रति घंटा भरें।',
              )
            )}
          </output>
          <small>
            {t(
              'Time your own work before and during the trial. This estimates the value of time only. Setup, usage charges and hardware are separate.',
              'ट्रायल से पहले और दौरान समय मापें। यह सिर्फ़ समय का अनुमानित मूल्य है। सेटअप, उपयोग और उपकरण अलग हैं।',
            )}
          </small>
        </details>
      )}
    </div>
  );
}
