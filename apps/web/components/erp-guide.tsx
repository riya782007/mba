'use client';

import { useEffect, useState } from 'react';

import { useLabelsHref } from './erp-labels';

// The first-day guide: what a new shop still has to set up, in order, with a
// button to the screen for each step. It hides itself once every step is done,
// and the owner can hide it sooner on this device.

type Bi = (en: string, hi: string) => string;
type Call = (body: Record<string, unknown>) => Promise<unknown>;
type Step = { key: string; tab: string; done: boolean };
type Guide = {
  steps: Step[];
  done: number;
  total: number;
  next: string | null;
};

const HIDE_KEY = 'mba.erp.guide.hidden';

export function guideText(bi: Bi, key: string): [string, string] {
  const t: Record<string, [string, string]> = {
    company: [
      bi('Add your company', 'अपनी कंपनी जोड़ें'),
      bi(
        'The legal name, state and GSTIN (if you have one) print on every bill. Then add the GST rate of anything that is not clothing or footwear.',
        'कानूनी नाम, राज्य और GSTIN (अगर है) हर बिल पर छपते हैं। फिर कपड़ों और जूतों के अलावा हर चीज़ की GST दर जोड़ें।',
      ),
    ],
    store: [
      bi('Add your store', 'अपना स्टोर जोड़ें'),
      bi(
        'Each store bills and keeps its own stock.',
        'हर स्टोर अपना बिल बनाता है और अपना स्टॉक रखता है।',
      ),
    ],
    numbers: [
      bi('Set the bill numbers', 'बिल नंबर तय करें'),
      bi(
        'Add a counter bill series for this financial year, such as MUM/2627/.',
        'इस वित्त वर्ष के लिए काउंटर बिल सीरीज़ जोड़ें, जैसे MUM/2627/।',
      ),
    ],
    items: [
      bi('Bring in your items', 'अपने आइटम जोड़ें'),
      bi(
        'Make a style with its sizes and colours, or import them from Excel.',
        'साइज़ और रंगों के साथ स्टाइल बनाएँ, या Excel से इम्पोर्ट करें।',
      ),
    ],
    stock: [
      bi('Enter your opening stock', 'अपना शुरुआती स्टॉक डालें'),
      bi(
        'Count what is on the shelves today, or receive a supplier delivery.',
        'आज शेल्फ़ पर जो है उसे गिनें, या सप्लायर का माल प्राप्त करें।',
      ),
    ],
    labels: [
      bi('Set up the label printer', 'लेबल प्रिंटर सेट करें'),
      bi(
        'Pick the printer and label size once on the Labels page.',
        'लेबल पेज पर एक बार प्रिंटर और लेबल साइज़ चुनें।',
      ),
    ],
    bill: [
      bi('Make your first bill', 'अपना पहला बिल बनाएँ'),
      bi(
        'Scan a label at the billing counter and save the bill.',
        'बिलिंग काउंटर पर लेबल स्कैन करें और बिल सहेजें।',
      ),
    ],
    day: [
      bi('Close your first day', 'अपना पहला दिन बंद करें'),
      bi(
        'Count the cash and close the day on the Store day screen.',
        'स्टोर का दिन स्क्रीन पर कैश गिनें और दिन बंद करें।',
      ),
    ],
  };
  return t[key] ?? [key, ''];
}

export function SetupGuide({
  bi,
  call,
  open,
  stamp,
}: {
  bi: Bi;
  call: Call;
  /** Opens an ERP screen. */
  open: (tab: string) => void;
  /** Changes whenever the shop's setup may have changed. */
  stamp: unknown;
}) {
  const labelsHref = useLabelsHref();
  const [guide, setGuide] = useState<Guide | null>(null);
  const [hidden, setHidden] = useState(true);
  useEffect(() => {
    setHidden(window.localStorage.getItem(HIDE_KEY) === '1');
  }, []);
  useEffect(() => {
    let live = true;
    call({ action: 'setupGuide' })
      .then((g) => live && setGuide(g as Guide))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [call, stamp]);
  if (!guide || guide.next === null || hidden) return null;
  return (
    <section className="nejCard erpGuide" aria-labelledby="erp-guide-title">
      <h3 id="erp-guide-title">
        {bi('Get your shop ready', 'अपनी दुकान तैयार करें')}
      </h3>
      <p>
        {bi(
          `${guide.done} of ${guide.total} done. Each step opens the screen for it.`,
          `${guide.total} में से ${guide.done} पूरे। हर कदम उसकी स्क्रीन खोलता है।`,
        )}
      </p>
      <progress value={guide.done} max={guide.total} aria-hidden="true" />
      <ol>
        {guide.steps.map((s) => {
          const [title, why] = guideText(bi, s.key);
          const current = s.key === guide.next;
          return (
            <li
              key={s.key}
              data-done={s.done}
              aria-current={current || undefined}
            >
              <span>
                <b>
                  {s.done ? '✓ ' : ''}
                  {title}
                </b>
                {!s.done && <small>{why}</small>}
              </span>
              {!s.done &&
                (s.tab === 'labels' ? (
                  <a
                    href={labelsHref}
                    className={current ? 'primary' : undefined}
                  >
                    {bi('Open Labels', 'लेबल खोलें')}
                  </a>
                ) : (
                  <button
                    type="button"
                    className={current ? 'primary' : undefined}
                    aria-label={bi('Go to: ', 'खोलें: ') + title}
                    onClick={() => open(s.tab)}
                  >
                    {bi('Open', 'खोलें')}
                  </button>
                ))}
            </li>
          );
        })}
      </ol>
      <button
        type="button"
        onClick={() => {
          window.localStorage.setItem(HIDE_KEY, '1');
          setHidden(true);
        }}
      >
        {bi('Hide this guide', 'यह गाइड छिपाएँ')}
      </button>
    </section>
  );
}
