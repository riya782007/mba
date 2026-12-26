import './console.css';

import type { ReactNode } from 'react';

import { NEWVORA_CONTACT } from './trader-model';

/** A plain, readable legal page. The text is Newvora's own and changes only with a new version date. */
export function LegalPage({
  title,
  updated,
  children,
}: {
  title: string;
  updated: string;
  children: ReactNode;
}) {
  return (
    <main className="nej standalone legalPage" id="main">
      <p className="legalBack">
        <a href="/plans">← Plans</a>
      </p>
      <h1>{title}</h1>
      <p className="legalUpdated">Last updated {updated}</p>
      {children}
      <footer className="legalContact">
        <h2>Contact</h2>
        <p>
          {NEWVORA_CONTACT.studio}, New Delhi, India ·{' '}
          <a href={'mailto:' + NEWVORA_CONTACT.email}>
            {NEWVORA_CONTACT.email}
          </a>{' '}
          ·{' '}
          <a href={NEWVORA_CONTACT.phoneHref}>{NEWVORA_CONTACT.phoneDisplay}</a>
        </p>
        <p className="planLinks">
          <a href="/terms">Terms of service</a>
          <a href="/privacy">Privacy policy</a>
          <a href="/refunds">Refund policy</a>
        </p>
      </footer>
    </main>
  );
}
