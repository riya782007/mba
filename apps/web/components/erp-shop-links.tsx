'use client';

import './erp-shop-links.css';

import type { ShopLinks } from '@mba/contracts';
import { useLocale } from 'next-intl';
import { useState } from 'react';

type Props = {
  bi: (en: string, hi: string) => string;
  call: (body: Record<string, unknown>) => Promise<unknown>;
  shop: string;
  owner: boolean;
  open: (
    tab: 'items' | 'sites' | 'stock' | 'purchase' | 'sales',
    heading?: string,
  ) => void;
};
const inr = new Intl.NumberFormat('en-IN', {
  currency: 'INR',
  style: 'currency',
});
const price = (value: string) => inr.format(Number(value) / 100);

export function ShopConnections({ bi, call, shop, owner, open }: Props) {
  const locale = useLocale();
  const [review, setReview] = useState<ShopLinks>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  async function check() {
    if (busy) return;
    setBusy(true);
    setError(false);
    try {
      setReview((await call({ action: 'shopLinks' })) as ShopLinks);
    } catch {
      setReview(undefined);
      setError(true);
    } finally {
      setBusy(false);
    }
  }
  const link = (module: string) =>
    '/' + locale + '/' + module + '?shop=' + encodeURIComponent(shop);
  const has = (f: string) => review?.features.includes(f);
  const website = has('website_retail') || has('website_trade');
  return (
    <details
      className="erpLinks"
      onToggle={(e) => {
        if (e.currentTarget === e.target && e.currentTarget.open) void check();
      }}
    >
      <summary>
        {bi('Shop connections', 'दुकान के कनेक्शन')}{' '}
        <span>
          {bi('Compare items, stock and bills', 'आइटम, स्टॉक और बिल मिलाएँ')}
        </span>
      </summary>
      <div className="erpLinkActions">
        <button type="button" onClick={() => void check()} disabled={busy}>
          {bi('Check again', 'फिर जाँचें')}
        </button>
        <span role="status">
          {busy
            ? bi('Checking this shop…', 'दुकान की जाँच जारी है…')
            : error
              ? bi('Check failed. Try again.', 'जाँच नहीं हुई। फिर कोशिश करें।')
              : bi(
                  'Read only. No records are changed.',
                  'सिर्फ़ जाँच। कोई रिकॉर्ड नहीं बदला जाता।',
                )}
        </span>
      </div>
      {review && !busy && (
        <>
          <div className="erpLinkRows">
            <div>
              <div>
                <h3>{bi('Item links', 'आइटम लिंक')}</h3>
                <p>
                  {bi(
                    `${review.linked} linked · ${review.catalogueOnly} only in Catalogue · ${review.erpOnly} active only in ERP`,
                    `${review.linked} जुड़े · ${review.catalogueOnly} सिर्फ़ कैटलॉग में · ${review.erpOnly} सिर्फ़ ERP में सक्रिय`,
                  )}
                </p>
              </div>
              <div className="erpLinkActions">
                <button
                  type="button"
                  onClick={() => open('items', 'erp-catalogue-title')}
                >
                  {bi('Review shop items', 'दुकान के आइटम जाँचें')}
                </button>
                {website && owner && (
                  <button
                    type="button"
                    onClick={() => open('items', 'erp-website-title')}
                  >
                    {bi('Review website listing', 'वेबसाइट की सूची देखें')}
                  </button>
                )}
              </div>
            </div>
            <div>
              <div>
                <h3>{bi('Stock and retail price', 'स्टॉक और खुदरा कीमत')}</h3>
                <p
                  className={
                    review.stockGaps || review.priceGaps
                      ? 'erpLinkFlag'
                      : undefined
                  }
                >
                  {bi(
                    `${review.stockGaps} stock difference${review.stockGaps === 1 ? '' : 's'} · ${review.priceGaps} price difference${review.priceGaps === 1 ? '' : 's'}`,
                    `${review.stockGaps} स्टॉक के अंतर · ${review.priceGaps} कीमत के अंतर`,
                  )}
                </p>
                {review.differences.length > 0 && (
                  <details>
                    <summary>
                      {bi(
                        `Compare items (${review.differences.length})`,
                        `${review.differences.length} SKU मिलाएँ`,
                      )}
                    </summary>
                    <p>
                      {bi(
                        'First 25 differences. Catalogue includes held stock. ERP shows whole pieces after shortages. Channel prices may differ.',
                        'पहले स्टॉक का अंतर, अधिकतम 25 आइटम। कैटलॉग में रोका माल भी है। ERP में सभी स्टोर की कमी घटाकर पूरे पीस दिखते हैं, न्यूनतम शून्य। कीमत बदलने से पहले चैनल की दर देखें।',
                      )}
                    </p>
                    <ul>
                      {review.differences.map((row) => (
                        <li key={row.erpSku}>
                          <bdi>
                            {row.sku}
                            {row.erpSku !== row.sku && ' / ' + row.erpSku}
                          </bdi>
                          <span>
                            {bi('Catalogue', 'कैटलॉग')}{' '}
                            <strong>
                              {row.shopQty} · {price(row.shopPrice)}
                            </strong>
                          </span>
                          <span>
                            ERP{' '}
                            <strong>
                              {row.erpQty} · {price(row.erpPrice)}
                            </strong>
                          </span>
                        </li>
                      ))}
                    </ul>
                  </details>
                )}
              </div>
              <div className="erpLinkActions">
                <button type="button" onClick={() => open('stock')}>
                  {bi('Check ERP stock', 'ERP स्टॉक देखें')}
                </button>
                {has('catalogue_stock') && (
                  <a href={link('catalogue')}>
                    {bi('Open Catalogue', 'कैटलॉग खोलें')}
                  </a>
                )}
              </div>
            </div>
            <div>
              <div>
                <h3>
                  {bi('Counter and website sales', 'काउंटर और वेबसाइट की बिक्री')}
                </h3>
                <p>
                  {['billing', 'website']
                    .map(
                      (c) =>
                        (c === 'billing'
                          ? bi('Billing', 'बिलिंग')
                          : bi('Website', 'वेबसाइट')) +
                        ' ' +
                        (review.channels.includes(c)
                          ? bi('posting on', 'पोस्टिंग चालू')
                          : bi('posting off', 'पोस्टिंग बंद')),
                    )
                    .join(' · ')}
                </p>
                <p
                  className={
                    review.failed || review.skipped ? 'erpLinkFlag' : undefined
                  }
                >
                  {bi(
                    `${review.failed} failed · ${review.skipped} skipped`,
                    `${review.failed} विफल · ${review.skipped} छोड़ी गईं`,
                  )}
                </p>
              </div>
              <div className="erpLinkActions">
                <button
                  type="button"
                  onClick={() => open('sites', 'erp-channel-title')}
                >
                  {bi('Review sales posting', 'बिक्री की पोस्टिंग देखें')}
                </button>
                {has('billing') && (
                  <a href={link('billing')}>
                    {bi('Open Billing', 'बिलिंग खोलें')}
                  </a>
                )}
                {website && owner && (
                  <a href={link('website')}>
                    {bi('Open Website', 'वेबसाइट खोलें')}
                  </a>
                )}
              </div>
            </div>
            <div>
              <div>
                <h3>{bi('Supplier bills', 'सप्लायर बिल')}</h3>
                <p>
                  {bi(
                    'Labels and Catalogue share purchases. Check existing receipts before recording the same delivery in ERP.',
                    'लेबल और कैटलॉग की खरीद एक ही है। ERP में वही माल दर्ज करने से पहले पुरानी रसीदें देखें।',
                  )}
                </p>
                {review.billMatches !== null && (
                  <p className={review.billMatches ? 'erpLinkFlag' : undefined}>
                    <strong>
                      {bi(
                        `${review.billMatches} possible match${review.billMatches === 1 ? '' : 'es'}`,
                        `${review.billMatches} संभावित मिलान`,
                      )}
                    </strong>{' '}
                    ·{' '}
                    {bi(
                      'Same supplier name, bill reference and financial year.',
                      'एक ही सप्लायर का नाम, बिल नंबर और वित्त वर्ष।',
                    )}
                  </p>
                )}
                {review.references.length > 0 && (
                  <details>
                    <summary>
                      {bi('Recent bill and receipt pairs', 'हाल के बिल और रसीदें')}
                    </summary>
                    <ul>
                      {review.references.map((r, i) => (
                        <li key={i}>
                          <bdi>{r.bill}</bdi>
                          <span>{r.receipt}</span>
                          <time>{r.date}</time>
                        </li>
                      ))}
                    </ul>
                  </details>
                )}
              </div>
              <div className="erpLinkActions">
                <button type="button" onClick={() => open('purchase')}>
                  {bi('Review ERP receipts', 'ERP रसीदें देखें')}
                </button>
                {has('ai_labels') && (
                  <a href={link('labels')}>
                    {bi('Open purchase reader', 'बिल रीडर खोलें')}
                  </a>
                )}
              </div>
            </div>
            {review.sharedGstins !== null && (
              <div>
                <div>
                  <h3>{bi('Business customers', 'व्यापारी ग्राहक')}</h3>
                  <p>
                    {bi(
                      `${review.sharedGstins} GSTIN${review.sharedGstins === 1 ? '' : 's'} in both Billing and ERP. Customer balances and consent stay separate.`,
                      `${review.sharedGstins} GSTIN बिलिंग और ERP दोनों में हैं। ग्राहक का बकाया और सहमति अलग रहते हैं।`,
                    )}
                  </p>
                </div>
                <div className="erpLinkActions">
                  <button type="button" onClick={() => open('sales')}>
                    {bi('Review ERP customers', 'ERP ग्राहक देखें')}
                  </button>
                </div>
              </div>
            )}
          </div>
        </>
      )}
    </details>
  );
}
