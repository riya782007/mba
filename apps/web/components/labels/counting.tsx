'use client';

import type { LabelCommand } from '@mba/labels';
import { useEffect, useState } from 'react';

import { parseColours } from './worksheet';

/**
 * Counting at the counter. The owner sends a priced bill here; staff who may
 * only print labels see the items and quantities (never the supplier, bill or
 * money), split each line by colour as they unpack, and save. The server
 * applies their split to the owner's priced bill and queues the stickers.
 */
type Line = {
  line: number;
  name: string;
  article: string;
  colour: string;
  quantity: number;
  unit: string;
};
type Bill = { id: string; at: string; lines: Line[] };
type Api = (body: LabelCommand) => Promise<unknown>;
type Bi = (en: string, hi: string) => string;

const when = (at: string) => {
  const d = new Date(at);
  return Number.isNaN(d.getTime())
    ? ''
    : d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
};

function check(text: string, quantity: number) {
  if (!text.trim()) return { ok: true, parts: undefined, sum: quantity };
  const parts = parseColours(text);
  const sum = parts?.reduce((n, p) => n + p.quantity, 0) ?? 0;
  return { ok: !!parts && sum === quantity, parts, sum };
}

export function BillsToCount({
  api,
  counter,
  version,
  bi,
  busy,
  owner,
  onCounted,
  onTakenBack,
  refreshKey,
}: {
  api: Api;
  counter: string;
  version: number;
  bi: Bi;
  busy: boolean;
  /** The owner sees their own waiting bills with Take back, not the count form. */
  owner?: boolean;
  onCounted: (result: { pieces: number; stickers: number }) => void;
  /** Receives { input, sheet? } from the server. */
  onTakenBack?: (back: unknown) => void;
  refreshKey?: unknown;
}) {
  const [bills, setBills] = useState<Bill[]>();
  const [text, setText] = useState<Record<string, string>>({});
  const [error, setError] = useState('');
  const [working, setWorking] = useState(false);

  useEffect(() => {
    let live = true;
    const load = () =>
      void api({ action: 'counting', counter })
        .then((r) => live && setBills((r as { bills: Bill[] }).bills))
        .catch(() => live && setBills((b) => b ?? []));
    load();
    // Staff wait for the owner's bills: look again every 45 s while open.
    // Typed splits are kept by bill and line, so a refresh never clears them.
    const timer = owner ? undefined : setInterval(load, 45000);
    return () => {
      live = false;
      if (timer) clearInterval(timer);
    };
  }, [api, counter, refreshKey, owner]);

  if (!bills?.length) return null;

  const run = async (task: () => Promise<void>) => {
    setWorking(true);
    setError('');
    try {
      await task();
    } catch (e) {
      const code = (e as { code?: string })?.code;
      setError(
        code === 'COUNT_MISMATCH'
          ? bi(
              'A colour split does not add up to the billed quantity. Check the red lines.',
              'किसी लाइन में रंगों का जोड़ बिल की मात्रा से मेल नहीं खाता। लाल लाइनें देखें।',
            )
          : bi(
              'Could not save. Check the connection and try again; nothing was printed.',
              'सेव नहीं हुआ। कनेक्शन देखकर फिर कोशिश करें; कुछ भी प्रिंट नहीं हुआ।',
            ),
      );
    } finally {
      setWorking(false);
    }
  };

  return (
    <section
      className="box counting"
      aria-label={bi('Bills to count', 'गिनने के बिल')}
    >
      <h2>
        {owner
          ? bi('Waiting at the counter', 'काउंटर पर गिनती बाकी')
          : bi('Bills to count', 'गिनने के बिल')}
      </h2>
      <p className="muted">
        {owner
          ? bi(
              'Staff see only items and quantities, never the supplier or prices. Take a bill back to change it.',
              'स्टाफ को केवल आइटम और मात्रा दिखती है, सप्लायर या दाम नहीं। बदलना हो तो बिल वापस लें।',
            )
          : bi(
              'Unpack, count, and write colours if a line came in mixed (green 2, maroon 4). Leave it empty if it matches.',
              'माल खोलें, गिनें, और लाइन में रंग मिले-जुले हों तो लिखें (हरा 2, मैरून 4)। मेल खाए तो खाली छोड़ें।',
            )}
      </p>
      {bills.map((bill, n) => {
        const checks = bill.lines.map((l) =>
          check(text[bill.id + ':' + l.line] ?? '', l.quantity),
        );
        const ready = checks.every((c) => c.ok);
        const pieces = bill.lines.reduce((s, l) => s + l.quantity, 0);
        return (
          <article className="count-bill" key={bill.id}>
            <header>
              <strong>
                {bi('Bill', 'बिल')} {n + 1}
              </strong>
              <span className="muted">
                {bill.lines.length} {bi('lines', 'लाइनें')} · {pieces}{' '}
                {bi('pieces', 'पीस')} · {bi('sent', 'भेजा')} {when(bill.at)}
              </span>
            </header>
            <ol className="count-lines">
              {bill.lines.map((l, i) => {
                const key = bill.id + ':' + l.line,
                  c = checks[i] ?? {
                    ok: true,
                    parts: undefined,
                    sum: l.quantity,
                  },
                  typed = !!(text[key] ?? '').trim();
                return (
                  <li key={key}>
                    <span className="count-item">
                      <b>{l.name}</b>
                      <small>
                        {l.article}
                        {l.colour ? ' · ' + l.colour : ''}
                      </small>
                    </span>
                    <span className="count-qty">
                      {l.quantity} {l.unit}
                    </span>
                    {!owner && (
                      <label className="count-split">
                        <input
                          aria-label={bi('Colours for', 'रंग:') + ' ' + l.name}
                          value={text[key] ?? ''}
                          placeholder={bi(
                            'as billed, or green 2, maroon 4',
                            'जैसा बिल में, या हरा 2, मैरून 4',
                          )}
                          aria-invalid={!c.ok}
                          onChange={(e) =>
                            setText({ ...text, [key]: e.target.value })
                          }
                        />
                        {typed && (
                          <output
                            className={c.ok ? 'colour-ok' : 'colour-wait'}
                          >
                            {c.parts
                              ? c.parts
                                  .map((p) => p.colour + ' ' + p.quantity)
                                  .join(' · ') +
                                ` = ${c.sum} / ${l.quantity}` +
                                (c.ok ? ' ✓' : '')
                              : bi('write colour and count', 'रंग और गिनती लिखें')}
                          </output>
                        )}
                      </label>
                    )}
                  </li>
                );
              })}
            </ol>
            <div className="count-actions">
              {owner ? (
                <button
                  disabled={busy || working}
                  onClick={() =>
                    void run(async () => {
                      const back = await api({
                        action: 'takeBack',
                        id: bill.id,
                      });
                      setBills(bills.filter((b) => b.id !== bill.id));
                      onTakenBack?.(back);
                    })
                  }
                >
                  {bi('Take back to edit', 'बदलने के लिए वापस लें')}
                </button>
              ) : (
                <button
                  className="strong"
                  disabled={busy || working || !ready}
                  onClick={() =>
                    void run(async () => {
                      const splits = bill.lines.flatMap((l, i) => {
                        const parts = checks[i]?.parts;
                        return parts && parts.length
                          ? [{ line: l.line, colours: parts }]
                          : [];
                      });
                      const done = (await api({
                        action: 'counted',
                        id: bill.id,
                        version,
                        counter,
                        splits,
                      })) as { pieces: number; stickers: number };
                      setBills(bills.filter((b) => b.id !== bill.id));
                      onCounted(done);
                    })
                  }
                >
                  {bi('Counted – save & print', 'गिनती पूरी – सेव और प्रिंट')}
                </button>
              )}
            </div>
          </article>
        );
      })}
      {error && (
        <p role="alert" className="warn">
          {error}
        </p>
      )}
    </section>
  );
}
