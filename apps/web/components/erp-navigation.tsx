'use client';

import './erp-navigation.css';

import { useLayoutEffect, useRef, useState } from 'react';

type Bi = (en: string, hi: string) => string;
export function reportNames(bi: Bi) {
  return {
    sales: bi('Sales register & margin', 'बिक्री रजिस्टर व मार्जिन'),
    franchise: bi('Franchise sell-through', 'फ्रैंचाइज़ी बिक्री'),
    crossTab: bi('Store × month', 'स्टोर × महीना'),
    stockAge: bi('Stock ageing', 'स्टॉक की उम्र'),
    receivables: bi('Customer dues', 'ग्राहकों का बकाया'),
    payables: bi('Vendor dues', 'वेंडर का बकाया'),
    loyalty: bi('Loyalty reconciliation', 'लॉयल्टी अंकों का मिलान'),
    statements: bi('P&L and balance sheet', 'लाभ-हानि व बैलेंस शीट'),
  };
}
export type Report = keyof ReturnType<typeof reportNames>;

const keys = ['report', 'unit', 'site', 'by', 'from', 'to'] as const;
type Filters = Partial<Record<(typeof keys)[number], string>>;
export function readFilters(tab: string) {
  const p = new URLSearchParams(window.location.search);
  if (p.get('tab') !== tab) return {};
  const f: Filters = {};
  for (const key of keys) {
    const value = p.get(key);
    if (!value) continue;
    if (key === 'from' || key === 'to') {
      const d = new Date(value);
      if (
        !/^\d{4}-\d{2}-\d{2}$/.test(value) ||
        !Number.isFinite(+d) ||
        d.toISOString().slice(0, 10) !== value
      )
        continue;
    }
    f[key] = value;
  }
  return f;
}
export function setAddress(tab: string, filters: Filters = {}, push = false) {
  const url = new URL(window.location.href);
  url.searchParams.set('tab', tab);
  for (const key of keys) {
    const value = filters[key];
    if (value) url.searchParams.set(key, value);
    else url.searchParams.delete(key);
  }
  if (url.href === window.location.href) return;
  if (push) window.history.pushState(null, '', url);
  else window.history.replaceState(null, '', url);
}

type Entry<T> = { tab: T; label: string; report?: Report };
export function CommandBar<T extends string>({
  entries,
  bi,
  open,
}: {
  entries: Entry<T>[];
  bi: Bi;
  open: (tab: T, report?: Report) => void;
}) {
  const modal = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [query, search] = useState('');
  const [index, select] = useState(0);
  function show() {
    if (modal.current?.open) return;
    search('');
    select(0);
    modal.current?.showModal();
    input.current?.focus();
  }
  // Make Ctrl+K available as soon as the Find button is painted.
  useLayoutEffect(() => {
    const shortcut = (e: KeyboardEvent) => {
      if (
        (e.ctrlKey || e.metaKey) &&
        !e.altKey &&
        !e.shiftKey &&
        e.key.toLowerCase() === 'k' &&
        !e.isComposing
      ) {
        e.preventDefault();
        show();
      }
    };
    window.addEventListener('keydown', shortcut);
    return () => window.removeEventListener('keydown', shortcut);
  }, []);
  const matches = entries.filter((e) => {
    const haystack = [
      e.label,
      e.tab,
      e.report,
      e.report && reportNames((en) => en)[e.report],
    ]
      .join(' ')
      .toLowerCase();
    return query
      .trim()
      .toLowerCase()
      .split(/\s+/)
      .every((word) => haystack.includes(word));
  });
  const choose = (entry: Entry<T>) => {
    modal.current?.close();
    open(entry.tab, entry.report);
  };
  const title = bi('Find a screen', 'स्क्रीन खोजें');
  return (
    <>
      <button
        type="button"
        className="erpFind"
        aria-keyshortcuts="Control+k Meta+k"
        onClick={show}
      >
        {title} <kbd>Ctrl K</kbd>
      </button>
      <dialog ref={modal} className="erpCommands" aria-label={title}>
        <label htmlFor="erp-search">{title}</label>
        <button
          type="button"
          className="erpClose"
          onClick={() => modal.current?.close()}
          aria-label={bi('Close', 'बंद करें')}
        >
          ×
        </button>
        <input
          ref={input}
          id="erp-search"
          type="text"
          role="combobox"
          autoComplete="off"
          aria-expanded="true"
          aria-controls="erp-choices"
          aria-activedescendant={
            matches[index] ? 'erp-choice-' + index : undefined
          }
          placeholder={bi('Search screens and reports', 'स्क्रीन और रिपोर्ट खोजें')}
          value={query}
          onChange={(e) => {
            search(e.target.value);
            select(0);
            modal.current?.querySelector('ul')?.scrollTo(0, 0);
          }}
          onKeyDown={(e) => {
            if (!matches.length || e.nativeEvent.isComposing) return;
            if (e.key === 'Enter') {
              e.preventDefault();
              const entry = matches[index];
              if (entry) choose(entry);
            }
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
              e.preventDefault();
              const next =
                (index + (e.key === 'ArrowDown' ? 1 : -1) + matches.length) %
                matches.length;
              select(next);
              document
                .getElementById('erp-choice-' + next)
                ?.scrollIntoView({ block: 'nearest' });
            }
          }}
        />
        <ul role="listbox" id="erp-choices" aria-label={title}>
          {matches.map((entry, i) => (
            <li
              key={entry.report ?? 'tab-' + entry.tab}
              role="option"
              aria-selected={i === index}
              id={'erp-choice-' + i}
              onClick={() => choose(entry)}
            >
              {entry.label}
              <small>
                {entry.report ? bi('Report', 'रिपोर्ट') : bi('Screen', 'स्क्रीन')}
              </small>
            </li>
          ))}
        </ul>
        {!matches.length && (
          <p role="status">
            {bi(
              'No matching screens or reports',
              'कोई स्क्रीन या रिपोर्ट नहीं मिली',
            )}
          </p>
        )}
      </dialog>
    </>
  );
}
