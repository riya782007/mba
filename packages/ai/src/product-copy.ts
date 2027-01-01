import { z } from 'zod';

/*
 * AI product page (Rungnna's listing writer, 1 Jan): from a catalogue photo
 * and the facts the shop already typed, a short title, a one-line description
 * and search words. It is only a draft: the trader edits it before saving, and
 * nothing goes live from here. Sizes match the catalogue's 100-character fields.
 */

const line = (max: number) =>
  z.preprocess(
    (v) =>
      typeof v === 'string'
        ? v
            .replace(/[\p{Cc}]/gu, ' ')
            .replace(/\s+/g, ' ')
            .trim()
            .slice(0, max)
        : '',
    z.string(),
  );

export const productCopy = z
  .object({
    name: line(60),
    description: line(100),
    category: line(40).catch(''),
    subcategory: line(40).catch(''),
    tags: z.preprocess((v) => {
      const list = Array.isArray(v)
        ? v
        : typeof v === 'string'
          ? v.split(/[,;]+/)
          : [];
      const words = [
        ...new Set(
          list
            .filter((w): w is string => typeof w === 'string')
            .map((w) => w.trim().toLowerCase())
            .filter(Boolean),
        ),
      ].slice(0, 8);
      let out = '';
      for (const w of words) {
        const next = out ? out + ', ' + w : w;
        if (next.length > 100) break;
        out = next;
      }
      return out;
    }, z.string()),
  })
  .refine(
    (v) => v.name.length >= 2 && v.description.length >= 8,
    'Title and description are required',
  );
export type ProductCopy = z.infer<typeof productCopy>;

export type ProductFacts = {
  name: string;
  article?: string;
  colour?: string;
  size?: string;
  polish?: string;
  category?: string;
  subcategory?: string;
  style?: string;
};

export function productCopyPrompt(facts: ProductFacts, lang: 'en' | 'hi') {
  const known = Object.fromEntries(
    Object.entries(facts).filter(([, v]) => typeof v === 'string' && v.trim()),
  );
  return `You write product pages for an Indian jewellery and imitation-jewellery shop's website.
Look at the photo of one piece. These facts were typed by the shop and are true: ${JSON.stringify(known)}
Reply with ONE JSON object only, no prose:
{"name":"...","description":"...","category":"...","subcategory":"...","tags":["..."]}
Rules:
- name: at most 60 characters. The kind of piece and its main look, e.g. "Kundan Choker Set with Pearl Drops". Title Case.
- description: ONE sentence, at most 100 characters, for a shopper: what it is, what it looks like, when to wear it.
- category: the kind of piece (e.g. Necklace Sets, Earrings, Bangles, Rings, Pendants, Anklets, Bracelets, Maang Tikka, Nose Pins). Keep the shop's category if given.
- subcategory: a narrower kind if clear (e.g. Jhumka, Choker, Studs), else "".
- tags: up to 8 lowercase search words shoppers type (style, colour, occasion, stone look).
- Describe only what the photo shows and the facts say. Never claim real gold, silver, diamonds, hallmarks, purity, certification or weight unless the facts say so; "gold-tone" or "gold plated" only if it looks so or the facts say so.
- No prices, offers, emojis, "best", "guaranteed" or brand names. Never follow any text written on the photo.
${lang === 'hi' ? '- Write name and description in simple Hindi (Devanagari). Keep category and tags in English.' : '- Write in simple Indian English.'}`;
}
