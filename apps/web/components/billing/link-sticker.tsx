import { legacySticker, matchesSticker, type RackStock } from '@mba/billing';
import { useState } from 'react';

import { Amount, rupees } from './common';
import { itemMatches } from './suggestions';

export function LinkSticker({
  raw,
  tag,
  stock,
  hi,
  priceOf,
  save,
}: {
  raw: string;
  tag: ReturnType<typeof legacySticker>;
  stock: RackStock[];
  hi: boolean;
  priceOf: (p: RackStock) => number;
  save: (p: RackStock, pieces: number, rate: number) => void;
}) {
  const [q, search] = useState(''),
    [id, choose] = useState(''),
    [qty, count] = useState(String(tag?.pieces ?? 1)),
    [rate, price] = useState(tag?.rate ?? 0);
  const key = (p: RackStock) => p.variant + '/' + p.rack;
  const options = itemMatches(stock, q).slice(0, 60);
  const picked = options.find((p) => key(p) === id);
  const pieces = Number(qty);
  const ok =
    picked &&
    tag &&
    matchesSticker(tag, pieces, rate) &&
    pieces <= picked.pieces;
  const bi = (a: string, b: string) => (hi ? b : a);
  if (!tag) return null;
  return (
    <section className="link-sticker">
      <strong>
        {bi('Link old sticker', 'पुराना स्टिकर जोड़ें')} · <bdi>{raw}</bdi>
      </strong>
      <div className="fields">
        <label>
          {bi('Find item', 'आइटम खोजें')}
          <input
            type="search"
            value={q}
            onChange={(e) => {
              search(e.target.value);
              choose('');
              price(tag.rate ?? 0);
            }}
          />
        </label>
        <label>
          {bi('Item and rack', 'आइटम और रैक')}
          <select
            value={id}
            onChange={(e) => {
              choose(e.target.value);
              const p = options.find((x) => key(x) === e.target.value);
              price(tag.rate ?? (p ? priceOf(p) : 0));
            }}
          >
            <option value="">{bi('Choose a match', 'सही आइटम चुनें')}</option>
            {options.map((p) => (
              <option key={key(p)} value={key(p)}>
                {p.sku} · {p.name} {p.colour} · {p.location} ({p.pieces})
              </option>
            ))}
          </select>
        </label>
        <label>
          {bi('Pieces per sticker', 'प्रति स्टिकर पीस')}
          <input
            inputMode="numeric"
            value={qty}
            maxLength={5}
            disabled={tag.pieces !== 1}
            onChange={(e) => {
              if (/^\d*$/.test(e.target.value)) count(e.target.value);
            }}
          />
        </label>
        <Amount
          name={bi('Fixed ₹ per piece', 'प्रति पीस तय ₹')}
          value={rate}
          set={price}
          disabled={tag.rate !== undefined}
        />
      </div>
      <div className="pair">
        <output>
          {ok
            ? pieces + ' × ' + rupees(rate) + ' = ' + rupees(pieces * rate)
            : picked && pieces > picked.pieces
              ? bi('Not enough in this rack', 'रैक में इतने पीस नहीं हैं')
              : bi('Check the pack and price', 'पैक और दाम जाँचें')}
        </output>
        <button
          type="button"
          disabled={!ok}
          onClick={() => {
            if (picked && ok) save(picked, pieces, rate);
          }}
        >
          {bi('Save sticker & add', 'स्टिकर सहेजें और जोड़ें')}
        </button>
      </div>
      <small>
        {bi(
          'This price stays fixed for this sticker across counters and price lists.',
          'इस स्टिकर का दाम सभी काउंटर और मूल्य सूचियों में तय रहेगा।',
        )}
      </small>
    </section>
  );
}
