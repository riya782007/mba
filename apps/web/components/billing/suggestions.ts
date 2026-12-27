import type { RackStock } from '@mba/billing';
import { haystackOf, matchWords } from '@mba/pricing';
const index = new WeakMap<RackStock, ReturnType<typeof haystackOf>>();
function indexed(p: RackStock) {
  let hay = index.get(p);
  if (!hay) {
    hay = haystackOf({
      name: p.name,
      sku: p.sku,
      colour: p.colour,
      style: p.article,
    });
    index.set(p, hay);
  }
  return hay;
}
export function itemMatches(
  products: RackStock[],
  query: string,
  translated = true,
) {
  const q = query.trim().toLowerCase();
  if (!q) return products;
  const match = matchWords(q);
  const exact: RackStock[] = [],
    starts: RackStock[] = [],
    other: RackStock[] = [];
  for (const p of products) {
    const sku = p.sku.toLowerCase(),
      article = p.article.toLowerCase(),
      name = p.name.toLowerCase();
    if (sku === q || article === q) exact.push(p);
    else if (sku.startsWith(q) || article.startsWith(q) || name.startsWith(q))
      starts.push(p);
    else if (
      [name, sku, article, p.colour].join(' ').toLowerCase().includes(q) ||
      (q.length > 1 &&
        (name.match(/[\p{L}\p{N}][\p{L}\p{N}\p{M}]*/gu) ?? [])
          .map((w) => w[0])
          .join('')
          .startsWith(q))
    )
      other.push(p);
    else if (translated && match(indexed(p))) other.push(p);
  }
  return exact.concat(starts, other);
}
