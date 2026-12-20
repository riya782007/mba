import { type ListRate, purchaseRate, type VendorPrice } from './purchase';
import {
  planRestock,
  type RestockOptions,
  type RestockSite,
  type RestockStock,
} from './restock';
import { ErpError, mulDiv, UNIT } from './units';

type Supplier = { vendor: string; code: string; name: string };
export type PlanningPrice = VendorPrice & Supplier;
type Offer = ListRate & Supplier;
type PurchaseGroup = {
  unit: string;
  vendor: string | null;
  code: string | null;
  name: string | null;
  total: number | null;
  lines: {
    item: string;
    sku: string;
    toCode: string;
    qty: number;
    uom: string;
    offers: Offer[];
    amount: number | null;
  }[];
};

export function buildPurchasePlan(
  sites: readonly RestockSite[],
  stock: readonly (RestockStock & { style: string })[],
  prices: readonly PlanningPrice[],
  opts: RestockOptions & { asOf: string },
) {
  const plan = planRestock(sites, stock, opts);
  const styles = new Map(stock.map((r) => [r.item, r.style]));
  const byTarget = new Map<string, PlanningPrice[]>();
  for (const p of prices) {
    const key = p.item ? 'i' + p.item : 's' + p.style;
    const list = byTarget.get(key) ?? [];
    list.push(p);
    byTarget.set(key, list);
  }
  // Resolve SKU overrides within each vendor before comparing vendors.
  const cache = new Map<string, Offer[]>();
  function quotes(id: string) {
    const cached = cache.get(id);
    if (cached) return cached;
    const style = styles.get(id) ?? '';
    const byVendor = new Map<string, PlanningPrice[]>();
    for (const p of [
      ...(byTarget.get('i' + id) ?? []),
      ...(byTarget.get('s' + style) ?? []),
    ]) {
      const list = byVendor.get(p.vendor) ?? [];
      list.push(p);
      byVendor.set(p.vendor, list);
    }
    const offers: Offer[] = [];
    for (const [vendor, list] of byVendor) {
      const rate = purchaseRate(list, { id, style }, opts.asOf);
      const first = list[0];
      if (rate && first)
        offers.push({ ...rate, vendor, name: first.name, code: first.code });
    }
    offers.sort(
      (a, b) =>
        a.rate - b.rate ||
        a.code.localeCompare(b.code) ||
        a.vendor.localeCompare(b.vendor),
    );
    cache.set(id, offers);
    return offers;
  }
  const grouped = new Map<string, PurchaseGroup>();
  let estimated = 0,
    unpriced = 0;
  for (const {
    sku,
    item,
    uom,
    unit,
    code: toCode,
    buy: qty,
  } of plan.forecasts) {
    if (!qty) continue;
    const offers = quotes(item);
    const best = offers[0];
    const key = unit + ':' + (best?.vendor ?? '');
    const group: PurchaseGroup = grouped.get(key) ?? {
      unit,
      vendor: best?.vendor ?? null,
      code: best?.code ?? null,
      name: best?.name ?? null,
      total: best ? 0 : null,
      lines: [],
    };
    const amount = best ? mulDiv(qty, best.rate, UNIT) : null;
    if (amount !== null) {
      estimated += amount;
      if (!Number.isSafeInteger(estimated)) throw new ErpError('OVERFLOW');
      group.total = (group.total ?? 0) + amount;
    } else unpriced++;
    group.lines.push({ sku, item, uom, toCode, qty, offers, amount });
    grouped.set(key, group);
  }
  const groups = [...grouped.values()].sort(
    (a, b) =>
      a.unit.localeCompare(b.unit) ||
      Number(!a.vendor) - Number(!b.vendor) ||
      (a.code ?? '').localeCompare(b.code ?? ''),
  );
  return { ...plan, groups, estimated, unpriced };
}

export type PurchasePlan = ReturnType<typeof buildPurchasePlan>;
