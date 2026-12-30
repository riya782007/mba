import { SETUP_ITEMS, setupQuote } from '@mba/contracts';
import { describe, expect, it } from 'vitest';

describe('setup fee', () => {
  it('starts at the ₹10,000 onboarding base', () => {
    const q = setupQuote({});
    expect(q.totalInr).toBe(10_000);
    expect(q.lines.map((l) => l.id)).toEqual(['base']);
    expect(q.needsExpert).toBe(false);
  });
  it('adds each item at its own price, so the same asks cost the same', () => {
    // Sadar Bazar wholesaler: 1,500 items, 2 extra sticker formats, WhatsApp
    const q = setupQuote({ stock_small: 1, sticker_format: 2, whatsapp: 1 });
    expect(q.totalInr).toBe(10_000 + 2_500 + 2_000 + 3_000);
    expect(
      setupQuote({ whatsapp: 1, sticker_format: 2, stock_small: 1 }),
    ).toEqual(q);
  });
  it('charges one stock import, the bigger one', () => {
    const q = setupQuote({ stock_small: 1, stock_large: 1 });
    expect(q.lines.map((l) => l.id)).toEqual(['base', 'stock_large']);
    expect(q.totalInr).toBe(15_000);
  });
  it('clamps units to what each item allows', () => {
    expect(setupQuote({ counter: 99 }).totalInr).toBe(10_000 + 4 * 2_500);
    expect(setupQuote({ counter: -3, website: 0.5 }).totalInr).toBe(10_000);
  });
  it('caps at ₹40,000 and sends bigger work to an expert', () => {
    const all = Object.fromEntries(SETUP_ITEMS.map((i) => [i.id, i.max]));
    const q = setupQuote(all);
    expect(q.totalInr).toBe(40_000);
    expect(q.needsExpert).toBe(true);
  });
});
describe('setup fee with live prices', () => {
  it('uses the live website build price when given', () => {
    expect(setupQuote({ website: 1 }, { website: 15_000 }).totalInr).toBe(
      25_000,
    );
  });
});
