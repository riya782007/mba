'use client';

import {
  type ReactNode,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';

export type EntryItem = {
  id: string;
  sku: string;
  style: string;
  size: string;
  colour: string;
  wsp: number;
};
type Props = {
  bi: (en: string, hi: string) => string;
  call: (body: Record<string, unknown>) => Promise<unknown>;
  sales?: boolean;
  pick: (item: EntryItem) => Promise<number> | number;
  children: ReactNode;
};
function edit(input?: HTMLInputElement | null) {
  input?.focus();
  input?.select();
}

// Only intercept keys in the picker and the editable cells. Save, remove,
// alternate-item selectors and other form controls keep native behavior.
export function LineEntry({ bi, call, sales, pick, children }: Props) {
  const root = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const list = useId();
  const request = useRef(0);
  const [q, setQ] = useState('');
  const [items, show] = useState<EntryItem[]>([]);
  const [index, select] = useState(0);
  const [message, say] = useState('');
  const [adding, setAdding] = useState(false);
  const label = sales
    ? bi('Find item by SKU or name', 'SKU या नाम से आइटम खोजें')
    : bi('Add item (SKU, barcode or name)', 'आइटम जोड़ें (SKU, बारकोड या नाम)');
  function search(value: string) {
    const id = ++request.current;
    setQ(value);
    show([]);
    select(0);
    say('');
    if (value.trim().length < 2) return;
    say(bi('Searching…', 'खोज जारी है…'));
    void call({ action: 'lookup', q: value.trim() })
      .then((result) => {
        if (request.current !== id) return;
        const hits = (result as { items: EntryItem[] }).items;
        show(hits);
        say(hits.length ? '' : bi('No matching items', 'कोई आइटम नहीं मिला'));
      })
      .catch(() => {
        if (request.current === id)
          say(bi('Search failed. Try again.', 'खोज विफल। फिर कोशिश करें।'));
      });
  }
  useEffect(() => {
    if (items.length)
      document
        .getElementById(list + index)
        ?.scrollIntoView({ block: 'nearest' });
  }, [index, items, list]);
  // A lookup can finish before the parent commits its new line. Focus only
  // after React has mounted that row, including when an existing SKU is picked.
  const focusRow = useRef<number | null>(null);
  useLayoutEffect(() => {
    if (focusRow.current === null || adding) return;
    const row = root.current?.querySelectorAll('.erpLine')[focusRow.current];
    const quantity = row?.querySelector<HTMLInputElement>('input');
    if (!quantity || quantity.matches(':disabled')) return;
    focusRow.current = null;
    edit(quantity);
  });
  async function add(item: EntryItem) {
    if (adding) return;
    setAdding(true);
    say(bi('Adding item…', 'आइटम जोड़ रहे हैं…'));
    try {
      const row = await pick(item);
      if (row < 0) return;
      focusRow.current = row;
      search('');
    } catch {
      say(
        bi(
          'Could not add this item. Try again.',
          'आइटम नहीं जुड़ा। फिर कोशिश करें।',
        ),
      );
    } finally {
      setAdding(false);
    }
  }
  return (
    <div
      className="erpLines"
      ref={root}
      onKeyDown={(e) => {
        if (
          e.nativeEvent.isComposing ||
          !(e.target instanceof HTMLInputElement) ||
          e.target === input.current
        )
          return;
        const row = e.target.closest('.erpLine');
        if (!row) return;
        const rows = Array.from(e.currentTarget.querySelectorAll('.erpLine'));
        const col = Array.from(row.querySelectorAll('input')).indexOf(e.target);
        if (e.key === 'Escape') {
          e.preventDefault();
          edit(input.current);
          return;
        }
        if (e.altKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
          e.preventDefault();
          const next =
            rows[rows.indexOf(row) + (e.key === 'ArrowDown' ? 1 : -1)];
          edit(next?.querySelectorAll('input')[col]);
        } else if (e.key === 'Enter') {
          e.preventDefault();
          const cells = Array.from(
            e.currentTarget.querySelectorAll<HTMLInputElement>(
              '.erpLine input',
            ),
          );
          edit(
            cells[cells.indexOf(e.target) + (e.shiftKey ? -1 : 1)] ??
              input.current,
          );
        }
      }}
    >
      <label>
        <span>{label}</span>
        <input
          type={sales ? 'search' : 'text'}
          ref={input}
          maxLength={40}
          autoComplete="off"
          value={q}
          readOnly={adding}
          aria-controls={items.length ? list : undefined}
          aria-activedescendant={items.length ? list + index : undefined}
          onChange={(e) => search(e.target.value)}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing) return;
            if (e.key === 'Enter') {
              e.preventDefault();
              const hit = items[index];
              if (hit) void add(hit);
            } else if (e.key === 'Escape' && !adding) {
              e.preventDefault();
              search('');
            } else if (
              items.length &&
              (e.key === 'ArrowUp' || e.key === 'ArrowDown')
            ) {
              e.preventDefault();
              select(
                (index + (e.key === 'ArrowDown' ? 1 : -1) + items.length) %
                  items.length,
              );
            }
          }}
        />
      </label>
      <small>
        {bi(
          '↑ ↓ choose · Enter adds or moves forward · Shift+Enter moves back · Esc returns to search',
          '↑ ↓ चुनें · Enter जोड़ें या आगे जाएँ · Shift+Enter पीछे · Esc खोज पर लौटें',
        )}
      </small>
      {message && <small role="status">{message}</small>}
      {items.length > 0 && (
        <div id={list} className="nejList posHits">
          {items.map((item, i) => (
            <button
              type="button"
              key={item.id}
              id={list + i}
              className="erpRow"
              aria-pressed={i === index}
              disabled={adding}
              onClick={() => void add(item)}
            >
              <b>{item.sku}</b>
              <span>{item.style}</span>
              {!sales && (
                <span>
                  {item.size} · {item.colour}
                </span>
              )}
            </button>
          ))}
        </div>
      )}
      {children}
    </div>
  );
}
