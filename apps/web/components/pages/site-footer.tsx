import { NEWVORA_CONTACT } from '../trader-model';

/** The marketing pages' footer: every page one click away, grouped. */
export function SiteFooter({ locale }: { locale: string }) {
  const hi = locale === 'hi';
  const t = (en: string, h: string) => (hi ? h : en);
  const p = hi ? '/hi' : '/en';
  const cols: Array<[string, Array<[string, string]>]> = [
    [
      t('Product', 'प्रोडक्ट'),
      [
        [t('Overview', 'ओवरव्यू'), p + '/overview'],
        [t('How it works', 'काम का तरीका'), p + '/how-it-works'],
        [t('Live demo', 'लाइव डेमो'), p + '/demo'],
        [t('Pricing', 'कीमतें'), p + '/pricing'],
      ],
    ],
    [
      t('Tools', 'टूल'),
      [
        [t('AI purchase labels', 'AI खरीद लेबल'), p + '/demo#bill'],
        [t('Counter billing', 'काउंटर बिलिंग'), p + '/demo#scan'],
        [t('Rack stock', 'रैक स्टॉक'), p + '/demo#save'],
        [t('Websites', 'वेबसाइट'), p + '/demo#sites'],
        [t('WhatsApp Business', 'WhatsApp बिज़नेस'), p + '/demo#whatsapp'],
      ],
    ],
    [
      t('Company', 'कंपनी'),
      [
        [t('Book a demo call', 'डेमो कॉल बुक करें'), NEWVORA_CONTACT.bookingHref],
        [NEWVORA_CONTACT.phoneDisplay, NEWVORA_CONTACT.phoneHref],
        [NEWVORA_CONTACT.email, NEWVORA_CONTACT.emailHref],
      ],
    ],
    [
      t('Legal', 'कानूनी'),
      [
        [t('Terms', 'शर्तें'), p + '/terms'],
        [t('Privacy', 'गोपनीयता'), p + '/privacy'],
        [t('Refunds', 'रिफंड'), p + '/refunds'],
      ],
    ],
  ];
  return (
    <footer className="pg-footer">
      <div className="container-shell pg-footer-in">
        <div className="pg-footer-brand">
          <b>Newvora</b>
          <p>
            {t(
              'Labels, billing, stock and websites for jewellery traders. Made in Delhi.',
              'ज्वेलरी व्यापारियों के लिए लेबल, बिलिंग, स्टॉक और वेबसाइट। दिल्ली में बना।',
            )}
          </p>
          <a
            className="nv-primary"
            href={
              '/auth/login?' +
              new URLSearchParams({
                signup: '1',
                returnTo: hi ? '/hi/orgs' : '/orgs',
              })
            }
          >
            {t('Start 14-day free trial', '14 दिन मुफ़्त आज़माएँ')}
          </a>
        </div>
        {cols.map(([head, links]) => (
          <nav key={head} aria-label={head}>
            <b>{head}</b>
            {links.map(([label, href]) => (
              <a
                key={label}
                href={href}
                {...(href.startsWith('http')
                  ? { target: '_blank', rel: 'noreferrer' }
                  : {})}
              >
                {label}
              </a>
            ))}
          </nav>
        ))}
      </div>
      <div className="container-shell pg-footer-base">
        <span>© 2026 Newvora</span>
        <span>{t('Hindi and English', 'हिंदी और English')}</span>
      </div>
    </footer>
  );
}
