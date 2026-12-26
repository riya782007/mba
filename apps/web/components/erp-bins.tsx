'use client';

import { useEffect, useState } from 'react';

import { Table } from './erp-gst';

// Warehouse bins: shelf locations inside a site. Put stock away into a bin,
// move it between bins, pick it out, and see where each item sits. Bins
// show where stock is; the site's stock stays the record of what is on hand.

type Bi = (en: string, hi: string) => string;
type Call = (body: Record<string, unknown>) => Promise<unknown>;
type Site = { id: string; code: string; name?: string; kind?: string };
type Bin = {
  id: string;
  code: string;
  zone: string | null;
  active: boolean;
  pieces: string;
};
type Row = {
  item: string;
  sku: string;
  style: string;
  onHand: string;
  binned: string;
  unbinned: string;
  over: string | null;
  bins: { code: string; qty: string }[];
};

const KINDS = new Set([
  'warehouse',
  'distribution_center',
  'store_coco',
  'store_fofo',
  'shop_in_shop',
  'head_office',
]);
const errorCode = (e: unknown) =>
  e && typeof e === 'object' && 'code' in e ? String(e.code) : '';
const pcs = (milli: string | number) =>
  (Number(milli) / 1000).toLocaleString('en-IN');

export function BinsCard({
  bi,
  sites,
  call,
}: {
  bi: Bi;
  sites: Site[];
  call: Call;
}) {
  const places = sites.filter((s) => s.kind && KINDS.has(s.kind));
  const [site, setSite] = useState(
    places.find((s) => s.kind === 'warehouse')?.id ?? places[0]?.id ?? '',
  );
  const [bins, setBins] = useState<Bin[]>([]),
    [stock, setStock] = useState<Row[]>([]),
    [q, setQ] = useState(''),
    [code, setCode] = useState(''),
    [zone, setZone] = useState(''),
    [move, setMove] = useState({ item: '', from: '', to: '', qty: '1' }),
    [msg, say] = useState(''),
    [busy, wait] = useState(false);
  const PROBLEM: Record<string, string> = {
    DUPLICATE: bi('This bin code is already used here.', 'यह बिन कोड पहले से है।'),
    NOT_ENOUGH_UNBINNED: bi(
      'Not that many pieces are waiting to be put away.',
      'इतने पीस रखने के लिए बाकी नहीं हैं।',
    ),
    BIN_SHORT: bi(
      'That bin does not hold that many pieces.',
      'उस बिन में इतने पीस नहीं हैं।',
    ),
    BIN_INACTIVE: bi('That bin is switched off.', 'वह बिन बंद है।'),
    BIN_NOT_EMPTY: bi(
      'Empty the bin before switching it off.',
      'बंद करने से पहले बिन खाली करें।',
    ),
    FORBIDDEN: bi(
      'Only the owner or an admin can do this.',
      'यह केवल मालिक या एडमिन कर सकते हैं।',
    ),
  };
  const load = async (where = site, search = q) => {
    if (!where) return;
    const [b, s] = await Promise.all([
      call({ action: 'bins', site: where, all: true }),
      call({ action: 'binStock', site: where, q: search.trim() }),
    ]);
    setBins((b as { bins: Bin[] }).bins);
    setStock((s as { stock: Row[] }).stock);
  };
  useEffect(() => {
    load().catch(() => say(bi('Could not load bins', 'बिन नहीं खुले')));
  }, [site]);
  const act = async (f: () => Promise<void>, fallback: string) => {
    wait(true);
    say('');
    try {
      await f();
      await load();
    } catch (e) {
      say(PROBLEM[errorCode(e)] ?? fallback);
    } finally {
      wait(false);
    }
  };
  const live = bins.filter((b) => b.active);
  const addBin = () =>
    act(
      async () => {
        await call({
          action: 'bin',
          site,
          code,
          ...(zone.trim() ? { zone: zone.trim() } : {}),
        });
        setCode('');
        setZone('');
        say(bi('Bin added', 'बिन जोड़ा'));
      },
      bi('Could not add the bin', 'बिन नहीं जुड़ा'),
    );
  const toggle = (b: Bin) =>
    act(
      async () => {
        await call({
          action: 'bin',
          id: b.id,
          site,
          code: b.code,
          ...(b.zone ? { zone: b.zone } : {}),
          active: !b.active,
        });
      },
      bi('Could not save the change', 'बदलाव सेव नहीं हुआ'),
    );
  const doMove = () =>
    act(
      async () => {
        await call({
          action: 'binMove',
          site,
          item: move.item,
          ...(move.from ? { from: move.from } : {}),
          ...(move.to ? { to: move.to } : {}),
          qty: Math.round(Number(move.qty) * 1000),
        });
        setMove((m) => ({ ...m, qty: '1' }));
        say(bi('Stock moved', 'स्टॉक बदला'));
      },
      bi('Could not move the stock', 'स्टॉक नहीं बदला'),
    );
  const chosen = stock.find((r) => r.item === move.item);
  const canMove =
    !busy &&
    !!move.item &&
    (move.from || move.to) &&
    move.from !== move.to &&
    Number(move.qty) > 0;
  return (
    <section className="nejCard">
      <h3>{bi('Bins', 'बिन')}</h3>
      <p>
        {bi(
          'Shelf and rack locations inside a store or warehouse. Put stock away into a bin when it arrives and pick it out when it leaves.',
          'स्टोर या गोदाम के अंदर शेल्फ और रैक। माल आने पर बिन में रखें और जाते समय निकालें।',
        )}
      </p>
      {places.length > 1 && (
        <label>
          {bi('Store or warehouse', 'स्टोर या गोदाम')}
          <select value={site} onChange={(e) => setSite(e.target.value)}>
            {places.map((s) => (
              <option key={s.id} value={s.id}>
                {s.code} {s.name ?? ''}
              </option>
            ))}
          </select>
        </label>
      )}
      <Table
        label={bi('Bin list', 'बिन सूची')}
        head={[
          bi('Bin', 'बिन'),
          bi('Zone', 'ज़ोन'),
          bi('Pieces', 'पीस'),
          bi('Status', 'स्थिति'),
          '',
        ]}
        rows={bins.map((b) => [
          <b key="c">{b.code}</b>,
          b.zone ?? '',
          pcs(b.pieces),
          b.active ? bi('In use', 'चालू') : bi('Switched off', 'बंद'),
          <button
            key="t"
            type="button"
            disabled={busy}
            aria-label={
              b.active
                ? bi(`Switch off bin ${b.code}`, `बिन ${b.code} बंद करें`)
                : bi(`Switch on bin ${b.code}`, `बिन ${b.code} चालू करें`)
            }
            onClick={() => toggle(b)}
          >
            {b.active ? bi('Switch off', 'बंद करें') : bi('Switch on', 'चालू करें')}
          </button>,
        ])}
        empty={bi('No bins here yet.', 'यहाँ अभी कोई बिन नहीं।')}
      />
      <div className="erpRow">
        <label>
          {bi('Bin code', 'बिन कोड')}
          <input
            value={code}
            maxLength={16}
            placeholder="A-01"
            onChange={(e) =>
              setCode(e.target.value.toUpperCase().replace(/[^A-Z0-9-]/g, ''))
            }
          />
        </label>
        <label>
          {bi('Zone (optional)', 'ज़ोन (वैकल्पिक)')}
          <input
            value={zone}
            maxLength={40}
            onChange={(e) => setZone(e.target.value)}
          />
        </label>
        <button
          type="button"
          disabled={busy || !code || !site}
          onClick={addBin}
        >
          {bi('Add bin', 'बिन जोड़ें')}
        </button>
      </div>

      <h4>{bi('Where stock sits', 'स्टॉक कहाँ रखा है')}</h4>
      <div className="erpRow">
        <label>
          {bi('Find an item', 'आइटम खोजें')}
          <input
            type="search"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') void load(site, q);
            }}
          />
        </label>
        <button type="button" onClick={() => void load(site, q)}>
          {bi('Search', 'खोजें')}
        </button>
      </div>
      <Table
        label={bi('Stock by bin', 'बिन के अनुसार स्टॉक')}
        head={[
          bi('Item', 'आइटम'),
          bi('On hand', 'मौजूद'),
          bi('Not in a bin', 'बिन में नहीं'),
          bi('Bins', 'बिन'),
        ]}
        rows={stock.map((r) => [
          <span key="i">
            <b>{r.sku}</b> {r.style}
            {r.over && (
              <small className="erpWarn">
                {' '}
                {bi(
                  `Bins show ${pcs(r.over)} more than on hand; pick them out`,
                  `बिन में ${pcs(r.over)} ज़्यादा दिख रहे हैं; निकालें`,
                )}
              </small>
            )}
          </span>,
          pcs(r.onHand),
          pcs(r.unbinned),
          r.bins.map((b) => `${b.code}: ${pcs(b.qty)}`).join(', '),
        ])}
        empty={bi('No stock here.', 'यहाँ कोई स्टॉक नहीं।')}
      />

      <h4>{bi('Move stock', 'स्टॉक बदलें')}</h4>
      <div className="erpRow">
        <label>
          {bi('Item', 'आइटम')}
          <select
            value={move.item}
            onChange={(e) => setMove((m) => ({ ...m, item: e.target.value }))}
          >
            <option value="">{bi('Choose', 'चुनें')}</option>
            {stock.map((r) => (
              <option key={r.item} value={r.item}>
                {r.sku}
              </option>
            ))}
          </select>
        </label>
        <label>
          {bi('From', 'से')}
          <select
            value={move.from}
            onChange={(e) => setMove((m) => ({ ...m, from: e.target.value }))}
          >
            <option value="">
              {bi('Not in a bin', 'बिन में नहीं')}
              {chosen ? ` (${pcs(chosen.unbinned)})` : ''}
            </option>
            {bins
              .filter((b) => chosen?.bins.some((h) => h.code === b.code))
              .map((b) => (
                <option key={b.id} value={b.id}>
                  {b.code} (
                  {pcs(chosen?.bins.find((h) => h.code === b.code)?.qty ?? 0)})
                </option>
              ))}
          </select>
        </label>
        <label>
          {bi('To', 'तक')}
          <select
            value={move.to}
            onChange={(e) => setMove((m) => ({ ...m, to: e.target.value }))}
          >
            <option value="">{bi('Pick out of the bin', 'बिन से निकालें')}</option>
            {live.map((b) => (
              <option key={b.id} value={b.id}>
                {b.code}
              </option>
            ))}
          </select>
        </label>
        <label>
          {bi('Pieces', 'पीस')}
          <input
            type="number"
            min={1}
            step={1}
            value={move.qty}
            onChange={(e) => setMove((m) => ({ ...m, qty: e.target.value }))}
          />
        </label>
        <button type="button" disabled={!canMove} onClick={doMove}>
          {bi('Move', 'बदलें')}
        </button>
      </div>
      {msg && <p role="status">{msg}</p>}
    </section>
  );
}
