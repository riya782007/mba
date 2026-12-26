'use client';

import { useLocale } from 'next-intl';

import { NEWVORA_CONTACT } from './trader-model';

// A small card that lets a shop owner book a free call with the Newvora team,
// who can set up the website, labels or billing for them.
type Topic = 'website' | 'labels' | 'billing' | 'erp';

const TOPIC = {
  website: ['website design and setup', 'वेबसाइट डिज़ाइन और सेटअप'],
  labels: ['label printer and barcode setup', 'लेबल प्रिंटर और बारकोड सेटअप'],
  billing: ['billing counter setup', 'बिलिंग काउंटर सेटअप'],
  erp: ['ERP setup and stock import', 'ERP सेटअप और स्टॉक इम्पोर्ट'],
} as const;

const digits = NEWVORA_CONTACT.phoneHref.replace(/\D/g, '');

export function ExpertHelp({
  topic,
  compact = false,
}: {
  topic: Topic;
  compact?: boolean;
}) {
  const hi = useLocale() === 'hi';
  const t = (en: string, h: string) => (hi ? h : en);
  const [en, h] = TOPIC[topic];
  const subject = t(en, h);
  const whatsapp =
    'https://wa.me/' +
    digits +
    '?text=' +
    encodeURIComponent(
      t(
        `Hi Newvora, I'd like help with ${en} for my shop.`,
        `नमस्ते Newvora, मुझे अपनी दुकान के लिए ${h} में मदद चाहिए।`,
      ),
    );
  return (
    <aside
      className={'expert-help' + (compact ? ' compact' : '')}
      aria-label={t('Free setup help', 'मुफ़्त सेटअप मदद')}
    >
      <div>
        <strong>
          {t('Let our team set it up for you', 'हमारी टीम सेटअप कर देगी')}
        </strong>
        {!compact && (
          <p>
            {t(
              `Book a free 30-minute call for ${subject}. Expert setup is included in your plan where it applies, or we quote it on the call.`,
              `${subject} के लिए 30 मिनट की मुफ़्त कॉल बुक करें। जहाँ प्लान में शामिल है वहाँ सेटअप मुफ़्त है, नहीं तो कॉल पर कीमत बताएँगे।`,
            )}
          </p>
        )}
      </div>
      <nav>
        <a
          className="expert-book"
          href={NEWVORA_CONTACT.bookingHref}
          target="_blank"
          rel="noreferrer"
        >
          {t('Book a free call', 'मुफ़्त कॉल बुक करें')}
        </a>
        <a href={whatsapp} target="_blank" rel="noreferrer">
          WhatsApp
        </a>
        <a href={NEWVORA_CONTACT.phoneHref}>
          {t('Call', 'कॉल')} {NEWVORA_CONTACT.phoneDisplay}
        </a>
      </nav>
    </aside>
  );
}
