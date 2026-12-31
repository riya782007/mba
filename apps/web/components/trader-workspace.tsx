'use client';

import { membership } from '@mba/contracts';
import { useLocale, useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';
import type { z } from 'zod';

import { playSfx } from '../lib/sfx';
import { selectedShops, shopModules } from '../lib/shop-navigation';
import { accountRequest } from './account/client';
import { ManualLink } from './manual-link';
import {
  CUSTOM_AUTOMATIONS,
  CUSTOMISATIONS,
  NEWVORA_CONTACT,
} from './trader-model';

type AccessData = z.infer<typeof membership>;

export function TraderWorkspace({
  selectedShopId,
  selectedShopName,
  refreshKey = 0,
}: {
  selectedShopId?: string;
  selectedShopName?: string;
  refreshKey?: number;
} = {}) {
  const t = useTranslations('nej');
  const locale = useLocale();
  const bi = (en: string, hi: string) => (locale === 'hi' ? hi : en);
  const [access, setAccess] = useState<AccessData>();

  useEffect(() => {
    let active = true;
    void accountRequest('/api/me/access')
      .then((res) => {
        if (active) setAccess(membership.parse(res));
      })
      .catch(() => {
        /* Fallback cleanly to org cards when membership preview is unavailable */
      });
    return () => {
      active = false;
    };
  }, [refreshKey]);

  if (!access || access.shops.length === 0) return null;

  const shops = selectedShops(access.shops, selectedShopId, selectedShopName);
  if (!shops.length) return null;

  return (
    <section
      className="traderHub"
      aria-label={bi('Shop command center', 'दुकान कमांड सेंटर')}
    >
      {shops.map((shop) => (
        <div key={shop.id} className="traderShopCard">
          <div className="traderShopHead">
            <div>
              <p className="traderEyebrow">
                {shop.status === 'trial'
                  ? bi(
                      `Trial · ${shop.days} days left`,
                      `ट्रायल · ${shop.days} दिन शेष`,
                    )
                  : shop.status === 'active'
                    ? bi('Active Plan', 'सक्रिय प्लान')
                    : bi('Ready to Activate', 'सक्रियण के लिए तैयार')}
              </p>
              <h2>{shop.name}</h2>
            </div>
            <div className="traderHeadActions">
              <ManualLink shop={shop.id} />
              <a
                className="action-secondary"
                href={
                  '/' +
                  locale +
                  (shop.status === 'active' ? '/account/plan' : '/plans') +
                  '?shop=' +
                  encodeURIComponent(shop.id)
                }
                onClick={() => playSfx('tap')}
              >
                {shop.status === 'active'
                  ? bi('Plan and billing', 'प्लान और बिलिंग')
                  : bi('See plans', 'प्लान देखें')}
              </a>
            </div>
          </div>

          {shop.status === 'trial' && !shop.suspended && (
            <div className="trial-entry">
              <span>
                <b>{bi('First run', 'पहली बार')}</b>{' '}
                {bi(
                  'Practise checking a sample bill. Your stock stays unchanged.',
                  'नमूना बिल जाँचकर देखें। स्टॉक नहीं बदलेगा।',
                )}
              </span>
              {shop.features.includes('ai_labels') && (
                <a
                  href={
                    '/' + locale + '/labels?shop=' + shop.id + '&practice=1'
                  }
                >
                  {bi('Try a sample', 'नमूना देखें')} →
                </a>
              )}
            </div>
          )}
          <div className="traderModuleGrid">
            {shopModules(shop, locale).map((m) => {
              return (
                <a
                  key={m.key}
                  href={
                    m.available
                      ? m.href
                      : m.href + '?shop=' + encodeURIComponent(shop.id)
                  }
                  className={'traderTile' + (m.active ? ' activeTile' : '')}
                  onClick={() => playSfx('tap')}
                >
                  <div className="traderTileTop">
                    <strong>{bi(m.titleEn, m.titleHi)}</strong>
                    <span>
                      {m.active
                        ? bi('Active ✓', 'सक्रिय ✓')
                        : m.available
                          ? m.key === 'billing'
                            ? bi('History', 'इतिहास')
                            : bi('Setup', 'सेटअप')
                          : t('unlock')}
                    </span>
                  </div>
                  <p>{bi(m.descEn, m.descHi)}</p>
                  <span className="traderTileGo" aria-hidden="true">
                    {m.available
                      ? bi('Open →', 'खोलें →')
                      : bi('See plans →', 'प्लान देखें →')}
                  </span>
                </a>
              );
            })}
          </div>
        </div>
      ))}

      <details className="traderConciergeBanner">
        <summary>
          {bi(
            'Need something made for your shop?',
            'अपनी दुकान के लिए कुछ खास चाहिए?',
          )}
        </summary>
        <div>
          <p className="traderEyebrow">
            {bi('Newvora Custom AI & Automation', 'Newvora कस्टम AI व ऑटोमेशन')}
          </p>
          <h3>
            {bi(
              'Need Tally/Busy sync, AI buyer follow-ups, or daily owner reports?',
              'Tally/Busy सिंक, AI फॉलो-अप या रोज़ाना मालिक रिपोर्ट चाहिए?',
            )}
          </h3>
          <p>
            {CUSTOM_AUTOMATIONS.map((a) => bi(a.titleEn, a.titleHi)).join(
              ' · ',
            )}
          </p>
          <h3>{bi('Customisations', 'कस्टमाइज़ेशन')}</h3>
          <p>
            {bi(
              'Set up for your shop on request, once you have an account with that service.',
              'आपके अनुरोध पर, उस सेवा का अकाउंट होने के बाद, आपकी दुकान के लिए लगाया जाता है।',
            )}
          </p>
          <ul className="traderCustomisations">
            {CUSTOMISATIONS.map((c) => (
              <li key={c.titleEn}>
                <strong>{bi(c.titleEn, c.titleHi)}</strong>
                <span>{bi(c.detailEn, c.detailHi)}</span>
              </li>
            ))}
          </ul>
        </div>
        <div className="traderConciergeLinks">
          <a
            className="action-secondary"
            href={NEWVORA_CONTACT.phoneHref}
            onClick={() => playSfx('tap')}
          >
            {bi('Call Riya', 'रिया को कॉल करें')} · {NEWVORA_CONTACT.phoneDisplay}
          </a>
          <a
            className="action-secondary"
            href={NEWVORA_CONTACT.bookingHref}
            target="_blank"
            rel="noreferrer"
            onClick={() => playSfx('tap')}
          >
            {bi('Book 30-min call', '30-मिनट कॉल')}
          </a>
          <a
            className="action-secondary"
            href={NEWVORA_CONTACT.emailHref}
            onClick={() => playSfx('tap')}
          >
            {NEWVORA_CONTACT.email}
          </a>
        </div>
      </details>
    </section>
  );
}
