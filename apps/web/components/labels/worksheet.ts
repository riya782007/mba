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

// Yogendra (1 Jan): bills give one quantity, the goods come in colours.
// Hindi and common shop words for colours, saved in English so labels,
// search and the catalogue agree whichever language was typed.
const COLOUR_WORDS: Record<string, string> = {
  हरा: 'green',
  हरी: 'green',
  हरे: 'green',
  लाल: 'red',
  मैरून: 'maroon',
  मरून: 'maroon',
  नीला: 'blue',
  नीली: 'blue',
  नीले: 'blue',
  पीला: 'yellow',
  पीली: 'yellow',
  काला: 'black',
  काली: 'black',
  सफेद: 'white',
  सफ़ेद: 'white',
  गुलाबी: 'pink',
  रानी: 'rani pink',
  सुनहरा: 'golden',
  सुनहरी: 'golden',
  गोल्डन: 'golden',
  चांदी: 'silver',
  चाँदी: 'silver',
  सिल्वर: 'silver',
  बैंगनी: 'purple',
  जामुनी: 'purple',
  नारंगी: 'orange',
  संतरी: 'orange',
  भूरा: 'brown',
  फिरोज़ी: 'firozi',
  फिरोजी: 'firozi',
  पीच: 'peach',
  क्रीम: 'cream',
  मल्टी: 'multi',
  मोती: 'pearl',
  ऑक्सीडाइज़्ड: 'oxidised',
  रोज़: 'rose gold',
  कॉपर: 'copper',
  तांबा: 'copper',
  मेहरून: 'maroon',
};

export type ColourPart = { colour: string; quantity: number };

/** "green 2, maroon 4", "2 green 4 maroon" or "हरा 2 मैरून 4" as colour counts. */
export function parseColours(text: string): ColourPart[] | undefined {
  const flat = numericDigits(text)
    .replace(/[,;+&/]|\band\b|\bऔर\b/gi, ' ')
    .replace(/\s*[:=x×-]\s*(?=\d)/g, ' ')
    .trim();
  if (!flat) return;
  const tokens = flat.split(/\s+/);
  const parts: ColourPart[] = [];
  const add = (name: string, n: number) => {
    const key = name.trim().toLowerCase();
    const colour = COLOUR_WORDS[name.trim()] ?? key;
    if (!colour || !Number.isSafeInteger(n) || n < 1) return false;
    const same = parts.find((p) => p.colour === colour);
    if (same) same.quantity += n;
    else parts.push({ colour: colour.slice(0, 40), quantity: n });
    return true;
  };
  const isNumber = (t: string) => /^\d+$/.test(t);
  // Either "green 2 maroon 4" or "2 green 4 maroon", not a mix.
  const numberFirst = isNumber(tokens[0] ?? '');
  let words: string[] = [];
  let count: number | undefined;
  for (const t of tokens) {
    if (isNumber(t)) {
      if (numberFirst) {
        if (count !== undefined && !add(words.join(' '), count)) return;
        if (count !== undefined && !words.length) return;
        count = Number(t);
        words = [];
      } else {
        if (!words.length || !add(words.join(' '), Number(t))) return;
        words = [];
      }
    } else words.push(t);
  }
  if (numberFirst) {
    if (count === undefined || !words.length || !add(words.join(' '), count))
      return;
    words = [];
  }
  if (words.length || parts.length < 1) return;
  return parts;
}

/**
 * One bill row as one row per colour: same article, item and cost per unit;
 * each colour becomes its own catalogue variant with its own barcode. The
 * counts are in the row's unit and must add up to the billed quantity.
 */
export function splitColours(lines: Row[], index: number, parts: ColourPart[]) {
  const line = lines[index];
  if (!line || !parts.length || lines.length + parts.length - 1 > 250) return;
  const billed = Number(readCount(line.quantity));
  const counted = parts.reduce((a, p) => a + p.quantity, 0);
  if (!Number.isSafeInteger(billed) || billed < 1 || counted !== billed)
    return { billed, counted };
  if (new Set(parts.map((p) => normalize(p.colour))).size !== parts.length)
    return;
  const created = parts.map((p, i) => {
    const item: Row = {
      ...line,
      colour: p.colour,
      quantity: String(p.quantity),
      // Labels follow packs again for each colour, unless the row printed none.
      stickers:
        Number(numericDigits(line.stickers)) === 0 && line.stickers ? '0' : '',
    };
    if (i > 0) delete item.photo;
    if (line.amount) item.amount = rupees(goods(item));
    if (item.printed !== undefined && line.printedAmount !== undefined) {
      const printed = money(item.printed);
      item.printedAmount = printed ? rupees(p.quantity * printed) : undefined;
    }
    return item;
  });
  return [...lines.slice(0, index), ...created, ...lines.slice(index + 1)];
}

// Own codes (Yogendra, 1 Jan): supplier code + item code + running number,
// e.g. Best Art (BS) + Kundan Necklace (KN) + 001 = BSKN001.
const FILLER = new Set([
  'jewellery',
  'jewelry',
  'jewellers',
  'jewelers',
  'jewels',
  'gems',
  'traders',
  'trading',
  'enterprises',
  'enterprise',
  'company',
  'co',
  'pvt',
  'private',
  'ltd',
  'limited',
  'llp',
  'and',
  'the',
  'of',
  'imitation',
  'fashion',
  'collection',
  'collections',
  'store',
  'stores',
  'shop',
  'house',
  'india',
  'creations',
  'industries',
  'exports',
  'international',
  'sons',
  'brothers',
]);
const initials = (text: string, fallback: number) => {
  const words = text
    .normalize('NFKD')
    .replace(/[^A-Za-z0-9 ]+/g, ' ')
    .split(/\s+/)
    .filter(Boolean);
  const useful = words.filter((w) => !FILLER.has(w.toLowerCase()));
  const list = useful.length ? useful : words;
  if (!list.length) return '';
  if (list.length === 1)
    return (list[0] ?? '').slice(0, fallback).toUpperCase();
  return list
    .slice(0, 3)
    .map((w) => w[0])
    .join('')
    .toUpperCase();
};
/** A supplier code suggestion: Best Art Jewellery → BA. Empty for non-Latin names. */
export const suggestSupplierCode = (supplier: string) => initials(supplier, 2);
/** An item code suggestion: Kundan Necklace → KN, Earrings → EA. */
export const suggestItemCode = (item: string) => initials(item, 2);

export type OwnCodes = {
  supplier: string;
  /** Item code by normalized item name. */
  items: Record<string, string>;
  /** Codes already given to the supplier's numbers (normalized). */
  known: Record<string, string>;
  /** Next free number for each prefix. */
  next: Record<string, number>;
  digits?: number;
};

/** The prefix each row's new code would use, for the lookup. */
export function ownPrefixes(
  lines: Row[],
  supplier: string,
  items: Record<string, string>,
) {
  return [
    ...new Set(
      lines.flatMap((l) => {
        const item = items[normalize(l.name)];
        return supplier && item ? [supplier + item] : [];
      }),
    ),
  ];
}

/**
 * Puts the shop's own codes in the article column and keeps the supplier's
 * number with each row. A number bought before keeps its code; rows of one
 * supplier number (colours of one design) share one code; other rows each get
 * the next number. Rows whose item has no code are left as they are.
 */
export function applyOwnCodes(lines: Row[], c: OwnCodes) {
  const digits = c.digits ?? 3;
  const next = { ...c.next };
  const given = new Map<string, string>();
  const missing = new Set<string>();
  let changed = 0;
  const out = lines.map((l) => {
    const theirs = (l.supplierArticle ?? l.article).trim();
    const item = c.items[normalize(l.name)];
    const key = theirs
      ? 'a:' + normalize(theirs)
      : 'n:' + normalize(l.name) + '|' + l.cost.trim();
    let code = theirs ? c.known[normalize(theirs)] : undefined;
    code ??= given.get(key);
    if (!code) {
      if (!c.supplier || !item) {
        if (l.name.trim()) missing.add(l.name.trim());
        return l;
      }
      const prefix = c.supplier + item;
      const n = next[prefix] ?? 1;
      next[prefix] = n + 1;
      code = prefix + String(n).padStart(digits, '0');
    }
    given.set(key, code);
    if (l.article === code && l.supplierArticle !== undefined) return l;
    changed++;
    return { ...l, article: code, supplierArticle: theirs };
  });
  return { lines: out, changed, missing: [...missing] };
}

/** Puts the supplier's numbers back in the article column. */
export function supplierNumbers(lines: Row[]) {
  return lines.map((l) => {
    if (l.supplierArticle === undefined) return l;
    const { supplierArticle, ...rest } = l;
    return { ...rest, article: supplierArticle };
  });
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
