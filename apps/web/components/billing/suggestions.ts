import type { RackStock } from '@mba/billing';

export function itemMatches(products: RackStock[], query: string) {
  const q = query.trim().toLowerCase();
  if (!q) return products;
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
  }
  return exact.concat(starts, other);
}
