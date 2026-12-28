/**
 * Storefront product search — jewellery-aware matching used by /search.
 *
 * Shoppers type the way they talk ("Watch", "gold jhumka", "necklace for women"), but catalogue
 * names are curated ("Prisha Floral Design Gold Watch", "Ananya AD Jhumkas") and AI titles may
 * carry the true type when the category is vague ("Bracelet Watch" filed under Bracelets).
 *
 * Rules:
 *  - every meaningful word must match, in any order
 *  - stopwords ("for", "women", "with") are ignored
 *  - plurals / tight synonyms (watch↔watches, jhumka↔jhumki, oxidised↔oxidized) expand
 *  - short tokens (ring, ad) match as whole words so "ring" does not hit "earrings"
 */

export type SearchableProduct = {
  sku: string;
  name: string;
  category?: string | null;
  subcategory?: string | null;
  style?: string | null;
  colors?: string[];
  colour?: string | null;
  tags?: string[];
  keywords?: string[];
  title?: string | null;
};

const STOPWORDS = new Set([
  'a',
  'an',
  'the',
  'for',
  'with',
  'and',
  'or',
  'of',
  'in',
  'on',
  'to',
  'by',
  'from',
  'into',
  'set',
  'sets',
  'piece',
  'pieces',
  'design',
  'designs',
  'women',
  'womens',
  'woman',
  'ladies',
  'lady',
  'girls',
  'girl',
  'female',
  'mens',
  'men',
  'male',
  'unisex',
  'kids',
  'jewellery',
  'jewelry',
  'artificial',
  'imitation',
  'fashion',
  'premium',
  'latest',
  'new',
  'style',
  'wear',
  'party',
  'show',
  'find',
  'dikhao',
  'दिखाओ',
  'का',
  'की',
  'के',
  'वाला',
  'वाली',
  'please',
]);

/** Tight alias groups — a query token matches a product if ANY member of its group appears. */
const SYN_GROUPS: string[][] = [
  [
    'watch',
    'घड़ी',
    'ghadi',
    'watches',
    'wristwatch',
    'wristwatches',
    'timepiece',
    'timepieces',
  ],
  [
    'jhumka',
    'झुमका',
    'झुमके',
    'jhumke',
    'jhumkas',
    'jhumki',
    'jhumkis',
    'jhumkies',
  ],
  ['earring', 'बाली', 'bali', 'ईयररिंग', 'earrings', 'earings'],
  ['necklace', 'हार', 'नेकलेस', 'necklaces', 'haar', 'mala'],
  ['choker', 'chokers'],
  ['bracelet', 'कंगन', 'कड़ा', 'ब्रेसलेट', 'bracelets', 'kada', 'kade', 'kangan'],
  ['bangle', 'चूड़ी', 'चूड़ियाँ', 'चूड़ियां', 'chudi', 'choodi', 'bangles'],
  ['ring', 'अंगूठी', 'अंगुठी', 'anguthi', 'angoothi', 'रिंग', 'rings'],
  ['anklet', 'पायल', 'anklets', 'payal', 'payals', 'pajeb'],
  ['pendant', 'pendants'],
  ['nath', 'nose', 'nosepin'],
  ['tikka', 'maang', 'mangtikka', 'mangtika'],
  ['oxidised', 'oxidized', 'oxodised', 'oxodized'],
  ['kundan', 'कुंदन', 'kundanwork'],
  ['meenakari', 'meena', 'meenawork'],
  ['silver', 'chandi', 'चांदी', 'चाँदी', 'सिल्वर'],
  ['gold', 'sona', 'सोना', 'सोने', 'गोल्ड'],
  ['red', 'laal', 'lal', 'लाल'],
  ['blue', 'neela', 'नीला'],
  ['black', 'kala', 'काला'],
  ['white', 'safed', 'सफेद'],
  ['green', 'hara', 'हरा'],
  ['kurta', 'कुर्ता'],
  ['kurti', 'कुर्ती'],
  ['saree', 'sari', 'साड़ी', 'साडी'],
  ['shirt', 'शर्ट'],
  ['chain', 'चैन', 'चेन'],
  ['cotton', 'सूती'],
  ['shoes', 'जूते', 'juta'],
  ['ad', 'cz', 'zircon'],
];

const SYN_INDEX = new Map<string, string[]>();
for (const g of SYN_GROUPS) {
  const words = g.map((w) => w.normalize('NFKC'));
  for (const w of words) SYN_INDEX.set(w, words);
}

function tokenize(text: string): string[] {
  return text
    .normalize('NFKC')
    .replace(/[०-९]/g, (d) => String(d.charCodeAt(0) - 0x966))
    .toLowerCase()
    .replace(/&/g, ' and ')
    .split(/[^\p{L}\p{M}\p{N}]+/u)
    .filter((t) => t.length > 0);
}

function stem(t: string): string {
  if (t.length <= 3) return t;
  if (t.endsWith('ies') && t.length > 5) return t.slice(0, -3) + 'y';
  if (t.endsWith('sses')) return t.slice(0, -2);
  if (t.endsWith('ches') || t.endsWith('shes')) return t.slice(0, -2);
  if (t.endsWith('ses') && t.length > 4) return t.slice(0, -2);
  if (t.endsWith('s') && !t.endsWith('ss') && t.length > 3)
    return t.slice(0, -1);
  return t;
}

/** Query tokens after stopword removal, with synonym/plural expansions. */
export function queryTokens(q: string): string[][] {
  const raw = tokenize(q);
  const kept = raw.filter((t) => !STOPWORDS.has(t));
  const source = kept.length ? kept : raw;
  return source.map((t) => {
    const extras = SYN_INDEX.get(t) ?? SYN_INDEX.get(stem(t)) ?? [];
    return [...new Set([t, stem(t), ...extras])];
  });
}

export function haystackOf(p: SearchableProduct): {
  text: string;
  words: Set<string>;
} {
  const parts = [
    p.name,
    p.sku,
    p.category,
    p.subcategory,
    p.style,
    p.title,
    p.colour,
    ...(p.colors ?? []),
    ...(p.tags ?? []),
    ...(p.keywords ?? []),
  ];
  const text = parts.filter(Boolean).join(' ').toLowerCase();
  const words = new Set(tokenize(text).flatMap((w) => [w, stem(w)]));
  return { text, words };
}

function tokenHits(
  tokenGroup: string[],
  hay: { text: string; words: Set<string> },
): boolean {
  return tokenGroup.some((t) => {
    if (!t) return false;
    if (hay.words.has(t) || hay.words.has(stem(t))) return true;
    // Prefix on a catalogue word: "neck" → necklace, but not "ring" → earrings.
    if (t.length >= 4) {
      for (const w of hay.words) {
        if (w.startsWith(t) || stem(w).startsWith(t)) return true;
      }
    }
    return false;
  });
}

// The till compiles each query once, including Hindi and Hinglish aliases.
export function matchWords(q: string) {
  const groups = queryTokens(q);
  return (hay: ReturnType<typeof haystackOf>) =>
    groups.length > 0 && groups.every((g) => tokenHits(g, hay));
}

export function matchesQuery(p: SearchableProduct, q: string): boolean {
  const groups = queryTokens(q);
  if (!groups.length) return false;
  const hay = haystackOf(p);
  // Exact SKU (ignoring hyphens/case) always wins.
  const compactQ = q.trim().toLowerCase().replace(/[\s-]/g, '');
  const compactSku = (p.sku ?? '').toLowerCase().replace(/[\s-]/g, '');
  if (
    compactQ &&
    compactSku &&
    (compactSku === compactQ || compactSku.includes(compactQ))
  ) {
    if (groups.length === 1) return true;
  }
  return groups.every((g) => tokenHits(g, hay));
}

/** Higher is better. Used to put "Prisha … Watch" above a weak tag hit. */
export function scoreQuery(p: SearchableProduct, q: string): number {
  if (!matchesQuery(p, q)) return 0;
  const groups = queryTokens(q);
  const name = haystackOf({ name: p.name, sku: p.sku, category: p.category });
  const full = haystackOf(p);
  let score = 1;
  for (const g of groups) {
    if (tokenHits(g, name)) score += 8;
    else if (tokenHits(g, full)) score += 2;
  }
  const qlc = q.trim().toLowerCase();
  if ((p.name ?? '').toLowerCase().includes(qlc)) score += 12;
  if ((p.sku ?? '').toLowerCase() === qlc) score += 40;
  return score;
}

export function rankSearch<T extends SearchableProduct>(
  items: T[],
  q: string,
): T[] {
  const query = q.trim();
  if (!query) return [];
  return items
    .map((p) => ({ p, s: scoreQuery(p, query) }))
    .filter((x) => x.s > 0)
    .sort((a, b) => b.s - a.s || a.p.name.localeCompare(b.p.name))
    .map((x) => x.p);
}
