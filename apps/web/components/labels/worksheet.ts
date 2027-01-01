import {
  costFromPrinted,
  type Costing,
  normalize,
  numericDigits,
  readCount,
  readPacketSize,
  suspiciousRates,
} from '@mba/labels';

import {
  checkRow,
  empty,
  money,
  type Row,
  rupees,
  type State,
  supplierItems,
} from './model';

export function goods(line: Row) {
  try {
    const qty = Number(readCount(line.quantity)),
      cost = money(line.cost);
    if (
      !Number.isSafeInteger(qty) ||
      qty < 1 ||
      qty > 99999 ||
      !cost ||
      cost < 1 ||
      qty * cost > 999999999
    )
      return undefined;
    return qty * cost;
  } catch {
    return undefined;
  }
}

export function proposal(
  lines: Row[],
  stock: State['stock'],
  supplier: string,
  common: string,
  markup: string,
  codeNames: boolean,
  selected: Set<number> = new Set(),
) {
  const percent = numericDigits(markup).trim();
  const invalid =
    !!percent && (!/^\d{1,4}$/.test(percent) || Number(percent) > 1000);
  let names = 0,
    prices = 0;
  const next = lines.map((line, i) => {
    if (selected.size && !selected.has(i)) return line;
    let name = line.name;
    if (!name.trim()) {
      if (codeNames && line.article.trim()) {
        const matches = supplierItems(stock, supplier, line);
        // A variant must be chosen in Details if the history is ambiguous.
        if (matches.length === 0) name = line.article.trim();
        else if (matches.length === 1) name = matches[0]?.name ?? name;
      } else if (!codeNames && common.trim()) name = common.trim();
      if (name !== line.name) names++;
    }
    let rate = line.rate;
    if (!invalid && percent && !rate && name.trim()) {
      const { result, bad } = checkRow({ ...line, name }, Number(percent));
      if (result && !bad.size && !result.mismatch) {
        rate = rupees(result.rate);
        prices++;
      }
    }
    return name === line.name && rate === line.rate
      ? line
      : { ...line, name, rate };
  });
  return { next, names, prices, invalid };
}

// Manual fallback. Only append complete, tab-separated rows in a unit the
// trader explicitly selects. Keep printed totals separate for verification.
export function pastedRows(text: string, unit: string, available: number) {
  if (!['piece', 'packet', 'dozen', 'box'].includes(unit)) return;
  const raw = text.replace(/\r\n?/g, '\n').replace(/\n+$/, '').split('\n');
  if (!raw.length || raw.length > available) return;
  const lines: Row[] = [];
  for (const s of raw) {
    const fields = s.split('\t').map((v) => v.trim());
    if (fields.length !== 4 && fields.length !== 5) return;
    const [name = '', article = '', quantity = '', cost = '', amount = ''] =
      fields;
    if (
      (!name && !article) ||
      name.length > 80 ||
      article.length > 80 ||
      !quantity ||
      !cost
    )
      return;
    const row = { ...empty, unit, name, article, quantity, cost, amount };
    if (goods(row) === undefined) return;
    try {
      if (amount && (money(amount) ?? -1) < 0) return;
    } catch {
      return;
    }
    lines.push(row);
  }
  return lines;
}

export function packetPlan(line: Row) {
  const n = Number(readCount(line.quantity));
  const pack =
    line.unit === 'dozen'
      ? 12
      : line.pack
        ? Number(readPacketSize(line.pack))
        : line.unit === 'piece'
          ? 1
          : 0;
  const pieces = line.unit === 'piece' ? n : n * pack;
  if (
    !['piece', 'packet', 'box', 'dozen'].includes(line.unit) ||
    !Number.isSafeInteger(n) ||
    n < 1 ||
    n > 99999 ||
    !Number.isSafeInteger(pack) ||
    pack < 1 ||
    pack > 99999 ||
    pieces > 10000000 ||
    (line.unit === 'dozen' &&
      line.pack &&
      Number(readPacketSize(line.pack)) !== 12)
  )
    return;
  return {
    pieces,
    pack,
    packets: Math.ceil(pieces / pack),
    full: Math.floor(pieces / pack),
    last: pieces % pack,
  };
}

// Select by visible worksheet position. Supplier serials can repeat, contain
// dashes or be blank. Never silently select a partial/out-of-range interval.
export function positions(input: string, length: number) {
  const out = new Set<number>();
  const chunks = numericDigits(input)
    .trim()
    .replace(/\s*(?:-|–|to)\s*/gi, '-')
    .split(/[,\s]+/);
  for (const part of chunks) {
    if (!/^\d{1,3}(-\d{1,3})?$/.test(part)) return;
    const [a = 0, b = a] = part.split('-').map(Number);
    if (a < 1 || b < a || b > length) return;
    for (let i = a; i <= b; i++) out.add(i - 1);
  }
  return out;
}

// One paper row may contain many designs. Keep the printed cost per billed
// unit, total units, packet boundaries and total stickers invariant.
export function splitLine(lines: Row[], index: number, count: number) {
  const line = lines[index];
  if (
    !line ||
    !Number.isInteger(count) ||
    count < 2 ||
    lines.length + count - 1 > 250 ||
    !line.article.trim()
  )
    return;
  const plan = packetPlan(line),
    total = goods(line);
  if (!plan || !total || plan.packets < count) return;
  try {
    if (line.amount && money(line.amount) !== total) return;
  } catch {
    return;
  }
  if (
    line.stickers &&
    ![0, plan.packets].includes(Number(numericDigits(line.stickers)))
  )
    return;
  const used = new Set(lines.map((l) => normalize(l.article)));
  const created: Row[] = [];
  let suffix = 1;
  for (let i = 0; i < count; i++) {
    const n =
      Math.floor(plan.packets / count) + (i < plan.packets % count ? 1 : 0);
    const units =
      line.unit === 'piece'
        ? n * plan.pack -
          (i === count - 1 && plan.last ? plan.pack - plan.last : 0)
        : n;
    let article: string;
    do {
      article = line.article.trim() + '-' + suffix++;
    } while (used.has(normalize(article)));
    const sr = line.sr.trim() ? line.sr.trim() + '-' + (i + 1) : '';
    if (article.length > 80 || sr.length > 80) return;
    const item = {
      ...line,
      sr,
      article,
      quantity: String(units),
      stickers: line.stickers
        ? String(Number(numericDigits(line.stickers)) === 0 ? 0 : n)
        : '',
    };
    // The photograph is of one design. Do not publish it against every split SKU.
    if (i > 0) delete item.photo;
    if (line.amount) item.amount = rupees(goods(item));
    // A split line's printed total no longer matches its quantity.
    if (item.printed !== undefined && line.printedAmount !== undefined) {
      const printed = money(item.printed);
      item.printedAmount = printed
        ? rupees(Number(readCount(item.quantity)) * printed)
        : undefined;
    }
    created.push(item);
  }
  return [...lines.slice(0, index), ...created, ...lines.slice(index + 1)];
}

export function missingSerials(lines: Row[]) {
  const serials = lines.map((l) => numericDigits(l.sr.trim()));
  if (serials.some((s) => !/^\d{1,3}$/.test(s))) return [];
  const values = serials.map(Number);
  if (!values.includes(1) || Math.max(...values) > 250) return [];
  const used = new Set(values);
  return Array.from({ length: Math.max(...values) }, (_, i) => i + 1).filter(
    (i) => !used.has(i),
  );
}

// Rungnna's shorthand uses price per piece even when the count is boxes ×
// pieces. Do not interpret it as the cost per box. Require a visible preview
// and a click/Enter before appending anything to the draft.
export function quickPurchaseLine(text: string, previous?: Row) {
  const words = text
    .trim()
    .replace(/([\d०-९])\s*[x×*]\s*(?=[\d०-९])/gi, '$1x')
    .replace(/([\d०-९])\s*(pcs?|pieces?|nos?)\.?\s+/gi, '$1 ')
    .replace(/\s+₹\s*/g, ' ')
    .split(/\s+/);
  const cost = numericDigits(words.pop() ?? '');
  const count = numericDigits(words.pop() ?? '');
  if (
    !/^\d+(?:\.\d{1,2})?$/.test(cost) ||
    !/^\d{1,5}(x\d{1,5})?$/.test(count) ||
    !words.length
  )
    return;
  const [n = 0, packet = 1] = count.split('x').map(Number);
  if (!packet || n * packet > 99999) return;
  const first = words[0] ?? '';
  const joined = /^([\p{L}\p{M}]{3,})-(\d[\w-]*)$/u.exec(first);
  if (joined) words.splice(0, 1, joined[1] ?? '', joined[2] ?? '');
  const at = words.findIndex((w) => /[\d०-९]/.test(w));
  const article = at < 0 ? '' : words.slice(at).join(' ');
  const carried = at === 0 && !!previous?.name.trim();
  const name = carried
    ? (previous?.name ?? '')
    : words.slice(0, at < 0 ? undefined : at).join(' ');
  if (name.length > 80 || article.length > 80 || (!article && !name)) return;
  const line = {
    ...empty,
    article,
    name,
    quantity: String(n * packet),
    cost,
    unit: 'piece',
    pack: count.includes('x') ? String(packet) : '',
  };
  const total = goods(line);
  if (total === undefined) return;
  return { line, carried, total, stickers: n };
}

const paise = (v: string) => {
  try {
    const n = money(v);
    return n && n > 0 ? n : undefined;
  } catch {
    return undefined;
  }
};

/* Bill costing: cost = printed rate × multiply, less %. Works from the
   printed figures every time, so changing the terms never compounds and a
   second press changes nothing. Untouched rows keep their cost. */
export function costRows(
  lines: Row[],
  c: Costing,
  selected: Set<number> = new Set(),
) {
  let changed = 0,
    priced = 0;
  const next = lines.map((r, i) => {
    if (selected.size && !selected.has(i)) return r;
    const printed = r.printed ?? r.cost,
      base = paise(printed);
    if (!base) return r;
    const cost = rupees(costFromPrinted(base, c)),
      printedAmount = r.printedAmount ?? r.amount,
      total = paise(printedAmount),
      amount =
        total === undefined ? r.amount : rupees(costFromPrinted(total, c));
    if (cost === r.cost && amount === r.amount && r.printed !== undefined)
      return r;
    changed++;
    if (r.rate.trim()) priced++;
    return {
      ...r,
      cost,
      amount,
      printed,
      ...(printedAmount ? { printedAmount } : {}),
    };
  });
  return { next, changed, priced };
}

/** Puts the bill's own costs and totals back on every costed row. */
export function billCosts(lines: Row[]) {
  let changed = 0;
  const next = lines.map((r) => {
    if (r.printed === undefined) return r;
    changed++;
    const { printed, printedAmount, ...rest } = r;
    return {
      ...rest,
      cost: printed,
      amount: printedAmount ?? rest.amount,
    };
  });
  return { next, changed };
}

/** Bill positions (1-based) whose selling price is over 10× the cost. */
export function oddRates(lines: Row[]) {
  return suspiciousRates(
    lines.map((r) => ({ cost: paise(r.cost), rate: paise(r.rate) })),
  ).map((i) => i + 1);
}
