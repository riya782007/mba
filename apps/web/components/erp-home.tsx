'use client';

import { useEffect, useState } from 'react';

type Bi = (en: string, hi: string) => string;
type Today = {
  today: string;
  bills: number;
  returns: number;
  sales: number;
  yesterday: number;
  cash: number;
  receivable: number;
  payable: number;
  waiting: {
    openDays: number;
    draftOrders: number;
    failedSales: number;
    myTasks: number;
  };
  stores: { code: string; name: string; bills: number; sales: number }[];
};

// Paise to rupees with Indian grouping: ₹1,23,456.00
const inr = (p: number) =>
  (p < 0 ? '−' : '') +
  '₹' +
  (Math.abs(p) / 100).toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });

// "Aaj ka hisaab": the owner's first look at the day. Big figures, plain
// words, and one button for each thing that is waiting.
export function TodayCard({
  bi,
  call,
  open,
}: {
  bi: Bi;
  call: (body: Record<string, unknown>) => Promise<unknown>;
  open: (tab: string) => void;
}) {
  const [d, setD] = useState<Today | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let live = true;
    call({ action: 'today' })
      .then((r) => live && setD(r as Today))
      .catch(() => live && setFailed(true));
    return () => {
      live = false;
    };
    // Load once per mount: the parent remounts this card to refresh it, and
    // its call function changes on every render.
  }, []);
  const title = bi("Today's business", 'आज का हिसाब');
  if (failed)
    return (
      <section className="erpToday" aria-label={title}>
        <h2>{title}</h2>
        <p>
          {bi(
            "Could not load today's figures. Refresh to try again.",
            'आज के आंकड़े लोड नहीं हुए। फिर से खोलें।',
          )}
        </p>
      </section>
    );
  if (!d)
    return (
      <section className="erpToday" aria-label={title} aria-busy="true">
        <h2>{title}</h2>
        <div className="erpTodaySkeleton" />
      </section>
    );
  const change =
    d.yesterday > 0
      ? Math.round(((d.sales - d.yesterday) / d.yesterday) * 100)
      : null;
  const waits = [
    d.waiting.openDays > 0 && {
      tab: 'day',
      text: bi(
        `${d.waiting.openDays} store day(s) from earlier still open`,
        `पिछले ${d.waiting.openDays} दिन अभी बंद नहीं हुए`,
      ),
      action: bi('Close the day', 'दिन बंद करें'),
    },
    d.waiting.draftOrders > 0 && {
      tab: 'purchase',
      text: bi(
        `${d.waiting.draftOrders} purchase order(s) waiting for approval`,
        `${d.waiting.draftOrders} खरीद ऑर्डर मंज़ूरी के इंतज़ार में`,
      ),
      action: bi('Review', 'देखें'),
    },
    d.waiting.failedSales > 0 && {
      tab: 'sites',
      text: bi(
        `${d.waiting.failedSales} counter or website sale(s) did not reach the books`,
        `${d.waiting.failedSales} बिक्री खातों में नहीं पहुँची`,
      ),
      action: bi('Fix', 'ठीक करें'),
    },
    d.waiting.myTasks > 0 && {
      tab: 'team',
      text: bi(
        `${d.waiting.myTasks} task(s) assigned to you`,
        `आपके ${d.waiting.myTasks} काम बाकी`,
      ),
      action: bi('Open', 'खोलें'),
    },
  ].filter(Boolean) as { tab: string; text: string; action: string }[];
  return (
    <section className="erpToday" aria-labelledby="erp-today-title">
      <div className="erpTodayHead">
        <h2 id="erp-today-title">{title}</h2>
        <span>
          {new Date(d.today + 'T00:00:00').toLocaleDateString('en-IN', {
            weekday: 'long',
            day: 'numeric',
            month: 'long',
          })}
        </span>
      </div>
      <dl className="erpTodayFigures">
        <div className="erpTodayMain">
          <dt>{bi('Sales today', 'आज की बिक्री')}</dt>
          <dd>{inr(d.sales)}</dd>
          <dd className="erpTodayNote">
            {bi(
              `${d.bills} bills · ${d.returns} returns`,
              `${d.bills} बिल · ${d.returns} वापसी`,
            )}
            {change !== null &&
              ` · ${change >= 0 ? '+' : ''}${change}% ${bi('vs yesterday', 'कल से')}`}
          </dd>
        </div>
        <div>
          <dt>{bi('Cash taken today', 'आज नकद आया')}</dt>
          <dd>{inr(d.cash)}</dd>
        </div>
        <div>
          <dt>{bi('Customers owe you', 'ग्राहकों का उधार')}</dt>
          <dd>{inr(d.receivable)}</dd>
        </div>
        <div>
          <dt>{bi('You owe vendors', 'वेंडरों को देना')}</dt>
          <dd>{inr(d.payable)}</dd>
        </div>
      </dl>
      {(d.stores ?? []).length > 1 && (
        <ul
          className="erpTodayStores"
          aria-label={bi('By store', 'स्टोर अनुसार')}
        >
          {d.stores.map((s) => (
            <li key={s.code}>
              <span>
                <b>{s.code}</b> {s.name}
              </span>
              <span>
                {bi(`${s.bills} bills`, `${s.bills} बिल`)} ·{' '}
                <b>{inr(s.sales)}</b>
              </span>
            </li>
          ))}
        </ul>
      )}
      <h3>{bi('Needs your attention', 'आपका ध्यान चाहिए')}</h3>
      {waits.length ? (
        <ul className="erpTodayWaits">
          {waits.map((w) => (
            <li key={w.tab}>
              <span>{w.text}</span>
              <button type="button" onClick={() => open(w.tab)}>
                {w.action}
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="erpTodayClear">
          {bi('Nothing is waiting. All clear.', 'कुछ बाकी नहीं। सब ठीक है।')}
        </p>
      )}
    </section>
  );
}
