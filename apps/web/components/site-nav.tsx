'use client';

import { type KeyboardEvent, useEffect, useRef, useState } from 'react';

import { Icon } from './icon';
import { InstallApp } from './install-app';
import { ArrowSwap, RollLabel } from './motion';
import { ThemeToggle } from './theme-toggle';
import { NEWVORA_CONTACT } from './trader-model';

type NavProps = {
  locale: string;
  theme: 'light' | 'dark';
  brand: string;
  navLabel: string;
  overviewLabel: string;
  languageLabel: string;
  languageShort: string;
  signInLabel: string;
};

type MenuLink = {
  icon: string;
  titleEn: string;
  titleHi: string;
  outcomeEn: string;
  outcomeHi: string;
  href: string;
  /** The live demo tab this item opens. */
  demo?: string;
  badge?: string;
};

const COL_CORE: readonly MenuLink[] = [
  {
    icon: '◈',
    titleEn: 'AI Purchase Labels',
    titleHi: 'AI खरीद लेबल',
    outcomeEn: 'Review a bill and print labels',
    outcomeHi: 'बिल जाँचें और स्टिकर छापें',
    href: '#workflow',
    demo: 'bill',
    badge: 'New',
  },
  {
    icon: '▣',
    titleEn: 'Counter Billing POS',
    titleHi: 'काउंटर बिलिंग POS',
    outcomeEn: '1-scan GST bills & estimates',
    outcomeHi: '1-स्कैन GST बिल व एस्टीमेट',
    href: '#workflow',
    demo: 'scan',
  },
  {
    icon: '⚑',
    titleEn: 'Staff Discount Guard',
    titleHi: 'स्टाफ छूट सुरक्षा',
    outcomeEn: 'Audit voids, returns & excess discounts',
    outcomeHi: 'रिटर्न व अधिक छूट पर मालिक अलर्ट',
    href: '#compare',
    demo: 'guard',
  },
  {
    icon: '◐',
    titleEn: 'Bill Before Stock',
    titleHi: 'स्टॉक से पहले बिल',
    outcomeEn: 'Sell now, owner settles later',
    outcomeHi: 'अभी बेचें, मालिक बाद में हिसाब करें',
    href: '#workflow',
    demo: 'settle',
    badge: 'New',
  },
];

const COL_GROW: readonly MenuLink[] = [
  {
    icon: '⊞',
    titleEn: 'Catalogue & Rack Stock',
    titleHi: 'कैटलॉग व रैक स्टॉक',
    outcomeEn: 'Live purchase-in, sale-out & Vyapar import',
    outcomeHi: 'लाइव रैक स्टॉक व Vyapar इम्पोर्ट',
    href: '#segments',
    demo: 'save',
  },
  {
    icon: '◎',
    titleEn: 'Retail & B2B Storefront',
    titleHi: 'रिटेल व B2B वेबसाइट',
    outcomeEn: 'Shareable lookbooks & dealer portal',
    outcomeHi: 'शेयर करने योग्य कैटलॉग व डीलर पोर्टल',
    href: '#pricing',
    demo: 'sites',
    badge: 'New',
  },
  {
    icon: '✆',
    titleEn: 'WhatsApp Business',
    titleHi: 'WhatsApp बिज़नेस',
    outcomeEn: 'Bills on WhatsApp & one chat inbox',
    outcomeHi: 'WhatsApp पर बिल व एक चैट इनबॉक्स',
    href: '#addons',
    demo: 'whatsapp',
    badge: 'Add-on',
  },
  {
    icon: '✦',
    titleEn: 'Custom AI Studio',
    titleHi: 'कस्टम AI स्टूडियो',
    outcomeEn: 'Discuss a custom workflow',
    outcomeHi: 'Tally सिंक व सुबह की मालिक रिपोर्ट',
    href: NEWVORA_CONTACT.bookingHref,
  },
];

export function SiteNav({
  locale,
  theme,
  brand,
  navLabel,
  overviewLabel,
  languageLabel,
  languageShort,
  signInLabel,
}: NavProps) {
  const bi = (en: string, hi: string) => (locale === 'hi' ? hi : en);
  const home = locale === 'hi' ? '/hi' : '/en';
  const [path, setPath] = useState('');
  useEffect(() => setPath(window.location.pathname), []);
  const onHome = path === '' || /^\/(en|hi)?\/?$/.test(path);
  /** Marks the top-bar link of the page being shown. */
  const here = (page: string) =>
    path.endsWith(page) ? { 'aria-current': 'page' as const } : {};
  /** A home-page section, reachable from other pages too. */
  const anchor = (hash: string) => (onHome ? hash : home + hash);
  const target = (item: MenuLink) =>
    item.demo ? home + '/demo#' + item.demo : anchor(item.href);
  const [open, setOpen] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const intentTimer = useRef<ReturnType<typeof setTimeout> | undefined>(
    undefined,
  );
  const closeTimer = useRef<ReturnType<typeof setTimeout> | undefined>(
    undefined,
  );
  const triggerRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    return () => {
      if (intentTimer.current) clearTimeout(intentTimer.current);
      if (closeTimer.current) clearTimeout(closeTimer.current);
    };
  }, []);

  function enterMega() {
    if (closeTimer.current) clearTimeout(closeTimer.current);
    intentTimer.current = setTimeout(() => setOpen(true), 120);
  }

  function leaveMega() {
    if (intentTimer.current) clearTimeout(intentTimer.current);
    closeTimer.current = setTimeout(() => setOpen(false), 200);
  }

  function onMenuKeyDown(e: KeyboardEvent<HTMLElement>) {
    if (e.key === 'Escape') {
      setOpen(false);
      setMobileOpen(false);
      triggerRef.current?.focus();
    }
  }

  const returnTo = locale === 'hi' ? '/hi/orgs' : '/orgs';

  return (
    <header
      className="masthead editorial-nav"
      onKeyDown={onMenuKeyDown}
      onMouseLeave={leaveMega}
    >
      <nav className="container-shell nav-shell" aria-label={navLabel}>
        <a className="brand" href={locale === 'hi' ? '/hi' : '/'}>
          <span className="mark" aria-hidden="true">
            <i />
            <i />
            <i />
          </span>
          {brand}
        </a>

        <div className="mega-links">
          <div
            className="mega-trigger-wrap"
            onMouseEnter={enterMega}
            onMouseLeave={leaveMega}
          >
            <button
              ref={triggerRef}
              type="button"
              className="nav-anchor mega-btn"
              aria-expanded={open}
              aria-controls="mega-modules-panel"
              onClick={() => setOpen((v) => !v)}
            >
              <span>{bi('Modules', 'मॉड्यूल')}</span>
              <span className="caret" aria-hidden="true">
                {open ? '▴' : '▾'}
              </span>
            </button>
          </div>

          <a
            className="nav-anchor link-grow"
            href={home + '/overview'}
            {...here('/overview')}
          >
            {overviewLabel}
          </a>
          <a
            className="nav-anchor link-grow"
            href={home + '/how-it-works'}
            {...here('/how-it-works')}
          >
            {bi('How it works', 'प्रक्रिया')}
          </a>
          <a
            className="nav-anchor link-grow"
            href={home + '/pricing'}
            {...here('/pricing')}
          >
            {bi('Pricing', 'कीमतें')}
          </a>
        </div>

        <div className="nav-controls">
          <a
            className="utility lang"
            href={locale === 'hi' ? '/' : '/hi'}
            aria-label={languageLabel}
            title={languageLabel}
            hrefLang={locale === 'hi' ? 'en' : 'hi'}
          >
            {languageShort}
          </a>
          <ThemeToggle initialTheme={theme} />
          <InstallApp
            locale={locale}
            className="utility install-app nav-install"
          />
          <a
            className="sign-in-link link-grow"
            href={`/auth/login?returnTo=${returnTo}`}
          >
            {bi(signInLabel, 'साइन इन')}
            <Icon name="arrow" size={16} />
          </a>
          <a
            className="nav-book-pill roll-btn"
            href={NEWVORA_CONTACT.bookingHref}
            target="_blank"
            rel="noreferrer"
          >
            <RollLabel text={bi('Book demo', 'डेमो बुक करें')} />
          </a>
          <button
            type="button"
            className="mobile-menu-btn"
            aria-expanded={mobileOpen}
            aria-controls="mobile-nav-drawer"
            onClick={() => setMobileOpen((v) => !v)}
          >
            {mobileOpen ? '✕' : '☰'}
            <span className="srOnly">{bi('Menu', 'मेनू')}</span>
          </button>
        </div>
      </nav>

      {open && (
        <div
          id="mega-modules-panel"
          className="mega-panel container-shell"
          onMouseEnter={() => {
            if (closeTimer.current) clearTimeout(closeTimer.current);
          }}
          onMouseLeave={leaveMega}
        >
          <div className="mega-grid">
            <div className="mega-col">
              <a
                className="mega-col-pill lime-pill"
                href={anchor('#workflow')}
                onClick={() => setOpen(false)}
              >
                <span>{bi('Make labels & bills', 'लेबल व बिलिंग')}</span>
                <ArrowSwap />
              </a>
              <ul className="mega-list">
                {COL_CORE.map((item) => (
                  <li key={item.titleEn}>
                    <a
                      href={target(item)}
                      className="mega-item"
                      onClick={() => setOpen(false)}
                    >
                      <span className="mega-icon" aria-hidden="true">
                        {item.icon}
                      </span>
                      <span className="mega-item-body">
                        <span className="mega-item-title">
                          {bi(item.titleEn, item.titleHi)}
                          {item.badge && (
                            <span className="new-pill">{item.badge}</span>
                          )}
                        </span>
                        <span className="mega-item-outcome">
                          {bi(item.outcomeEn, item.outcomeHi)}
                        </span>
                      </span>
                      <ArrowSwap />
                    </a>
                  </li>
                ))}
              </ul>
            </div>

            <div className="mega-col">
              <a
                className="mega-col-pill dark-pill"
                href={anchor('#pricing')}
                onClick={() => setOpen(false)}
              >
                <span>{bi('Grow stock & online', 'स्टॉक व वेबसाइट')}</span>
                <ArrowSwap />
              </a>
              <ul className="mega-list">
                {COL_GROW.map((item) => (
                  <li key={item.titleEn}>
                    <a
                      href={
                        item.href.startsWith('http') ? item.href : target(item)
                      }
                      className="mega-item"
                      target={
                        item.href.startsWith('http') ? '_blank' : undefined
                      }
                      rel={
                        item.href.startsWith('http') ? 'noreferrer' : undefined
                      }
                      onClick={() => setOpen(false)}
                    >
                      <span className="mega-icon" aria-hidden="true">
                        {item.icon}
                      </span>
                      <span className="mega-item-body">
                        <span className="mega-item-title">
                          {bi(item.titleEn, item.titleHi)}
                          {item.badge && (
                            <span className="new-pill">{item.badge}</span>
                          )}
                        </span>
                        <span className="mega-item-outcome">
                          {bi(item.outcomeEn, item.outcomeHi)}
                        </span>
                      </span>
                      <ArrowSwap />
                    </a>
                  </li>
                ))}
              </ul>
            </div>

            <aside className="mega-feature">
              <img
                src="/media/card-labels.jpg"
                alt=""
                className="mega-feature-img"
                loading="lazy"
                decoding="async"
              />
              <span className="new-pill">{bi('Try a sample', 'नमूना देखें')}</span>
              <strong>{bi('From purchase to sale', 'खरीद से बिक्री तक')}</strong>
              <p>
                {bi(
                  'Click through every tool on a sample shop.',
                  'नमूना दुकान पर हर टूल चलाकर देखें।',
                )}
              </p>
              <a
                href={home + '/demo'}
                className="mega-feature-cta roll-btn"
                onClick={() => setOpen(false)}
              >
                <RollLabel text={bi('Try the live demo →', 'लाइव डेमो देखें →')} />
              </a>
            </aside>
          </div>
        </div>
      )}

      {mobileOpen && (
        <div id="mobile-nav-drawer" className="mobile-drawer container-shell">
          <a href={home + '/overview'} onClick={() => setMobileOpen(false)}>
            {overviewLabel}
          </a>
          <a href={home + '/demo'} onClick={() => setMobileOpen(false)}>
            {bi('Live demo', 'लाइव डेमो')}
          </a>
          <a href={home + '/how-it-works'} onClick={() => setMobileOpen(false)}>
            {bi('How it works', 'काम का तरीका')}
          </a>
          <a href={anchor('#segments')} onClick={() => setMobileOpen(false)}>
            {bi('Choose your tools', 'सुविधाएँ चुनें')}
          </a>
          <a href={home + '/pricing'} onClick={() => setMobileOpen(false)}>
            {bi('Plans and prices', 'प्लान और कीमतें')}
          </a>
          <a href={`/auth/login?returnTo=${returnTo}`}>{signInLabel}</a>
          <a
            href={NEWVORA_CONTACT.bookingHref}
            target="_blank"
            rel="noreferrer"
            className="mobile-drawer-cta"
          >
            {bi('Book 30-min store demo', '30-मिनट स्टोर डेमो बुक करें')}
          </a>
        </div>
      )}
    </header>
  );
}
