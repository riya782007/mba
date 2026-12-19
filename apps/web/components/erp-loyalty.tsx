'use client';

import { useCallback, useEffect, useState } from 'react';

import { AccountRequestError } from './account/client';

// Loyalty points settings: the program in force (points per ₹100, what a
// point is worth, how long points last, the least a customer can use and the
// largest share of a bill), its history, what the books owe per legal entity,
// and closing points that have run out.

type Bi = (en: string, hi: string) => string;
type Call = (body: Record<string, unknown>) => Promise<unknown>;
type Rule = {
  from: string;
  pointsPer100: number;
  pointValue: number;
  expiryDays: number;
  minRedeem: number;
  maxRedeemBp: number;
};
type Program = {
  today: string;
  current: Rule | null;
  rules: (Rule & { id: string })[];
  outstanding: {
    unit: string;
    code: string;
    name: string;
    members: number;
    points: string | number;
    value: string | number;
    expiredPoints: string | number;
    expiredValue: string | number;
  }[];
};

const rupees = (p: number | string) =>
  '₹' + (Number(p) / 100).toLocaleString('en-IN', { minimumFractionDigits: 2 });
const n = (v: number | string) => Number(v).toLocaleString('en-IN');

export function describeRule(bi: Bi, r: Rule) {
  return [
    bi(
      `${r.pointsPer100} points per ₹100`,
      `हर ₹100 पर ${r.pointsPer100} पॉइंट`,
    ),
    bi(`1 point = ${rupees(r.pointValue)}`, `1 पॉइंट = ${rupees(r.pointValue)}`),
    r.expiryDays
      ? bi(`lasts ${r.expiryDays} days`, `${r.expiryDays} दिन तक`)
      : bi('never expires', 'कभी खत्म नहीं'),
    bi(
      `at least ${r.minRedeem} points a time`,
      `एक बार में कम से कम ${r.minRedeem} पॉइंट`,
    ),
    bi(
      `up to ${r.maxRedeemBp / 100}% of a bill`,
      `बिल का अधिकतम ${r.maxRedeemBp / 100}%`,
    ),
  ].join(' · ');
}

export function LoyaltyCard({ bi, call }: { bi: Bi; call: Call }) {
  const [p, setP] = useState<Program>();
  const [msg, say] = useState('');
  const [busy, wait] = useState(false);
  const [f, setF] = useState({
    from: '',
    per100: '5',
    value: '1',
    days: '365',
    min: '50',
    maxPct: '50',
  });
  const load = useCallback(async () => {
    try {
      const r = (await call({ action: 'loyaltyProgram' })) as Program;
      setP(r);
      const c = r.current;
      setF((x) => ({
        from: x.from || r.today,
        per100: c ? String(c.pointsPer100) : x.per100,
        value: c ? String(c.pointValue / 100) : x.value,
        days: c ? String(c.expiryDays) : x.days,
        min: c ? String(c.minRedeem) : x.min,
        maxPct: c ? String(c.maxRedeemBp / 100) : x.maxPct,
      }));
    } catch {
      say(bi('Could not load loyalty points', 'लॉयल्टी पॉइंट नहीं खुले'));
    }
  }, [bi, call]);
  useEffect(() => {
    void load();
  }, [load]);

  async function save() {
    wait(true);
    say('');
    try {
      await call({
        action: 'loyaltyRule',
        from: f.from,
        pointsPer100: Number(f.per100),
        pointValue: Math.round(Number(f.value) * 100),
        expiryDays: Number(f.days),
        minRedeem: Number(f.min),
        maxRedeemBp: Math.round(Number(f.maxPct) * 100),
      });
      say(bi('Loyalty rules saved', 'लॉयल्टी नियम सहेजे गए'));
      await load();
    } catch (e) {
      say(
        e instanceof AccountRequestError &&
          ['INVALID_LOYALTY_RULE', 'INVALID_REQUEST'].includes(e.code)
          ? bi(
              'Check the numbers: points 0 to 1,000 per ₹100, a point worth at least ₹0.01, up to 3,650 days and up to 100% of a bill',
              'संख्याएँ जाँचें: हर ₹100 पर 0 से 1,000 पॉइंट, पॉइंट की कीमत कम से कम ₹0.01, अधिकतम 3,650 दिन और बिल का अधिकतम 100%',
            )
          : bi('Could not save the rules', 'नियम नहीं सहेजे जा सके'),
      );
    } finally {
      wait(false);
    }
  }

  async function expire() {
    wait(true);
    say('');
    try {
      const r = (await call({ action: 'loyaltyExpire' })) as {
        points: number;
        value: number;
      };
      say(
        bi(
          `Closed ${n(r.points)} expired points worth ${rupees(r.value)}`,
          `${rupees(r.value)} के ${n(r.points)} खत्म हुए पॉइंट बंद किए`,
        ),
      );
      await load();
    } catch {
      say(
        bi(
          'Could not close expired points. Check that the month is open in Finance.',
          'खत्म हुए पॉइंट बंद नहीं हुए। देखें कि Finance में महीना खुला है।',
        ),
      );
    } finally {
      wait(false);
    }
  }

  const field = (
    k: keyof typeof f,
    label: string,
    props: Record<string, number | string> = {},
  ) => (
    <label>
      <span>{label}</span>
      <input
        type={k === 'from' ? 'date' : 'number'}
        inputMode={k === 'from' ? undefined : 'decimal'}
        value={f[k]}
        required
        onChange={(e) => setF((x) => ({ ...x, [k]: e.target.value }))}
        {...props}
      />
    </label>
  );
  const expired = (p?.outstanding ?? []).reduce(
    (a, o) => a + Number(o.expiredPoints),
    0,
  );

  return (
    <section className="nejCard erpImport" aria-busy={busy}>
      <h3>{bi('Loyalty points', 'लॉयल्टी पॉइंट')}</h3>
      <p>
        {p?.current
          ? bi('Running now', 'अभी चालू') + ': ' + describeRule(bi, p.current)
          : bi(
              'Not set up yet. Customers earn points on bills with their mobile number and can pay with them at any store of the same company.',
              'अभी सेट नहीं। ग्राहक मोबाइल नंबर वाले बिल पर पॉइंट कमाते हैं और उसी कंपनी के किसी भी स्टोर पर उनसे भुगतान कर सकते हैं।',
            )}
      </p>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        {field('from', bi('Starts on', 'कब से'))}
        {field('per100', bi('Points per ₹100 paid', 'हर ₹100 पर पॉइंट'), {
          min: 0,
          max: 1000,
          step: 1,
        })}
        {field('value', bi('Value of 1 point (₹)', '1 पॉइंट की कीमत (₹)'), {
          min: 0.01,
          max: 1000,
          step: 0.01,
        })}
        {field(
          'days',
          bi('Days points last (0 = never)', 'पॉइंट कितने दिन चलें (0 = हमेशा)'),
          { min: 0, max: 3650, step: 1 },
        )}
        {field(
          'min',
          bi('Fewest points a customer can use', 'कम से कम कितने पॉइंट इस्तेमाल हों'),
          { min: 0, step: 1 },
        )}
        {field(
          'maxPct',
          bi('Most of a bill points can pay (%)', 'बिल का अधिकतम हिस्सा (%)'),
          { min: 0, max: 100, step: 1 },
        )}
        <p className="erpEmpty">
          {bi(
            'Points already earned keep the value they were earned at. A change applies to bills from the start date.',
            'पहले कमाए पॉइंट अपनी पुरानी कीमत पर रहते हैं। बदलाव शुरू की तारीख से बिलों पर लागू होगा।',
          )}
        </p>
        <button className="primary" disabled={busy}>
          {bi('Save rules', 'नियम सहेजें')}
        </button>
      </form>
      {!!p?.outstanding.length && (
        <table className="erpTable">
          <caption>{bi('Points the books owe', 'बकाया पॉइंट')}</caption>
          <thead>
            <tr>
              <th>{bi('Company', 'कंपनी')}</th>
              <th>{bi('Customers', 'ग्राहक')}</th>
              <th>{bi('Points', 'पॉइंट')}</th>
              <th>{bi('Value', 'कीमत')}</th>
              <th>{bi('Expired, not closed', 'खत्म, बंद नहीं')}</th>
            </tr>
          </thead>
          <tbody>
            {p.outstanding.map((o) => (
              <tr key={o.unit}>
                <td>{o.code}</td>
                <td>{n(o.members)}</td>
                <td>{n(o.points)}</td>
                <td>{rupees(o.value)}</td>
                <td>
                  {n(o.expiredPoints)} · {rupees(o.expiredValue)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {expired > 0 && (
        <button type="button" disabled={busy} onClick={() => void expire()}>
          {bi('Close expired points', 'खत्म हुए पॉइंट बंद करें')}
        </button>
      )}
      {!!p?.rules.length && (
        <details>
          <summary>{bi('Earlier rules', 'पिछले नियम')}</summary>
          <ul>
            {p.rules.map((r) => (
              <li key={r.id}>
                {r.from}: {describeRule(bi, r)}
              </li>
            ))}
          </ul>
        </details>
      )}
      {msg && <p role="status">{msg}</p>}
    </section>
  );
}
