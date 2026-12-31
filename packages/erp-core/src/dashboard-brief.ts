import type { ManagementDashboard } from './dashboard';

// Plain-words facts for the top of the management dashboard. Each fact is
// worked out here from the figures, so it is right whether or not an AI
// writes the summary; an AI summary may only restate these facts.

export type BriefFact = {
  key: string;
  tone: 'good' | 'watch' | 'info';
  en: string;
  hi: string;
};

/** Whole rupees in Indian grouping, from paise. */
export function rupees(paise: number) {
  const r = Math.round(Math.abs(paise) / 100);
  return (paise < 0 ? '-' : '') + '₹' + r.toLocaleString('en-IN');
}
function percent(part: number, whole: number) {
  return Math.round((Math.abs(part) * 100) / whole);
}
function points(bp: number) {
  return (Math.abs(bp) / 100).toFixed(1);
}

export function briefFacts(
  d: ManagementDashboard,
  extra: { waiting?: number } = {},
): BriefFact[] {
  const out: BriefFact[] = [];
  const { current: now, previous: before } = d;
  if (!d.hasActivity) {
    out.push({
      key: 'quiet',
      tone: 'info',
      en: 'There were no sales or stock movements in this period.',
      hi: 'इस अवधि में कोई बिक्री या स्टॉक की आवाजाही नहीं हुई।',
    });
  } else if (before.sales > 0) {
    const p = percent(now.sales - before.sales, before.sales);
    const up = now.sales >= before.sales;
    out.push({
      key: 'sales',
      tone: p === 0 ? 'info' : up ? 'good' : 'watch',
      en:
        p === 0
          ? `Sales were ${rupees(now.sales)}, about the same as the period before.`
          : `Sales were ${rupees(now.sales)}, ${p}% ${up ? 'up' : 'down'} on ${rupees(before.sales)} in the period before.`,
      hi:
        p === 0
          ? `बिक्री ${rupees(now.sales)} रही, पिछली अवधि जितनी ही।`
          : `बिक्री ${rupees(now.sales)} रही, पिछली अवधि के ${rupees(before.sales)} से ${p}% ${up ? 'ज़्यादा' : 'कम'}।`,
    });
  } else if (now.sales > 0) {
    out.push({
      key: 'sales',
      tone: 'info',
      en: `Sales were ${rupees(now.sales)}. There were none in the period before to compare with.`,
      hi: `बिक्री ${rupees(now.sales)} रही। तुलना के लिए पिछली अवधि में कोई बिक्री नहीं थी।`,
    });
  }
  if (now.rateBp !== null) {
    const change = d.change.rateBp;
    const moved = change !== null && Math.abs(change) >= 100;
    out.push({
      key: 'margin',
      tone: moved ? (change > 0 ? 'good' : 'watch') : 'info',
      en: moved
        ? `The margin was ${points(now.rateBp)}%, ${points(change)} points ${change > 0 ? 'higher' : 'lower'} than before.`
        : `The margin was ${points(now.rateBp)}% of sales.`,
      hi: moved
        ? `मार्जिन ${points(now.rateBp)}% रहा, पहले से ${points(change)} अंक ${change > 0 ? 'ज़्यादा' : 'कम'}।`
        : `मार्जिन बिक्री का ${points(now.rateBp)}% रहा।`,
    });
  }
  const selling = d.locations.filter((l) => l.sales > 0);
  const top = selling[0];
  if (top && selling.length > 1 && now.sales > 0)
    out.push({
      key: 'top',
      tone: 'info',
      en: `${top.code || 'Unassigned'} sold the most: ${rupees(top.sales)}, ${percent(top.sales, now.sales)}% of all sales.`,
      hi: `सबसे ज़्यादा बिक्री ${top.code || 'बिना स्टोर'} की: ${rupees(top.sales)}, कुल का ${percent(top.sales, now.sales)}%।`,
    });
  const losing = d.locations.filter((l) => l.sales > 0 && l.margin < 0);
  if (losing.length)
    out.push({
      key: 'loss',
      tone: 'watch',
      en: `Sold below cost at ${losing.map((l) => l.code || 'Unassigned').join(', ')}.`,
      hi: `इन जगहों पर लागत से कम में बिका: ${losing.map((l) => l.code || 'बिना स्टोर').join(', ')}।`,
    });
  if (d.inventory.total > 0) {
    const share = percent(d.inventory.slow, d.inventory.total);
    if (share >= 20)
      out.push({
        key: 'slow',
        tone: 'watch',
        en: `${rupees(d.inventory.slow)} of stock, ${share}% of it, has been held for more than 90 days.`,
        hi: `${rupees(d.inventory.slow)} का स्टॉक, कुल का ${share}%, 90 दिन से ज़्यादा से पड़ा है।`,
      });
  }
  if (d.capital && d.capital.customers > 0)
    out.push({
      key: 'owed',
      tone: 'info',
      en: `Customers owe ${rupees(d.capital.customers)} on account.`,
      hi: `ग्राहकों पर ${rupees(d.capital.customers)} बकाया है।`,
    });
  if (d.deficits)
    out.push({
      key: 'deficits',
      tone: 'watch',
      en: 'Some items were sold before the ERP had them in stock. Receive or count them so stock and cost are right.',
      hi: 'कुछ आइटम ERP में स्टॉक आने से पहले बिक गए। स्टॉक और लागत सही रखने के लिए उन्हें प्राप्त करें या गिनें।',
    });
  if (d.negative)
    out.push({
      key: 'negative',
      tone: 'watch',
      en: 'Some stock shows below zero. A stock count would set it right.',
      hi: 'कुछ स्टॉक शून्य से कम दिख रहा है। स्टॉक गिनती से यह ठीक होगा।',
    });
  if (extra.waiting)
    out.push({
      key: 'waiting',
      tone: 'watch',
      en: `${extra.waiting} sale${extra.waiting === 1 ? '' : 's'} from the website or billing counter ${extra.waiting === 1 ? 'is' : 'are'} not recorded yet. They are listed under Setup › Stores & warehouses.`,
      hi: `वेबसाइट या बिलिंग काउंटर की ${extra.waiting} बिक्री अभी दर्ज नहीं हुई। सूची सेटअप › स्टोर व गोदाम में है।`,
    });
  if (d.pending)
    out.push({
      key: 'pending',
      tone: 'info',
      en: 'Some entries are still being posted to the books, so the money figures may change.',
      hi: 'कुछ एंट्री अभी खातों में दर्ज हो रही हैं, इसलिए राशि बदल सकती है।',
    });
  return out;
}

/**
 * Whether a written summary keeps to the facts: every figure it uses must
 * appear in them. Rejects text that brings in numbers of its own.
 */
export function keepsToFacts(text: string, facts: BriefFact[]) {
  const known = new Set(
    facts.flatMap((f) => f.en.match(/[0-9][0-9,.]*/g) ?? []).map(clean),
  );
  const normalized = text.replace(/[०-९]/g, (digit) =>
    String(digit.charCodeAt(0) - 0x966),
  );
  const used = (normalized.match(/[0-9][0-9,.]*/g) ?? []).map(clean);
  return used.every((n) => n === '' || known.has(n));
}
function clean(n: string) {
  return n.replace(/[.,]+$/, '');
}
