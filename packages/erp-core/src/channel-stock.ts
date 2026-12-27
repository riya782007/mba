// A single warehouse snapshot in whole sellable units. Reserved includes all
// unfulfilled orders exactly once. An empty marketplace cell is an unmapped
// listing, whereas zero means a mapped listing with no units currently shown.
import { parseDelimited } from './import';
import { ErpError } from './units';

export const stockChannels = ['Amazon', 'Flipkart', 'Myntra'] as const;
export const channelHeader = [
  'SKU',
  'Stock',
  'Reserved',
  'Buffer',
  ...stockChannels,
].join(',');
type Listing = {
  name: (typeof stockChannels)[number];
  shown: number;
  target: number;
};

export function channelPlan(text: string) {
  if (text.length > 64000) throw new ErpError('SIZE');
  const [head, ...rows] = parseDelimited(text);
  if (
    head?.map((x) => x.trim().toLowerCase()).join(',') !==
      channelHeader.toLowerCase() ||
    head.length !== 7
  )
    throw new ErpError('HEADER');
  if (!rows.length || rows.length > 500) throw new ErpError('SIZE');
  const seen = new Set<string>();
  const items = rows.map((row, i) => {
    const detail = { row: i + 2 };
    const [sku = '', stock, reserved, buffer, ...counts] = row.map((x) =>
      x.trim(),
    );
    if (
      !/^[\p{L}\p{N}][\p{L}\p{M}\p{N}_. /-]{0,63}$/u.test(sku) ||
      row.length !== 7
    )
      throw new ErpError('ROW', detail);
    const key = sku.normalize('NFKC').toUpperCase();
    if (seen.has(key)) throw new ErpError('DUPLICATE', detail);
    seen.add(key);
    function units(cell?: string) {
      if (!cell || !/^\d{1,8}$/.test(cell)) throw new ErpError('UNITS', detail);
      return Number(cell);
    }
    const onHand = units(stock),
      held = units(reserved),
      safety = units(buffer);
    const free = Math.max(0, onHand - held - safety);
    const listings: Listing[] = stockChannels.flatMap((name, j) =>
      counts[j] === '' ? [] : [{ name, shown: units(counts[j]), target: 0 }],
    );
    if (!listings.length) throw new ErpError('UNMAPPED', detail);
    // Split a single pool. Prefer existing listings on ties to reduce changes.
    const ranked = [...listings].sort((a, b) => b.shown - a.shown);
    ranked.forEach((l, j) => {
      l.target =
        Math.floor(free / ranked.length) + Number(j < free % ranked.length);
    });
    const exposed = listings.reduce((n, l) => n + l.shown, 0);
    return {
      sku,
      onHand,
      held,
      safety,
      free,
      listings,
      excess: Math.max(0, exposed - free),
      shortage: Math.max(0, held - onHand),
    };
  });
  const changes = items.flatMap((item) =>
    item.listings.filter((l) => l.target !== l.shown),
  );
  const cuts = changes.filter((l) => l.target < l.shown).length;
  return {
    items,
    cuts,
    raises: changes.length - cuts,
    excess: items.reduce((n, l) => n + l.excess, 0),
  };
}

// Simulate acknowledgements locally. Re-plan from the latest input every time,
// do not release increases while another listing still needs a reduction.
export function simulateChannelWave(text: string) {
  const { items, cuts } = channelPlan(text);
  return [
    channelHeader,
    ...items.map(({ sku, onHand, held, safety, listings }) =>
      [
        sku,
        onHand,
        held,
        safety,
        ...stockChannels.map((name) => {
          const l = listings.find((x) => x.name === name);
          if (!l) return '';
          return cuts ? Math.min(l.shown, l.target) : l.target;
        }),
      ].join(','),
    ),
  ].join('\n');
}
