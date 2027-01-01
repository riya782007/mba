/*
 * Multi-page and PDF bills (Rungnna): suppliers often send a bill as a PDF on
 * WhatsApp, or a long bill as two or three photos. Each PDF page is drawn here
 * on the device as a picture and read like a photo; the pages' rows are then
 * joined in order. Nothing leaves the device until the trader reads the bill.
 */
import type { Draft, Row } from './model';

export const isPdf = (f: File) =>
  f.type === 'application/pdf' || /\.pdf$/i.test(f.name);

/** A canvas as a JPEG data URL the bill reader accepts (under ~950 KB). */
function jpeg(canvas: HTMLCanvasElement) {
  for (const q of [0.9, 0.78, 0.62, 0.46]) {
    const src = canvas.toDataURL('image/jpeg', q);
    if (src.length < 950000) return src;
  }
  throw new Error('PAGE_TOO_LARGE');
}

/** Each PDF page as a picture, at most `max` pages. */
export async function pdfPages(file: File, max = 8) {
  if (file.size > 20000000) throw new Error('PDF_TOO_LARGE');
  const pdfjs = await import('pdfjs-dist');
  // Runs pdf.js on this page without a separate worker file to host.
  const g = globalThis as { pdfjsWorker?: unknown };
  // @ts-expect-error The worker module ships without type declarations.
  g.pdfjsWorker ??= await import('pdfjs-dist/build/pdf.worker.min.mjs');
  const doc = await pdfjs.getDocument({
    data: new Uint8Array(await file.arrayBuffer()),
  }).promise;
  try {
    const out: string[] = [];
    for (let n = 1; n <= Math.min(doc.numPages, max); n++) {
      const page = await doc.getPage(n);
      const base = page.getViewport({ scale: 1 });
      const scale = Math.min(3, 1600 / Math.max(base.width, base.height));
      const view = page.getViewport({ scale });
      const canvas = document.createElement('canvas');
      canvas.width = Math.ceil(view.width);
      canvas.height = Math.ceil(view.height);
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('PDF_UNREADABLE');
      ctx.fillStyle = 'white';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({ canvas, canvasContext: ctx, viewport: view }).promise;
      out.push(jpeg(canvas));
    }
    return { pages: out, total: doc.numPages };
  } finally {
    await doc.destroy();
  }
}

/** A data URL as a File, so a PDF page can be cropped like a photo. */
export async function pageFile(src: string, name: string) {
  // Decoded here: the site's security policy does not let fetch read data URLs.
  const bin = atob(src.slice(src.indexOf(',') + 1));
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new File([bytes], name, { type: 'image/jpeg' });
}

const rowKey = (r: Row) =>
  [r.sr, r.article, r.name, r.quantity, r.cost, r.amount]
    .map((v) =>
      String(v ?? '')
        .trim()
        .toUpperCase(),
    )
    .join('|');

/**
 * One bill from the readings of its pages, in page order: the header from
 * the first page that has it, money totals from the last page that has them
 * (they print at the end), and every row once. A row repeated where two
 * photos overlap is kept once.
 */
export function joinPages(pages: Draft[]): Draft | undefined {
  const [first] = pages;
  if (!first) return undefined;
  const pick = <K extends keyof Draft>(k: K, last = false) =>
    (last ? [...pages].reverse() : pages).find((p) => p[k])?.[k] ?? first[k];
  const lines: Row[] = [];
  for (const [i, page] of pages.entries()) {
    const previous = new Set(
      (i > 0 ? (pages[i - 1]?.lines ?? []) : []).map(rowKey),
    );
    for (const row of page.lines)
      if (!(
        previous.has(rowKey(row)) &&
        lines.some((l) => rowKey(l) === rowKey(row))
      ))
        lines.push(row);
  }
  return {
    ...first,
    supplier: pick('supplier'),
    bill: pick('bill'),
    date: pick('date'),
    tax: pick('tax', true),
    freight: pick('freight', true),
    total: pick('total', true),
    lines,
  };
}
