'use client';

import { type FormEvent, useCallback, useEffect, useState } from 'react';

import { problemWords } from './erp-problems';

// The shop's own GST rates. Clothing and footwear come built in; every other
// HSN a shop sells (jewellery, bags, cosmetics, home goods) needs its rate
// here before the counter can bill it.

type Bi = (en: string, hi: string) => string;
type Rate = {
  hsn: string;
  from: string;
  rate: number;
  upTo: number | null;
  rateAbove: number | null;
};

const pct = (bp: number) => `${bp / 100}%`;
const rupees = (p: number) =>
  '₹' + (p / 100).toLocaleString('en-IN', { maximumFractionDigits: 2 });

export function GstRatesCard({
  bi,
  call,
  today,
}: {
  bi: Bi;
  call: (body: Record<string, unknown>) => Promise<unknown>;
  today: string;
}) {
  const [rates, setRates] = useState<Rate[]>([]),
    [two, setTwo] = useState(false),
    [busy, wait] = useState(false),
    [msg, say] = useState('');
  const load = useCallback(async () => {
    try {
      const r = (await call({ action: 'gstRates' })) as { rates?: Rate[] };
      setRates(Array.isArray(r?.rates) ? r.rates : []);
    } catch (e) {
      say(problemWords(codeOf(e, 'LOAD_FAILED'), bi));
    }
  }, [call, bi]);
  useEffect(() => {
    void load();
  }, [load]);

  const save = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const el = e.currentTarget;
    const f = new FormData(el);
    const get = (k: string) => String(f.get(k) ?? '').trim();
    const bp = (k: string) => Math.round(Number(get(k)) * 100);
    wait(true);
    say('');
    try {
      await call({
        action: 'gstRate',
        hsn: get('hsn'),
        from: get('from'),
        rateBp: bp('rate'),
        ...(two
          ? {
              upTo: Math.round(Number(get('upTo')) * 100),
              rateAboveBp: bp('rateAbove'),
            }
          : {}),
      });
      say(bi('GST rate saved', 'GST दर सहेजी गई'));
      el.reset();
      setTwo(false);
      await load();
    } catch (err) {
      say(problemWords(codeOf(err, 'SAVE_FAILED'), bi));
    } finally {
      wait(false);
    }
  };

  return (
    <section className="nejCard" aria-label={bi('GST rates', 'GST दरें')}>
      <h3>{bi('GST rates', 'GST दरें')}</h3>
      <p>
        {bi(
          'Clothing (HSN 61, 62) and footwear (64) are built in. Add the HSN of anything else you sell, such as jewellery (7113), imitation jewellery (7117) or bags (4202). A shorter HSN covers every code that starts with it.',
          'कपड़े (HSN 61, 62) और जूते (64) पहले से हैं। बाकी जो भी बेचते हैं उसका HSN जोड़ें, जैसे गहने (7113), नकली गहने (7117) या बैग (4202)। छोटा HSN उससे शुरू होने वाले सभी कोड पर लागू होता है।',
        )}
      </p>
      {rates.length > 0 && (
        <div className="nejList">
          {rates.map((r) => (
            <div className="erpRow" key={r.hsn + r.from}>
              <b>HSN {r.hsn}</b>
              <span>
                {r.upTo !== null && r.rateAbove !== null
                  ? bi(
                      `${pct(r.rate)} up to ${rupees(r.upTo)} a piece, then ${pct(r.rateAbove)}`,
                      `${rupees(r.upTo)} प्रति पीस तक ${pct(r.rate)}, फिर ${pct(r.rateAbove)}`,
                    )
                  : pct(r.rate)}
              </span>
              <span>
                {bi('from', 'से')} {r.from}
              </span>
            </div>
          ))}
        </div>
      )}
      <form aria-label={bi('Add a GST rate', 'GST दर जोड़ें')} onSubmit={save}>
        <label>
          <span>HSN</span>
          <input
            name="hsn"
            required
            pattern="[0-9]{2}([0-9]{2}){0,3}"
            maxLength={8}
            inputMode="numeric"
            placeholder="7113"
          />
        </label>
        <label>
          <span>{bi('GST rate %', 'GST दर %')}</span>
          <input
            name="rate"
            required
            type="number"
            min={0}
            max={40}
            step={0.01}
            placeholder="3"
          />
        </label>
        <label>
          <span>{bi('From date', 'तारीख से')}</span>
          <input name="from" type="date" required defaultValue={today} />
        </label>
        <label className="erpCheck">
          <input
            type="checkbox"
            checked={two}
            onChange={(e) => setTwo(e.target.checked)}
          />
          <span>
            {bi(
              'A higher rate above a price per piece',
              'एक कीमत प्रति पीस से ऊपर ऊँची दर',
            )}
          </span>
        </label>
        {two && (
          <>
            <label>
              <span>
                {bi(
                  'Up to ₹ a piece (before GST)',
                  'प्रति पीस ₹ तक (GST से पहले)',
                )}
              </span>
              <input name="upTo" required type="number" min={1} step={0.01} />
            </label>
            <label>
              <span>{bi('Rate above it %', 'उससे ऊपर दर %')}</span>
              <input
                name="rateAbove"
                required
                type="number"
                min={0}
                max={40}
                step={0.01}
              />
            </label>
          </>
        )}
        <button className="primary" disabled={busy}>
          {bi('Add rate', 'दर जोड़ें')}
        </button>
      </form>
      <p role="status">{msg}</p>
    </section>
  );
}

function codeOf(e: unknown, fallback: string) {
  return e && typeof e === 'object' && 'code' in e
    ? String((e as { code: unknown }).code)
    : fallback;
}
