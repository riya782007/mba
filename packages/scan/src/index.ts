/* Label decoder.
   Reads whatever an old or new label carries and turns it into product fields.
   Order of attempts:
     1. Our own QR  (RJ1|code|item|type|style|color|tk|rate)
     2. JSON        ({"item":"CHAIN","style":"K5209/59SH",…})
     3. URL         (…?style=K5209&rate=96)
     4. key:value   ("ITEM:CHAIN STYLE:K5209/59SH RATE:96" — any separator)
     5. a taught positional pattern (the owner maps the pieces once, saved)
     6. a single token → treated as a code to look up (and as the style guess)  */

export const FIELDS = [
  'item',
  'type',
  'style',
  'color',
  'tk',
  'rate',
  'mrp',
  'code',
  'qty',
  'icode',
  'ref',
] as const;
export type Field = (typeof FIELDS)[number];
export type Parsed = Partial<Record<Field, string>> & {
  raw: string;
  how: string;
  tokens: string[];
};

export interface Pattern {
  id: string;
  name: string;
  sep: string; // the separator, e.g. "|" "," ";" "\t" " " "~" "*" "#"
  count: number; // how many pieces a matching label splits into
  prefix: string; // optional literal the text must start with
  map: (Field | '')[]; // field for each position ("" = ignore)
  rateDiv: number; // 1 if the label says rupees, 100 if it already says paise
}

export const OWN_PREFIX = 'RJ1';
/** Our short QR: just the product's code ("RJ2-RLYI848MOV2"). Letters, digits and one "-" only, so it is the
    smallest QR there is (big, easily read squares) and every scanner keyboard layout types it the same. */
export const SHORT_PREFIX = 'RJ2';

const ALIASES: Record<string, Field> = {
  item: 'item',
  itm: 'item',
  product: 'item',
  name: 'item',
  category: 'item',
  item_name: 'item',
  product_name: 'item',
  itemname: 'item',
  productname: 'item',
  icode: 'icode',
  item_code: 'icode',
  itemcode: 'icode',
  type: 'type',
  unit: 'type',
  uom: 'type',
  style: 'style',
  sty: 'style',
  design: 'style',
  art: 'style',
  artno: 'style',
  'art no': 'style',
  sku: 'style',
  model: 'style',
  color: 'color',
  colour: 'color',
  col: 'color',
  clr: 'color',
  tk: 'tk',
  tkt: 'tk',
  tag: 'tk',
  tok: 'tk',
  rate: 'rate',
  price: 'rate',
  rs: 'rate',
  sp: 'rate',
  'sale rate': 'rate',
  srate: 'rate',
  mrp: 'mrp',
  code: 'code',
  barcode: 'code',
  id: 'code',
  bc: 'code',
  qty: 'qty',
  quantity: 'qty',
  pcs: 'qty',
};

const SEPS = ['|', '\t', ';', ',', '~', '^', '*', '#', '\n'];

export function splitTokens(raw: string, sep?: string): string[] {
  const s = sep ?? guessSep(raw);
  if (!s) return [raw.trim()];
  return raw.split(s === '\\s' ? /\s+/ : s).map((t) => t.trim());
}

export function guessSep(raw: string): string {
  let best = '',
    n = 0;
  for (const s of SEPS) {
    const c = raw.split(s).length - 1;
    if (c > n) {
      n = c;
      best = s;
    }
  }
  if (!best && /\s/.test(raw.trim())) return '\\s';
  return best;
}

const clean = (v: unknown) => String(v ?? '').trim();
const num = (v: string) => {
  const m = v.replace(/[, ₹]/g, '').match(/-?\d+(\.\d+)?/);
  return m ? (m[0] ?? '') : '';
};

/* Owner, 25 Oct (phone call): "the stickers our previous software printed don't scan in your billing". Those
   stickers are read by the same scanner as ours, so what differs is what the scanner TYPES for them: a scanner
   on an "international" keyboard turns "~" + A/N/O into one letter (Ã Ñ Õ), one set to a UK keyboard types
   "~" as "|" or "¬". This puts the old label's "~" back before anything else reads it. */
const DEAD: Record<string, string> = {
  Ã: '~A',
  ã: '~a',
  Ñ: '~N',
  ñ: '~n',
  Õ: '~O',
  õ: '~o',
};
export function undoDeadKeys(raw: string): string {
  return /^\d+/.test(raw) && /[ÃãÑñÕõ]/.test(raw)
    ? raw.replace(/[ÃãÑñÕõ]/g, (c) => DEAD[c] ?? c)
    : raw;
}

export function parseLabel(rawIn: string, patterns: Pattern[] = []): Parsed {
  const raw = undoDeadKeys(
    rawIn
      .replace(/\r/g, '')
      // eslint-disable-next-line no-control-regex -- reject scanner and printer controls
      .replace(/[\u0000-\u0008\u000b\u001d\u001e]/g, '')
      .trim(),
  );
  const base: Parsed = { raw, how: 'code', tokens: [raw] };
  if (!raw || raw.length > 2048) return base;

  // 1. our own QR:  RJ1|code|item|type|style|color|tk|rate|pack
  //    A scanner typing on a different keyboard layout changes the "|" (and can change the case): on the
  //    shop's counter the old labels' "~" already arrives as "-", "`" or "^" (see 1c). Stickers printed from
  //    purchase bills carry this QR and were refused at billing for that reason (owner's video, 21 Oct).
  //    So whatever single symbol follows RJ1 is the separator, and the case doesn't matter.
  // RJ2-<code>-<pieces>-<rate in paise>: since 27 Oct the short QR also carries the rate printed on that sticker
  // (₹3060 sticker billed ₹1,248), so the bill charges what the sticker says. Older RJ2 stickers have no rate.
  const short =
    /^RJ2[^A-Za-z0-9]?([A-Za-z0-9]{4,24})(?:[^A-Za-z0-9](\d{1,5})(?:[^A-Za-z0-9](\d{1,9}))?)?$/i.exec(
      raw,
    );
  if (short) {
    const paise = (short[3] ?? '') ? Number(short[3] ?? '') : 0;
    return {
      raw,
      how: 'rungnna',
      tokens: [
        SHORT_PREFIX,
        (short[1] ?? '').toUpperCase(),
        (short[2] ?? '') || '',
        (short[3] ?? '') || '',
      ],
      code: (short[1] ?? '').toUpperCase(),
      qty: (short[2] ?? '') ? num(short[2] ?? '') : undefined,
      ...(paise > 0 ? { rate: String(paise / 100) } : {}),
    };
  }
  const own = /^RJ1([^A-Za-z0-9\s])/i.exec(raw);
  if (own) {
    const sep = own[1] ?? '',
      t = raw.split(sep);
    const fix = (v = '') => (raw === raw.toLowerCase() ? v.toUpperCase() : v); // all lower-case = caps lock / shift lost
    // a "-" or "/" separator also occurs inside names and styles: then only the code (letters and digits) is certain
    const sure = !/[-/.]/.test(sep);
    const [, code = '', item, type, style, color, tk, rate, pack] = t.map((x) =>
      fix(x),
    );
    return sure
      ? {
          raw,
          how: 'rungnna',
          tokens: t,
          code: code.toUpperCase(),
          item,
          type,
          style,
          color,
          tk,
          rate: num(rate || ''),
          qty: num(pack || ''),
        }
      : { raw, how: 'rungnna', tokens: t, code: code.toUpperCase() };
  }

  // 1b. the shop's existing labels (old billing software):
  //     ITEMCODE~RATE~PACKQTY~REF~TK~STYLE~COLOR   e.g. 202~24~12~183~~K5208/K-LT~W/LP/B
  //     printed as  F-RING / K5208/K-LT / W/LP/B / ₹24X12PCS
  //     Some old stickers have no style (…~183~~~KXZ), and a style may itself hold a "~": the colour is always
  //     the last piece and the style everything between TK and colour.
  const tl = raw.split('~');
  if (
    tl.length >= 7 &&
    /^\d+$/.test((tl[0] ?? '').trim()) &&
    /^\d+(\.\d+)?$/.test((tl[1] ?? '').trim()) &&
    tl.slice(5).join('').trim()
  ) {
    const t = tl.map((x) => x.trim()),
      [icode = '', rate = '', qty = '', ref = '', tk = ''] = t,
      color = t[t.length - 1] ?? '',
      style = t.slice(5, -1).join('~');
    return {
      raw,
      how: 'shop label',
      tokens: [icode, rate, qty, ref, tk, style, color],
      icode,
      rate: num(rate),
      qty: num(qty),
      ref,
      tk,
      style,
      color,
    };
  }
  // 1c. the same old label typed by a scanner on the wrong keyboard layout, which turns
  //     "~" into "-", "`" or "^":  255-224-1-183--K5208/2T-KXZ. Styles can contain "-",
  //     so the colour is the last piece and everything between tk and colour is style.
  const alt =
    !raw.includes('~') &&
    /^(\d+)([-`^\\|#¬°'"])(\d+(?:\.\d+)?)\2(\d+)\2/.exec(raw);
  if (alt) {
    const t = raw.split(alt[2] ?? '').map((x) => x.trim());
    if (t.length >= 7) {
      const [icode = '', rate = '', qty = '', ref = '', tk = ''] = t,
        color = t[t.length - 1] ?? '',
        style = t.slice(5, -1).join(alt[2] ?? '');
      // "|" is what a scanner set to a UK keyboard types for "~" (our own RJ1| labels were read above)
      if ((style || color) && !/[{}]/.test(raw))
        return {
          raw,
          how: 'shop label',
          tokens: [icode, rate, qty, ref, tk, style, color],
          icode,
          rate: num(rate),
          qty: num(qty),
          ref,
          tk,
          style,
          color,
        };
    }
  }
  // 1d. an old label whose end the scanner garbled: the item code, rate and packet at the start are enough to
  //     bill it (the item's name comes from its code), so the counter never stops for it.
  const head =
    /^(\d{1,6})([^A-Za-z0-9\s./])(\d{1,6}(?:\.\d{1,2})?)\2(\d{1,5})(?:\2|$)/.exec(
      raw,
    );
  if (
    head &&
    !/^RJ/i.test(raw) &&
    Number(head[3] ?? '') > 0 &&
    raw.split(head[2] ?? '').length >= 5
  )
    return {
      raw,
      how: 'shop label',
      tokens: [head[1] ?? '', head[3] ?? '', head[4] ?? ''],
      icode: head[1] ?? '',
      rate: num(head[3] ?? ''),
      qty: num(head[4] ?? ''),
    };

  // Packet SKU is shared by Code 128, QR, listing and both counters.
  const box = /^BOX:([^:\s]+):(\d{1,5})$/i.exec(raw);
  if (box)
    return { ...base, how: 'box', code: box[1]?.toUpperCase(), qty: box[2] };

  // 2. JSON
  if (/^[[{]/.test(raw)) {
    try {
      const j = JSON.parse(raw);
      const o = Array.isArray(j) ? j[0] : j;
      if (o && typeof o === 'object') {
        // Newvora compact JSON is the one JSON format denominated in paise.
        // Key order is irrelevant. Never reinterpret an invalid packet as one piece.
        if (
          !Array.isArray(j) &&
          Object.hasOwn(o, 's') &&
          Object.keys(o).every((k) => ['s', 'q', 'r'].includes(k))
        ) {
          const {
            s,
            q = 1,
            r = 0,
          } = o as { s: unknown; q?: unknown; r?: unknown };
          const integer = (n: unknown) =>
            typeof n === 'number' || (typeof n === 'string' && /^\d+$/.test(n))
              ? Number(n)
              : NaN;
          const pack = integer(q),
            paise = integer(r);
          if (
            typeof s !== 'string' ||
            !s.trim() ||
            !Number.isSafeInteger(pack) ||
            pack < 1 ||
            pack > 99999 ||
            !Number.isSafeInteger(paise) ||
            paise < 0 ||
            paise > 99999999999
          )
            return { ...base, how: 'invalid compact' };
          return {
            ...base,
            how: 'compact',
            code: s.trim().toUpperCase(),
            qty: String(pack),
            ...(paise > 0 ? { rate: (paise / 100).toFixed(2) } : {}),
          };
        }
        const out: Parsed = {
          raw,
          how: 'json',
          tokens: Object.values(o).map(clean),
        };
        for (const [k, v] of Object.entries(o)) {
          const f = ALIASES[k.toLowerCase().trim()];
          if (f && FIELDS.includes(f)) out[f] = clean(v);
        }
        if (out.rate) out.rate = num(out.rate);
        return out;
      }
    } catch {
      /* not JSON */
    }
  }

  // 3. URL with query
  if (/^https?:\/\//i.test(raw)) {
    try {
      const u = new URL(raw);
      const out: Parsed = { raw, how: 'url', tokens: [] };
      u.searchParams.forEach((v, k) => {
        out.tokens.push(v);
        const f = ALIASES[k.toLowerCase()];
        if (f && FIELDS.includes(f)) out[f] = v;
      });
      if (!out.style && !out.code)
        out.code = u.pathname.split('/').filter(Boolean).pop() || '';
      if (out.rate) out.rate = num(out.rate);
      return out;
    } catch {
      /* not a URL */
    }
  }

  // 4. key:value / key=value pairs (keys we recognise)
  const kv = [
    ...raw.matchAll(
      /([A-Za-z][A-Za-z .]{0,11}?)\s*[:=]\s*([^|;,\n\t:=]+?)(?=\s+[A-Za-z][A-Za-z .]{0,11}?\s*[:=]|[|;,\n\t]|$)/g,
    ),
  ];
  const hits = kv.filter((m) => ALIASES[(m[1] ?? '').toLowerCase().trim()]);
  if (hits.length >= 2) {
    const out: Parsed = {
      raw,
      how: 'keys',
      tokens: hits.map((m) => (m[2] ?? '').trim()),
    };
    for (const m of hits) {
      const field = ALIASES[(m[1] ?? '').toLowerCase().trim()];
      if (field) out[field] = (m[2] ?? '').trim();
    }
    if (out.rate) out.rate = num(out.rate);
    if (out.mrp) out.mrp = num(out.mrp);
    return out;
  }

  // 5. taught patterns
  for (const p of patterns) {
    if (p.prefix && !raw.startsWith(p.prefix)) continue;
    const body = p.prefix ? raw.slice(p.prefix.length) : raw;
    const t = splitTokens(body, p.sep);
    if (t.length !== p.count) continue;
    const out: Parsed = { raw, how: 'pattern:' + p.name, tokens: t };
    p.map.forEach((f, i) => {
      if (f && FIELDS.includes(f)) out[f] = t[i];
    });
    if (out.rate) {
      const r = Number(num(out.rate));
      out.rate = r ? String(r / (p.rateDiv || 1)) : '';
    }
    if (out.mrp) {
      const r = Number(num(out.mrp));
      out.mrp = r ? String(r / (p.rateDiv || 1)) : '';
    }
    return out;
  }

  // 6. multi-piece but unknown → hand back pieces so the owner can teach it once
  const toks = splitTokens(raw);
  if (toks.length > 1) return { raw, how: 'unknown', tokens: toks };

  // single token: a plain code (old 1D barcodes usually carry just an item number)
  return { raw, how: 'code', tokens: [raw], code: raw };
}

/** Can this item carry the old software's QR? (numeric old item code + style) */
export const legacyReady = (p: { item_code?: string; style?: string }) =>
  /^\d+$/.test(p.item_code?.trim() || '') && !!p.style?.trim();

/* What our new labels encode. Short on purpose so the QR stays small and scans fast. */
export function ownPayload(
  p: {
    code: string;
    item: string;
    type: string;
    style: string;
    color: string;
    tk: string;
    rate: number;
    item_code?: string;
    pack?: number;
    ref?: string;
  },
  format?: 'shop' | 'rungnna',
) {
  // Old-software layout whenever the item has its numeric old item code and a style, so both
  // systems read the label. Items without one (e.g. new lines from a supplier bill) still print,
  // with the Rungnna QR that carries the name — never a refused print run (owner, 21/10).
  if (format !== 'rungnna' && legacyReady(p)) {
    if (
      [p.item_code, p.style, p.color, p.ref, p.tk].some((v) =>
        // eslint-disable-next-line no-control-regex -- reject scanner and printer controls
        /[~\u0000-\u001f\u007f]/.test(v || ''),
      )
    )
      throw new Error(
        'Old-software label fields cannot contain ~ or control characters',
      );
    const c = (v: string) => (v || '').replace(/~/g, '-').trim();
    return [
      c(p.item_code || ''),
      p.rate ? String(Math.round(p.rate) / 100) : '0',
      String(p.pack || 1),
      c(p.ref || ''),
      c(p.tk),
      c(p.style),
      c(p.color),
    ].join('~');
  }
  // Owner, 22 Oct: some of these stickers would not scan. The long QR (code, name, type, style, colour, rate,
  // packet: ~45 letters) needs a dense QR whose squares a thermal printer can barely make. The product's own code
  // is all billing needs, so the shop's stickers carry just that. "Rungnna only" format keeps the long one.
  // the pieces on THIS sticker go too (X6 packet or X1 loose piece): billing adds exactly that many
  // …and the rate printed beside it (paise, digits only, so no keyboard layout can change it): the bill uses it
  if (format !== 'rungnna' && /^[A-Z0-9]{4,24}$/.test(p.code || '')) {
    const paise = Math.round(p.rate || 0);
    return `${SHORT_PREFIX}-${p.code}-${Math.max(1, Math.round(p.pack || 1))}${paise > 0 ? '-' + paise : ''}`;
  }
  const s = (v: string) => (v || '').replace(/\|/g, '/').trim();
  return [
    OWN_PREFIX,
    s(p.code),
    s(p.item),
    s(p.type),
    s(p.style),
    s(p.color),
    s(p.tk),
    p.rate ? String(Math.round(p.rate) / 100) : '',
    String(p.pack || 1),
  ].join('|');
}

/* A short, unique, human-typeable code. Device letters + time base36 keep it collision-free offline.

   The tail is a COUNTER, not a dice roll. A design with 6 colours × 3 sizes mints 18 codes inside one
   millisecond, so a single random base36 character collided with near-certainty (p ≈ 0.99) — and because
   `code` is a non-unique index, nothing complained: two colours simply shared a code and scanning that
   sticker at the counter could pull up the wrong one. Two counter chars (36² = 1296) advance on every
   call, so the same run never repeats a code, and the seed is random so two devices don't march in step. */
let codeSeq = Math.floor(Math.random() * 1296);
export function newCode(device: string) {
  const t = Date.now().toString(36).toUpperCase().slice(-6);
  codeSeq = (codeSeq + 1) % 1296;
  const r = codeSeq.toString(36).toUpperCase().padStart(2, '0');
  return 'R' + device.slice(1, 3) + t + r;
}

export * from './learn';
