export const RECEIPT_CUTS = {
  partial: 'Automatic half cut (partial)',
  full: 'Automatic full cut',
  manual: 'Manual tear-off',
} as const;
export type ReceiptCut = keyof typeof RECEIPT_CUTS;
export function receiptCut(value: unknown): ReceiptCut {
  return value === 'full' || value === 'manual' ? value : 'partial';
}
export function receiptCutSetup(cut: ReceiptCut) {
  return cut === 'manual'
    ? 'Windows printer preferences: disable automatic cutting; tear off after the complete bill.'
    : `Windows printer preferences: ${cut === 'partial' ? 'Partial / Half cut' : 'Full cut'} at End of Document / End of Job, not after each page. This device preference does not change the printer driver.`;
}

/* Blank paper after the last line of a receipt (owner's photo, 26 Oct: the tear went through "Box qty" and the
   totals). The print head sits behind the tear bar / cutter, so without this the last lines are still inside the
   printer when the slip is torn off. */

export const RECEIPT_FEEDS = [0, 10, 15, 20, 25, 30, 40, 50, 60] as const;
export const DEFAULT_RECEIPT_FEED = 25; // 3 Nov: 15 mm left the totals inside on his printer
export function receiptFeed(value: unknown): number {
  const n = Number(value);
  return value !== null &&
    value !== '' &&
    (RECEIPT_FEEDS as readonly number[]).includes(n)
    ? n
    : DEFAULT_RECEIPT_FEED;
}

export const slipFeed = (feed: number) => feed;

/** Wait between one roll slip and the next print job (bill → bag tag → cash slip). */
export const SLIP_GAP_MS = 1500;

export const slipGap = (mm: number) =>
  Math.round(3000 + (Math.max(0, mm) / 50) * 1000);

export async function printDocument(
  source: Document,
  frame: () => Promise<void>,
  onDone = () => {},
  cancelled = () => false,
) {
  let gap = SLIP_GAP_MS;
  const content = source.getElementById('printroot');
  if (!content?.textContent?.trim() || !content.children.length)
    throw new Error('No printable content. Close print and try again.');
  const host = source.createElement('iframe');
  host.title = 'Receipt / labels';
  host.style.cssText =
    'position:fixed;left:-10000px;top:0;width:800px;height:600px;border:0';
  source.body.appendChild(host);

  let sent = false;
  const remove = () => {
    if (sent) setTimeout(() => host.remove(), 60_000);
    else host.remove();
  };
  try {
    const doc = host.contentDocument,
      win = host.contentWindow;
    if (!doc || !win) throw new Error('Print unavailable');
    // An empty iframe defaults to quirks mode. Match the app's standards mode
    // before measuring receipts so table widths and page height stay consistent.
    doc.open();
    doc.write('<!doctype html><html><head></head><body></body></html>');
    doc.close();
    doc.title = '';
    const base = doc.createElement('base');
    base.href = source.baseURI;
    doc.head.appendChild(base);
    const styles = Array.from(
      source.querySelectorAll('style,link[rel=stylesheet]'),
    ).filter((el) => !content.contains(el));
    // The styles are copied from what this page already has in memory, never downloaded again. After a
    // website update the old stylesheet's file is gone from the server while an open screen still uses it;
    // fetching it again failed with "Printer styles could not load" and no bill or sticker printed until the

    await Promise.all(
      styles.map(
        (el) =>
          new Promise<void>((resolve) => {
            const css = el.tagName === 'LINK' ? inlineSheet(source, el) : null;
            if (css !== null) {
              const style = doc.createElement('style');
              style.textContent = css;
              doc.head.appendChild(style);
              resolve();
              return;
            }
            const clone = doc.importNode(el, true);
            if (clone.tagName !== 'LINK') {
              doc.head.appendChild(clone);
              resolve();
              return;
            }
            // a sheet the page can't read (another site's): link it, but never let it hold up or stop the print
            const timer = setTimeout(resolve, 3000);
            clone.addEventListener(
              'load',
              () => {
                clearTimeout(timer);
                resolve();
              },
              { once: true },
            );
            clone.addEventListener(
              'error',
              () => {
                clearTimeout(timer);
                resolve();
              },
              { once: true },
            );
            doc.head.appendChild(clone);
          }),
      ),
    );
    // Print a snapshot, not the live POS. Clearing the bill cannot erase this job.
    const root = doc.importNode(content, true) as HTMLElement;
    root.style.cssText =
      'display:block!important;position:static;visibility:visible';
    doc.body.appendChild(root);
    const reset = doc.createElement('style');
    reset.textContent =
      'html,body{margin:0!important;padding:0!important;height:auto!important;min-height:0!important;overflow:visible!important;background:white}#printroot{display:block!important}.inv-t tr{break-inside:avoid}.inv{max-width:100%;overflow-wrap:anywhere}';
    doc.head.appendChild(reset);
    await preparePrint(doc, frame);
    {
      const px = Number(
        doc
          .getElementById?.('printroot')
          ?.querySelector<HTMLStyleElement>('style[data-thermal-width]')
          ?.dataset.contentPx,
      );
      if (px > 0) gap = slipGap((px * 25.4) / 96);
    }
    if (cancelled()) {
      remove();
      return remove;
    }
    win.addEventListener(
      'afterprint',
      () => {
        sent = true;
        remove();
        setTimeout(onDone, gap);
      },
      { once: true },
    );
    win.focus();
    win.print();
    return remove;
  } catch (e) {
    remove();
    throw e;
  }
}

/** A loaded stylesheet's rules as text (relative url()s made absolute), or null when the page can't read it. */
export function inlineSheet(source: Document, link: Element): string | null {
  const sheet = Array.from(source.styleSheets).find(
    (x) => x.ownerNode === link,
  );
  if (!sheet) return null;
  let rules: CSSRuleList;
  try {
    rules = sheet.cssRules;
  } catch {
    return null;
  }
  const base = sheet.href || source.baseURI;
  return Array.from(rules)
    .map((r) => r.cssText)
    .join('\n')
    .replace(
      /url\((['"]?)(?!data:|blob:|https?:|\/|#)([^'")]+)\1\)/g,
      (all, q, path) => {
        try {
          return `url(${q}${new URL(path, base).href}${q})`;
        } catch {
          return all;
        }
      },
    );
}

export async function preparePrint(doc: Document, frame: () => Promise<void>) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  await Promise.race([
    doc.fonts?.ready,
    new Promise((resolve) => {
      timer = setTimeout(resolve, 2000);
    }),
  ]);
  clearTimeout(timer);
  await Promise.all(
    Array.from(doc.querySelectorAll<HTMLImageElement>('#printroot img')).map(
      (img) => img.decode().catch(() => undefined),
    ),
  );
  await frame();
  await frame();
  const root = doc.getElementById('printroot'),
    page = root?.querySelector<HTMLStyleElement>('style[data-thermal-width]');
  if (root && page) {
    const old = root.style.cssText;
    try {
      const width = Number(page.dataset.thermalWidth);
      // Measure only the receipt, at the printable roll width. A hidden or
      // unmeasurable receipt must never fall back to the driver's full roll.
      root.style.cssText = `display:block;position:absolute;left:-10000px;top:0;visibility:hidden;width:${width - 4}mm;height:auto;min-height:0`;
      const receipt = root.querySelector<HTMLElement>('.inv');
      const height = receipt
        ? Math.max(receipt.getBoundingClientRect().height, receipt.scrollHeight)
        : 0;
      page.dataset.contentPx = String(height);
      page.textContent = thermalPage(width, height);
    } finally {
      root.style.cssText = old;
    }
  }
}

/** The longest roll page drivers print at full size, in mm. */
export const MAX_ROLL_PAGE = 280;

export const SAFE_ROLL_PAGE = 1000;
export const ROLL_PAGES = [280, 600, 1000] as const;
export const rollPage = (v: unknown) => {
  const n = Number(v);
  return (ROLL_PAGES as readonly number[]).includes(n)
    ? n
    : n > SAFE_ROLL_PAGE
      ? SAFE_ROLL_PAGE
      : MAX_ROLL_PAGE;
};
let rollMax = MAX_ROLL_PAGE;
export const setRollMax = (mm: unknown) => {
  rollMax = rollPage(mm);
};

export function thermalPage(width: number, heightPx: number, max = rollMax) {
  if (![58, 80].includes(width) || !Number.isFinite(heightPx) || heightPx <= 0)
    throw new Error('Invalid receipt dimensions');

  const content = ((heightPx * 25.4) / 96) * 1.03;
  const pages = content + 12 <= max ? 1 : Math.ceil(content / (max - 18));
  const height =
    pages === 1
      ? Math.max(30, Math.ceil(content + 12))
      : Math.ceil(content / pages + 18);
  return `@page{size:${width}mm ${height}mm;margin:2mm 1mm}@page rj-receipt{size:${width}mm ${height}mm;margin:2mm 1mm}`;
}
