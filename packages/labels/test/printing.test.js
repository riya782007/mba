import { describe, expect, it } from 'vitest';
import {
  preparePrint,
  receiptCut,
  receiptCutSetup,
  MAX_ROLL_PAGE,
} from '../src/printing';
describe('thermal invoices', () => {
  it('splits a long receipt into equal pages the driver prints at full size', () => {
    expect(thermalPage(80, 2400)).toBe(
      '@page{size:80mm 237mm;margin:2mm 1mm}@page rj-receipt{size:80mm 237mm;margin:2mm 1mm}',
    );
    expect(thermalPage(58, 100)).toContain('size:58mm 40mm');
  });
  it('defaults to the confirmed half-cut profile without accepting invalid settings', () => {
    for (const value of [void 0, null, 'partial', 'unknown', 'toString'])
      expect(receiptCut(value)).toBe('partial');
    expect(receiptCut('full')).toBe('full');
    expect(receiptCut('manual')).toBe('manual');
  });
  it('requires driver setup for an end-of-job cut, not a cut between bill pages', () => {
    expect(receiptCutSetup('partial')).toContain('Partial / Half cut');
    expect(receiptCutSetup('partial')).toContain('not after each page');
    expect(receiptCutSetup('partial')).toContain(
      'does not change the printer driver',
    );
    expect(receiptCutSetup('full')).toContain('Full cut');
    expect(receiptCutSetup('manual')).toContain('disable automatic cutting');
  });
  it('waits for fonts, decoded images and two painted frames', async () => {
    const events = [];
    const doc = {
      fonts: { ready: Promise.resolve().then(() => events.push('fonts')) },
      getElementById: () => null,
      querySelectorAll: () => [
        {
          decode: async () => {
            events.push('image');
          },
        },
      ],
    };
    await preparePrint(doc, async () => {
      events.push('frame');
    });
    expect(events).toEqual(['fonts', 'image', 'frame', 'frame']);
  });
  it('uses valid measured thermal dimensions instead of width plus auto', () => {
    expect(thermalPage(80, 960)).toBe(
      '@page{size:80mm 274mm;margin:2mm 1mm}@page rj-receipt{size:80mm 274mm;margin:2mm 1mm}',
    );
    expect(thermalPage(80, 6e3)).toBe(
      '@page{size:80mm 252mm;margin:2mm 1mm}@page rj-receipt{size:80mm 252mm;margin:2mm 1mm}',
    );
    for (let px = 50; px < 2e4; px += 37) {
      const mm = Number(/size:80mm (\d+)mm/.exec(thermalPage(80, px))[1]),
        content = (px * 25.4) / 96;
      expect(mm).toBeLessThanOrEqual(MAX_ROLL_PAGE);
      const pages =
        content * 1.03 + 12 <= MAX_ROLL_PAGE
          ? 1
          : Math.ceil((content * 1.03) / (MAX_ROLL_PAGE - 18));
      expect(pages * (mm - 12)).toBeGreaterThanOrEqual(content * 1.03 - 1);
      expect(pages * mm - content).toBeLessThan(
        Math.max(30, 0.03 * content + 20 * pages),
      );
    }
    expect(() => thermalPage(90, 100)).toThrow();
    expect(() => thermalPage(80, 0)).toThrow();
    expect(() => thermalPage(58, NaN)).toThrow();
  });
  it("measures the receipt's overflowing content and restores the hidden root", async () => {
    const page = {
      dataset: { thermalWidth: '80' },
      textContent: '@page{size:auto}',
    };
    const receipt = {
      getBoundingClientRect: () => ({ height: 400 }),
      scrollHeight: 2400,
    };
    const root = {
      style: { cssText: 'display:none' },
      querySelector: (s) => (s === '.inv' ? receipt : page),
    };
    const doc = { getElementById: () => root, querySelectorAll: () => [] };
    await preparePrint(doc, async () => {});
    expect(page.textContent).toBe(thermalPage(80, 2400));
    expect(root.style.cssText).toBe('display:none');
  });
  it('refuses a blank thermal job instead of printing an automatic-length page', async () => {
    const page = { dataset: { thermalWidth: '58' }, textContent: 'original' };
    const root = {
      style: { cssText: 'display:none' },
      querySelector: (s) => (s === '.inv' ? null : page),
    };
    const doc = { getElementById: () => root, querySelectorAll: () => [] };
    await expect(preparePrint(doc, async () => {})).rejects.toThrow(
      'Invalid receipt dimensions',
    );
    expect(root.style.cssText).toBe('display:none');
    expect(page.textContent).toBe('original');
  });
});
describe('longest page per computer', () => {
  it('keeps a 30-line bill on one page when the printer takes long pages', () => {
    expect(thermalPage(80, 1200)).toMatch(/size:80mm 1\d\dmm/);
    expect(thermalPage(80, 1200, 3e3)).toContain('size:80mm 340mm');
  });
});
import { thermalPage, rollPage, SAFE_ROLL_PAGE } from '../src/printing';
describe('long roll bills (owner, 24 Nov: junk letters and squashed rows in a 2 m estimate)', () => {
  it('never sends a roll page longer than 1 m', () => {
    const px = (2e3 / 25.4) * 96;
    const h = Number(
      /size:80mm (\d+)mm/.exec(thermalPage(80, px, SAFE_ROLL_PAGE))[1],
    );
    expect(h).toBeLessThanOrEqual(SAFE_ROLL_PAGE);
    expect(rollPage(3e3)).toBe(1e3);
    expect(rollPage(280)).toBe(280);
  });
});
import { slipGap } from '../src/printing';
describe('next slip waits for the bill (owner, 24 Nov: junk where the discount line should be)', () => {
  it('waits about the printing time of the bill', () => {
    expect(slipGap(0)).toBe(3e3);
    expect(slipGap(200)).toBe(7e3);
  });
});
