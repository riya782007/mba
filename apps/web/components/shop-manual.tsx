'use client';

import { membership } from '@mba/contracts';
import { useLocale } from 'next-intl';
import { useEffect, useState } from 'react';
import type { z } from 'zod';

import { shopModules } from '../lib/shop-navigation';
import { accountRequest } from './account/client';
import { lessons } from './erp-training';

type Shop = z.infer<typeof membership>['shops'][number];
type Text = [string, string];
type Chapter = { title: Text; steps: Text[] };
type Topic = ReturnType<typeof shopModules>[number]['key'];
const chapters: Record<Topic, Chapter[]> = {
  ai_labels: [
    {
      title: ['Check a purchase bill', 'खरीद बिल जाँचें'],
      steps: [
        [
          'In Purchase, try a sample or enter the items by hand. Use a real photo only with permission.',
          'खरीद में नमूना खोलें या आइटम हाथ से भरें। अनुमति होने पर ही असली फ़ोटो दें।',
        ],
        [
          'Match supplier, bill number, date, rack and row count. Compare quantities, pack sizes and totals with the original.',
          'सप्लायर, बिल नंबर, तारीख, रैक और पंक्तियाँ मिलाएँ। मात्रा, पैक साइज़ और जोड़ मूल बिल से जाँचें।',
        ],
        [
          'Review skipped rows and duplicates before saving. Zero stickers skips printing that row.',
          'सेव करने से पहले छूटी और दोहरी पंक्तियाँ जाँचें। शून्य स्टिकर वाली पंक्ति नहीं छपेगी।',
        ],
      ],
    },
    {
      title: ['Align a barcode or QR label', 'बारकोड या QR का मार्जिन मिलाएँ'],
      steps: [
        [
          'Labels → Settings → Size & printer. Choose this counter, code type, printer DPI, width, height, gap and columns.',
          'लेबल → सेटिंग → आकार और प्रिंटर में काउंटर, कोड, DPI, चौड़ाई, ऊँचाई, गैप और कॉलम चुनें।',
        ],
        [
          'Under Align, check the grid at 100% scale with browser margins and headers off. If the ruler is wrong, correct the driver paper size first.',
          'एलाइन में 100% पर ग्रिड देखें। ब्राउज़र मार्जिन और हेडर बंद रखें। स्केल गलत हो तो पहले ड्राइवर में पेपर आकार सुधारें।',
        ],
        [
          'Measure the shift in mm. Right and down are positive. On sheets, enter only the extra drift at the last row or column. If each row slips further, check the gap and calibrate the sensor. Scan a first and last sticker before a batch.',
          'खिसकाव mm में भरें। दायाँ और नीचे धनात्मक हैं। शीट में आखिरी पंक्ति या कॉलम का सिर्फ़ अतिरिक्त अंतर दें। हर लाइन में अंतर बढ़े तो गैप और सेंसर जाँचें। बैच से पहले पहला और आखिरी स्टिकर स्कैन करें।',
        ],
      ],
    },
    {
      title: ['Resume a stopped batch', 'रुका प्रिंट फिर शुरू करें'],
      steps: [
        [
          'Open Print queue and count the good stickers. For numbered cartons, check the last complete number.',
          'प्रिंट कतार में सही छपे स्टिकर गिनें। कार्टन पर आखिरी पूरा नंबर देखें।',
        ],
        [
          'Enter the completed count. Choose Reprint remaining and verify the first number before printing.',
          'पूरी हुई गिनती भरें। बाकी फिर छापें चुनकर पहला नंबर मिलाएँ।',
        ],
      ],
    },
  ],
  billing: [
    {
      title: ['Use your old stickers', 'पुराने स्टिकर चलाएँ'],
      steps: [
        [
          'Open Billing → Settings → Barcode scanner. Teach the scanner with existing stickers and confirm the item, pack and rate.',
          'बिलिंग → सेटिंग → बारकोड स्कैनर में पुराने स्टिकर सिखाएँ। आइटम, पैक और भाव मिलाएँ।',
        ],
        [
          'Try another sticker from the same box. Stop on an unknown code or a rack label. Check quantities before saving.',
          'उसी बॉक्स का दूसरा स्टिकर जाँचें। अनजान कोड या रैक लेबल पर रुकें। सेव करने से पहले मात्रा देखें।',
        ],
      ],
    },
    {
      title: ['Estimate to GST invoice', 'एस्टिमेट से GST बिल'],
      steps: [
        [
          'Check Billing style and staff permissions. An estimate is a quotation. A stock hold reduces available pieces.',
          'बिलिंग का तरीका और कर्मचारी अनुमति देखें। एस्टिमेट एक कोटेशन है। होल्ड करने से उपलब्ध पीस घटते हैं।',
        ],
        [
          'Open the saved estimate. Convert only the pieces taken and verify the customer, GST, discounts and payment once.',
          'सेव एस्टिमेट खोलें। लिए गए पीस ही बिल में बदलें। ग्राहक, GST, छूट और भुगतान मिलाएँ।',
        ],
        [
          'Review the sales register and remaining hold. Record returns against the original bill.',
          'बिक्री रजिस्टर और बचा होल्ड जाँचें। वापसी मूल बिल के साथ दर्ज करें।',
        ],
      ],
    },
    {
      title: ['Offline and repeat receipts', 'ऑफ़लाइन और दोहरी रसीद'],
      steps: [
        [
          'Prepare this counter online. Keep the provisional number if the network drops.',
          'पहले यह काउंटर ऑनलाइन तैयार करें। नेटवर्क टूटे तो अस्थायी नंबर रखें।',
        ],
        [
          'Reconnect on this device and check sync and the official bill number before retrying. Keep browser storage intact until confirmed.',
          'इसी डिवाइस पर इंटरनेट जोड़ें। दोबारा बिल बनाने से पहले सिंक और पक्का नंबर जाँचें। तब तक ब्राउज़र डेटा न मिटाएँ।',
        ],
      ],
    },
  ],
  catalogue_stock: [
    {
      title: ['Bring in stock and check movements', 'स्टॉक लाएँ और मूवमेंट जाँचें'],
      steps: [
        [
          'Create the rack in Inventory. In Import stock, download the template and match SKU, rack and pieces.',
          'इन्वेंटरी में रैक बनाएँ। स्टॉक इम्पोर्ट में टेम्पलेट लेकर SKU, रैक और पीस मिलाएँ।',
        ],
        [
          'Include reserved pieces in the physical count. Preview changes before posting. Opening stock is for new positions.',
          'भौतिक गिनती में रिज़र्व पीस जोड़ें। पहले बदलाव देखें। ओपनिंग स्टॉक नई जगह के लिए है।',
        ],
        [
          'Use Movements to trace a sale or return. Review prices with the live example before changing the formula.',
          'मूवमेंट में बिक्री या वापसी देखें। भाव का फ़ॉर्मूला बदलने से पहले उदाहरण जाँचें।',
        ],
      ],
    },
  ],
  website_retail: [
    {
      title: ['Share a selected collection', 'चुना हुआ कैटलॉग भेजें'],
      steps: [
        [
          'In Website, review which designs and prices are public. Check dealer access separately if enabled.',
          'वेबसाइट पर सार्वजनिक डिज़ाइन और भाव देखें। डीलर सुविधा चालू हो तो उसका एक्सेस अलग जाँचें।',
        ],
        [
          'Open the catalogue, select designs across pages and preview the share link or PDF. Check it as a visitor before sending.',
          'कैटलॉग के पन्नों से डिज़ाइन चुनें। लिंक या PDF का प्रीव्यू देखें। भेजने से पहले ग्राहक की तरह खोलकर जाँचें।',
        ],
      ],
    },
  ],
  erp: [
    {
      title: ['Set up your first store', 'पहला स्टोर तैयार करें'],
      steps: [
        [
          'Check the existing company and store before adding another. Confirm GSTIN, period, numbering and permissions.',
          'नई कंपनी या स्टोर जोड़ने से पहले मौजूदा सेटअप देखें। GSTIN, अवधि, नंबर और अनुमति जाँचें।',
        ],
        [
          'Use Find a screen to open purchasing, stock or reports. Each screen has its own How to section.',
          'स्क्रीन खोजें से खरीद, स्टॉक या रिपोर्ट खोलें। हर स्क्रीन में काम कैसे करें देखें।',
        ],
      ],
    },
    {
      title: [
        'Check staff sales and customer consent',
        'स्टाफ बिक्री और ग्राहक की सहमति',
      ],
      steps: [
        [
          'In Reports, choose a salesperson. Reconcile sales less returns and the amount before GST.',
          'रिपोर्ट में सेल्सपर्सन चुनें। वापसी घटाकर बिक्री और GST से पहले की रकम मिलाएँ।',
        ],
        [
          'Filter customers by consent before exporting for offers. Recheck the latest opt-outs before contacting anyone.',
          'ऑफ़र के लिए डाउनलोड करने से पहले सहमत ग्राहक चुनें। संपर्क से पहले हाल की मनाही जाँचें।',
        ],
      ],
    },
  ],
};

export function ShopManual() {
  const locale = useLocale(),
    hi = locale === 'hi';
  const t = (en: string, h: string) => (hi ? h : en);
  const [shops, load] = useState<Shop[]>(),
    [id, select] = useState(''),
    [initial, first] = useState(''),
    [failed, fail] = useState(false),
    [revision, retry] = useState(0);
  useEffect(() => {
    let active = true;
    const url = new URL(window.location.href);
    void accountRequest('/api/me/access')
      .then((result) => {
        if (!active) return;
        const list = membership.parse(result).shops;
        const wanted = url.searchParams.get('shop');
        load(list);
        select(
          wanted === null && list.length === 1
            ? (list[0]?.id ?? '')
            : (list.find((s) => s.id === wanted)?.id ?? ''),
        );
        first(url.searchParams.get('topic') ?? '');
        if (url.hash === '#manual')
          requestAnimationFrame(() =>
            document.getElementById('manual')?.scrollIntoView(),
          );
      })
      .catch(() => {
        if (active) fail(true);
      });
    return () => {
      active = false;
    };
  }, [revision]);
  const shop = shops?.find((s) => s.id === id);
  return (
    <section
      id="manual"
      className="setting-section manual"
      aria-labelledby="manual-title"
    >
      <h2 id="manual-title">{t('Shop manual', 'दुकान गाइड')}</h2>
      {failed ? (
        <button
          type="button"
          className="action-secondary"
          onClick={() => {
            fail(false);
            retry((n) => n + 1);
          }}
        >
          {t('Reload access', 'एक्सेस फिर जाँचें')}
        </button>
      ) : !shops ? (
        <p role="status">{t('Checking access…', 'एक्सेस जाँच रहे हैं…')}</p>
      ) : !shops.length ? (
        <a href={'/' + locale + '/orgs'} className="text-action">
          {t('Set up your shop', 'अपनी दुकान सेट करें')}
        </a>
      ) : (
        <>
          <div className="manual-choice">
            {shops.length === 1 && shop ? (
              <strong>{shop.name}</strong>
            ) : (
              <select
                aria-label={t('Shop for manual', 'गाइड के लिए दुकान')}
                value={id}
                onChange={(e) => {
                  const next = e.target.value;
                  select(next);
                  first('');
                  const u = new URL(window.location.href);
                  u.searchParams.set('shop', next);
                  u.searchParams.delete('topic');
                  u.hash = 'manual';
                  history.replaceState(history.state, '', u);
                }}
              >
                <option value="" disabled>
                  {t('Choose your shop', 'दुकान चुनें')}
                </option>
                {shops.map((s) => (
                  <option value={s.id} key={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            )}
            {shop?.owner && (
              <a
                className="text-action"
                href={
                  '/' +
                  locale +
                  '/account/plan?shop=' +
                  encodeURIComponent(shop.id)
                }
              >
                {t('Billing, usage & terms', 'बिलिंग, उपयोग और शर्तें')}
              </a>
            )}
          </div>
          {shop && <ManualBody key={shop.id} shop={shop} initial={initial} />}
        </>
      )}
    </section>
  );
}
function ManualBody({ shop, initial }: { shop: Shop; initial: string }) {
  const locale = useLocale(),
    hi = locale === 'hi',
    n = hi ? 1 : 0;
  const [q, search] = useState('');
  const available = shopModules(shop, locale).filter((m) => m.active);
  if (shop.suspended || shop.status === 'locked' || !available.length)
    return (
      <p>
        {hi
          ? 'इस दुकान में अभी कोई सक्रिय सुविधा नहीं है।'
          : 'No active tools for this shop.'}{' '}
        {shop.owner && !shop.suspended && (
          <a
            className="text-action"
            href={'/' + locale + '/plans?shop=' + shop.id}
          >
            {hi ? 'प्लान देखें' : 'See plans'}
          </a>
        )}
      </p>
    );
  const words = q.toLowerCase().trim().split(/\s+/);
  const matched = available.flatMap((m) => {
    const list = chapters[m.key].filter((row) =>
      words.every((w) =>
        [m.titleEn, m.titleHi, ...row.title, ...row.steps.flat()]
          .join(' ')
          .toLowerCase()
          .includes(w),
      ),
    );
    const help =
      m.key === 'erp'
        ? Object.values(lessons).filter((row) =>
            words.every((w) => row.join(' ').toLowerCase().includes(w)),
          )
        : [];
    return list.length || help.length ? [{ m, list, help }] : [];
  });
  return (
    <>
      <p className="manual-note">
        {shop.status === 'trial'
          ? hi
            ? 'ट्रायल में उपलब्ध सुविधाएँ'
            : 'Included in your trial'
          : hi
            ? 'इस दुकान की सक्रिय सुविधाएँ'
            : 'Active tools for this shop'}{' '}
        ·{' '}
        {hi ? 'स्टाफ की अनुमति अलग हो सकती है।' : 'Staff permissions may differ.'}
      </p>
      <input
        type="search"
        value={q}
        onChange={(e) => search(e.target.value)}
        aria-label={hi ? 'गाइड खोजें' : 'Search manual'}
        placeholder={
          hi
            ? 'जैसे बारकोड, बिल, GST'
            : 'Search by task, e.g. barcode, return, GST'
        }
      />
      {!matched.length && (
        <p role="status">
          {hi
            ? 'इस दुकान में कोई मेल नहीं मिला।'
            : 'No matching instructions for this shop.'}
        </p>
      )}
      {matched.map(({ m, list, help }) => (
        <details
          key={m.key + Boolean(q.trim())}
          open={!!q.trim() || m.key === initial || available.length === 1}
        >
          <summary>{hi ? m.titleHi : m.titleEn}</summary>
          {m.key === 'ai_labels' && !q.trim() && (
            <a className="text-action" href={m.href + '&practice=1'}>
              {hi
                ? 'बिना स्टॉक बदले अभ्यास करें'
                : 'Try a bill without changing stock'}{' '}
              →
            </a>
          )}
          {list.map((row) => (
            <div key={row.title[0]}>
              <h3>{row.title[n]}</h3>
              <ol>
                {row.steps.map((s) => (
                  <li key={s[0]}>{s[n]}</li>
                ))}
              </ol>
            </div>
          ))}
          {!!help.length && (
            <details>
              <summary>
                {hi ? 'ERP स्क्रीन के निर्देश' : 'ERP screen instructions'} ·{' '}
                {help.length}
              </summary>
              {help.map((row) => (
                <p key={row[0]}>{row[n + 1]}</p>
              ))}
            </details>
          )}
          <a className="text-action" href={m.href}>
            {hi ? 'खोलें' : 'Open'} {hi ? m.titleHi : m.titleEn} →
          </a>
        </details>
      ))}
    </>
  );
}
