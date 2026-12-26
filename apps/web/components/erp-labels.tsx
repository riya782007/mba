'use client';

import { useSearchParams } from 'next/navigation';
import { useLocale } from 'next-intl';
import { useEffect, useState } from 'react';

import { AccountRequestError } from './account/client';
import { labelHref } from './labels/destination';

// Print ERP items on the shop's label printers. A batch goes into one label
// counter's queue on the Labels page, which prints it with the printer setup
// saved there (TSC, Zebra or the browser).

type Bi = (en: string, hi: string) => string;
type Call = (body: Record<string, unknown>) => Promise<unknown>;

export type LabelRequest =
  { grc: string } | { lines: { item: string; copies: number }[] };

/** The Labels page for the shop this ERP screen is showing. Without the shop
 * in the address, Labels can't tell which shop is meant. */
export function useLabelsHref(sent?: { counter: string; job: string }) {
  const locale = useLocale();
  const shop = useSearchParams().get('shop');
  return shop
    ? labelHref(
        locale,
        shop,
        sent ? { tab: 'queue', ...sent } : { tab: 'settings' },
      )
    : '/orgs';
}

export function labelMessage(bi: Bi, code: string) {
  const m: Record<string, [string, string]> = {
    LABEL_COUNTER_NOT_FOUND: [
      'That label counter is gone. Pick another one',
      'वह लेबल काउंटर नहीं रहा। दूसरा चुनें',
    ],
    GRC_NOT_FOUND: [
      'This goods receipt has no items to label',
      'इस माल प्राप्ति में लेबल के लिए आइटम नहीं हैं',
    ],
    ITEM_NOT_FOUND: [
      'An item was not found. Reload and try again',
      'एक आइटम नहीं मिला। फिर से लोड करके कोशिश करें',
    ],
    TOO_MANY_LABELS: [
      'At most 5,000 labels a batch',
      'एक बार में अधिकतम 5,000 लेबल',
    ],
    FORBIDDEN: [
      'Only an owner, admin or manager can print labels',
      'सिर्फ़ मालिक, एडमिन या मैनेजर लेबल छाप सकते हैं',
    ],
  };
  const [en, hi] = m[code] ?? [
    'Could not send the labels. Try again',
    'लेबल नहीं भेजे जा सके। फिर कोशिश करें',
  ];
  return bi(en, hi);
}

/** Label counters set up on the Labels page; undefined while loading. */
export function useLabelCounters(call: Call) {
  const [counters, setCounters] = useState<string[] | null>();
  useEffect(() => {
    let live = true;
    void call({ action: 'labelCounters' })
      .then((r) => {
        if (live) setCounters((r as { counters: string[] }).counters);
      })
      .catch(() => {
        if (live) setCounters(null);
      });
    return () => {
      live = false;
    };
  }, [call]);
  return counters;
}

/** Counter picker and send button for one batch of labels. */
export function LabelSend({
  bi,
  call,
  request,
  count,
  name,
}: {
  bi: Bi;
  call: Call;
  request: LabelRequest | null;
  /** Labels in the batch when known before sending. */
  count?: number;
  /** Accessible name for the batch, such as a receipt number. */
  name: string;
}) {
  const counters = useLabelCounters(call);
  const [sent, setSent] = useState<{ counter: string; job: string }>();
  const labelsHref = useLabelsHref(sent);
  const [counter, setCounter] = useState('');
  const [busy, setBusy] = useState(false);
  const [note, say] = useState('');
  useEffect(() => {
    if (counters?.length && !counters.includes(counter))
      setCounter(counters[0] ?? '');
  }, [counters, counter]);
  if (counters === undefined)
    return <small role="status">{bi('Loading…', 'लोड हो रहा है…')}</small>;
  if (counters === null)
    return (
      <p role="alert">
        {bi('Could not load label counters', 'लेबल काउंटर नहीं मिल सके')}
      </p>
    );
  if (!counters.length)
    return (
      <p>
        {bi('Set up a label printer first on the ', 'पहले लेबल प्रिंटर सेट करें, ')}
        <a href={labelsHref}>{bi('Labels page', 'लेबल पेज पर')}</a>
      </p>
    );
  return (
    <div className="erpFilters">
      <select
        disabled={busy}
        value={counter}
        onChange={(e) => setCounter(e.target.value)}
        aria-label={bi('Label counter for ', 'लेबल काउंटर: ') + name}
      >
        {counters.map((c) => (
          <option key={c}>{c}</option>
        ))}
      </select>
      <button
        type="button"
        disabled={busy || !counter || !request || count === 0}
        aria-label={bi('Print labels for ', 'लेबल छापें: ') + name}
        onClick={() => {
          if (!request) return;
          setBusy(true);
          setSent(undefined);
          say('');
          void call({ action: 'labelPrint', counter, ...request })
            .then((r) => {
              const {
                total,
                id,
                counter: accepted,
              } = r as { total: number; id: string; counter: string };
              setSent({ job: id, counter: accepted });
              say(
                bi(
                  `Sent ${total} labels to the ${counter} queue. Print them from the Labels page.`,
                  `${total} लेबल ${counter} की कतार में भेजे। लेबल पेज से छापें।`,
                ),
              );
            })
            .catch((e: unknown) =>
              say(
                labelMessage(
                  bi,
                  e instanceof AccountRequestError ? e.code : 'SEND_FAILED',
                ),
              ),
            )
            .finally(() => setBusy(false));
        }}
      >
        {count === undefined
          ? bi('Print labels', 'लेबल छापें')
          : bi(`Print ${count} labels`, `${count} लेबल छापें`)}
      </button>
      {note && <small role="status">{note}</small>}
      {sent && <a href={labelsHref}>{bi('Open Labels', 'लेबल खोलें')}</a>}
    </div>
  );
}

/** Copies for each item of a style, then one batch to a label counter. */
export function ItemLabels({
  bi,
  call,
  items,
  style,
}: {
  bi: Bi;
  call: Call;
  items: { id: string; sku: string }[];
  style: string;
}) {
  const [copies, setCopies] = useState<Record<string, number>>({});
  const lines = items
    .map((i) => ({ item: i.id, copies: copies[i.id] ?? 1 }))
    .filter((l) => l.copies > 0);
  const total = lines.reduce((n, l) => n + l.copies, 0);
  const tooMany = lines.length > 250 || total > 5000;
  if (!items.length) return null;
  return (
    <div className="nejList">
      <b>{bi('Labels', 'लेबल')}</b>
      {items.map((i) => (
        <label className="erpRow" key={i.id}>
          <span>{i.sku}</span>
          <input
            type="number"
            min={0}
            max={5000}
            inputMode="numeric"
            value={copies[i.id] ?? 1}
            aria-label={bi('Labels for ', 'लेबल: ') + i.sku}
            onChange={(e) =>
              setCopies({
                ...copies,
                [i.id]: Math.max(
                  0,
                  Math.min(5000, Math.trunc(Number(e.target.value) || 0)),
                ),
              })
            }
          />
        </label>
      ))}
      {tooMany && (
        <p role="alert">
          {bi(
            'At most 5,000 labels and 250 items a batch',
            'एक बार में अधिकतम 5,000 लेबल और 250 आइटम',
          )}
        </p>
      )}
      <LabelSend
        bi={bi}
        call={call}
        request={lines.length && !tooMany ? { lines } : null}
        count={total}
        name={style}
      />
    </div>
  );
}
