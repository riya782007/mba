import { ErpError, int, isoDate, mulDiv } from './units';

// B2B price lists: Markup / Markdown on RSP or WSP, or a Fixed price, with
// priority-ranked exception rules for overlapping category/brand conditions.

export type Basis = 'rsp' | 'wsp';
export type PriceRule = {
  id: string;
  priority: number; // lower number wins
  from?: string;
  to?: string;
  match: Record<string, string>; // e.g. { category: 'Shirt', brand: 'Brand A' }
} & (
  | { mode: 'fixed'; price: number }
  | { mode: 'markup' | 'markdown'; basis: Basis; bp: number }
);

export interface PricedItem {
  rsp: number;
  wsp: number;
  attrs: Record<string, string>;
}

export function resolveRule(
  item: PricedItem,
  date: string,
  rules: readonly PriceRule[],
): PriceRule | undefined {
  isoDate(date);
  const hits = rules.filter(
    (r) =>
      (!r.from || r.from <= date) &&
      (!r.to || date <= r.to) &&
      Object.entries(r.match).every(([k, v]) => item.attrs[k] === v),
  );
  // Priority, then the more specific rule, then id for a stable answer.
  hits.sort(
    (a, b) =>
      a.priority - b.priority ||
      Object.keys(b.match).length - Object.keys(a.match).length ||
      a.id.localeCompare(b.id),
  );
  const [first] = hits;
  return first;
}

export function netRate(item: PricedItem, rule: PriceRule | undefined): number {
  int(item.rsp, 'rsp');
  int(item.wsp, 'wsp');
  if (!rule) return item.wsp;
  if (rule.mode === 'fixed') return int(rule.price, 'price');
  const base = rule.basis === 'rsp' ? item.rsp : item.wsp;
  int(rule.bp, 'bp');
  if (rule.mode === 'markdown' && rule.bp > 10_000)
    throw new ErpError('MARKDOWN_OVER_100_PERCENT', { rule: rule.id });
  return mulDiv(
    base,
    10_000 + (rule.mode === 'markup' ? rule.bp : -rule.bp),
    10_000,
  );
}

export function priceFor(
  item: PricedItem,
  date: string,
  rules: readonly PriceRule[],
) {
  const rule = resolveRule(item, date, rules);
  return { rule: rule?.id ?? null, rate: netRate(item, rule) };
}

// Run when a price list is saved: two live rules with the same priority and
// the same number of conditions that can match the same item are ambiguous.
export function findConflicts(rules: readonly PriceRule[]) {
  const out: [string, string][] = [];
  rules.forEach((a, i) =>
    rules.slice(i + 1).forEach((b) => {
      const overlapDates =
        (!a.to || !b.from || b.from <= a.to) &&
        (!b.to || !a.from || a.from <= b.to);
      const compatible = Object.entries(a.match).every(
        ([k, v]) => !(k in b.match) || b.match[k] === v,
      );
      if (
        overlapDates &&
        compatible &&
        a.priority === b.priority &&
        Object.keys(a.match).length === Object.keys(b.match).length
      )
        out.push([a.id, b.id]);
    }),
  );
  return out;
}
