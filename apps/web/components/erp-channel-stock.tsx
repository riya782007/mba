import {
  channelHeader,
  channelPlan,
  ErpError,
  labOrder,
  simulateChannelWave,
} from '@mba/erp-core';
import { useMemo, useState } from 'react';

import { playSfx } from '../lib/sfx';
import { matchListing } from '../lib/trade-review';

const issues: Record<string, [string, string]> = {
  HEADER: [
    'Keep the column names and order shown below.',
    'नीचे दिए कॉलम के नाम और क्रम रखें।',
  ],
  SIZE: [
    'Use 1–500 rows, up to 64,000 characters.',
    '1–500 पंक्तियाँ और अधिकतम 64,000 अक्षर रखें।',
  ],
  ROW: ['Check the SKU and all seven columns.', 'SKU और सातों कॉलम जाँचें।'],
  DUPLICATE: ['Each SKU must appear once.', 'हर SKU केवल एक बार डालें।'],
  UNITS: [
    'Use whole quantities from 0 to 99,999,999.',
    '0 से 99,999,999 तक की पूर्ण संख्या लिखें।',
  ],
  UNMAPPED: [
    'Enter at least one marketplace quantity.',
    'कम से कम एक मार्केटप्लेस की मात्रा भरें।',
  ],
};
function check(src: string) {
  try {
    return { plan: channelPlan(src) };
  } catch (e) {
    return { issue: e instanceof ErpError ? e : new ErpError('CSV') };
  }
}
export function ChannelStock({
  hi,
  available,
}: {
  hi: boolean;
  available: number;
}) {
  const t = (en: string, h: string) => (hi ? h : en);
  const [csv, setCsv] = useState<string>();
  const [external, setExternal] = useState('');
  const [listings, setListings] = useState('17,12,5');
  const sample =
    channelHeader +
    '\n' +
    [
      labOrder.sku,
      labOrder.stock,
      labOrder.stock - available,
      2,
      listings,
    ].join(',');
  const source = csv ?? sample;
  const { plan, issue } = useMemo(() => check(source), [source]);
  const mapping = matchListing(external, plan?.items ?? []);
  function apply() {
    const next = simulateChannelWave(source);
    if (csv === undefined) setListings(next.split(',').slice(-3).join(','));
    else setCsv(next);
    playSfx('success');
  }
  return (
    <details className="channelStock">
      <summary>
        {t('Marketplace stock sync', 'मार्केटप्लेस स्टॉक सिंक')} ·{' '}
        {t('Test only', 'केवल टेस्ट')}
      </summary>
      <div className="channelBody">
        <div className="labActions">
          <button
            type="button"
            aria-pressed={csv === undefined}
            onClick={() => setCsv(undefined)}
          >
            {t('Follow test order', 'टेस्ट ऑर्डर से जोड़ें')}
          </button>
          <button
            type="button"
            aria-pressed={csv !== undefined}
            onClick={() => setCsv(csv ?? sample)}
          >
            {t('Paste sample stock', 'नमूना स्टॉक पेस्ट करें')}
          </button>
        </div>
        <p>
          {t(
            'Split stock equally after reservations and the safety buffer. Decrease listings first, then increase. Changes stay in this demo.',
            'आरक्षित माल और सुरक्षा स्टॉक घटाकर बराबर बाँटें। पहले लिस्टिंग घटाएँ, फिर बढ़ाएँ। बदलाव केवल इस डेमो में रहेंगे।',
          )}
        </p>
        {csv !== undefined && (
          <label>
            {t('Stock snapshot', 'स्टॉक विवरण')} ·{' '}
            {t(
              'Paste CSV or spreadsheet cells. Include pending orders in Reserved once. Blank skips a channel, 0 keeps the listing active.',
              'CSV या स्प्रेडशीट पेस्ट करें। लंबित ऑर्डर Reserved में एक बार जोड़ें। खाली चैनल छोड़ता है, 0 पर लिस्टिंग चालू रहती है।',
            )}
            <code>{channelHeader}</code>
            <textarea
              rows={4}
              spellCheck={false}
              value={csv}
              aria-invalid={!!issue}
              onChange={(e) => setCsv(e.target.value)}
            />
          </label>
        )}
        {issue && (
          <p role="alert">
            {issue.detail.row
              ? t('Row ', 'पंक्ति ') + String(issue.detail.row) + ' · '
              : ''}
            {t(
              ...(issues[issue.code] ?? [
                'Check the CSV quotes.',
                'CSV के उद्धरण चिह्न जाँचें।',
              ]),
            )}
          </p>
        )}
        {plan && (
          <>
            <label>
              {t('Match marketplace SKU', 'मार्केटप्लेस SKU मिलाएँ')}
              <input
                value={external}
                onChange={(e) => setExternal(e.target.value)}
                maxLength={64}
              />
            </label>
            {external.trim() && (
              <p role="status">
                {mapping.exact
                  ? t('Exact match', 'सटीक मिलान')
                  : !mapping.items.length
                    ? t('No match', 'मिलान नहीं')
                    : mapping.items.length > 1
                      ? t(
                          'Several possible items. Check the variant.',
                          'कई संभावित आइटम। वेरिएंट जाँचें।',
                        )
                      : t(
                          'Possible match. Verify size and colour.',
                          'संभव मिलान। साइज़ और रंग जाँचें।',
                        )}{' '}
                {mapping.items
                  .slice(0, 5)
                  .map((i) => i.sku)
                  .join(' · ')}
              </p>
            )}
            <div className="channelSummary">
              <strong aria-live="polite">
                {plan.items.length} SKU · {plan.excess}{' '}
                {t('excess units listed', 'अतिरिक्त पीस सूचीबद्ध')} ·{' '}
                {plan.cuts
                  ? plan.cuts + ' ' + t('to reduce', 'घटाएँ')
                  : plan.raises
                    ? plan.raises + ' ' + t('to increase', 'बढ़ाएँ')
                    : t('Listings in sync', 'लिस्टिंग सही हैं')}
              </strong>
              <button
                className="labMain"
                type="button"
                disabled={!plan.cuts && !plan.raises}
                onClick={apply}
              >
                {plan.cuts
                  ? t('Simulate reductions', 'कटौती टेस्ट करें')
                  : t('Simulate increases', 'बढ़ोतरी टेस्ट करें')}
              </button>
            </div>
            <div
              className="channelList"
              role="region"
              tabIndex={0}
              aria-label={t('Stock by channel', 'चैनल के अनुसार स्टॉक')}
            >
              {plan.items.map((item) => (
                <div key={item.sku} className="channelItem">
                  <div>
                    <strong>
                      {item.sku} · {item.free} {t('available', 'उपलब्ध')}
                    </strong>
                    <small>
                      {item.onHand} {t('on hand', 'स्टॉक')} − {item.held}{' '}
                      {t('reserved', 'आरक्षित')} − {item.safety}{' '}
                      {t('buffer', 'सुरक्षित')}
                    </small>
                    {item.excess > 0 && (
                      <strong className="channelRisk">
                        {t('Oversell risk', 'अतिरिक्त बिक्री जोखिम')} ·{' '}
                        {item.excess}
                      </strong>
                    )}
                    {item.shortage > 0 && (
                      <strong className="channelRisk">
                        {t('Short by ', 'कमी ')}
                        {item.shortage}
                      </strong>
                    )}
                  </div>
                  {item.listings.map((l) => (
                    <div key={l.name}>
                      <small>{l.name}</small>
                      <strong
                        className={l.target < l.shown ? 'channelRisk' : ''}
                      >
                        {l.shown} → {l.target}
                      </strong>
                    </div>
                  ))}
                </div>
              ))}
            </div>
          </>
        )}
      </div>
    </details>
  );
}
