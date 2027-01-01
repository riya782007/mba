/*
 * Multi-page and PDF bills (Rungnna): suppliers often send a bill as a PDF on
 * WhatsApp, or a long bill as two or three photos. Each PDF page is drawn here
 * on the device as a picture and read like a photo; the pages' rows are then
 * joined in order. Nothing leaves the device until the trader reads the bill.
 */
import { normalize, numericDigits } from '@mba/labels';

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
    if (doc.numPages > max) throw new Error('TOO_MANY_PAGES');
    for (let n = 1; n <= doc.numPages; n++) {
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

// Only trim an exact, numbered suffix/prefix at a page boundary. A supplier
// can legitimately repeat the same design in two colours or several packets.
function rowKey(r: Row) {
  if (
    !r.sr.trim() ||
    !(r.name.trim() || r.article.trim()) ||
    !r.quantity.trim() ||
    !r.cost.trim()
  )
    return;
  return JSON.stringify(
    [
      r.sr,
      r.article,
      r.name,
      r.colour,
      r.unit,
      r.quantity,
      r.pack,
      r.cost,
      r.amount,
      r.rate,
      r.stickers,
    ].map((v) => numericDigits(normalize(v))),
  );
}
function overlap(left: Row[], right: Row[]) {
  const a = left.map(rowKey),
    b = right.map(rowKey);
  for (let size = Math.min(a.length, b.length); size > 0; size--) {
    if (a.slice(-size).every((k, i) => k !== undefined && k === b[i]))
      return size;
  }
  return 0;
}

/** The first page supplies the header, the final page the totals. */
export function joinPages(pages: Draft[]): Draft | undefined {
  const [first] = pages;
  if (!first) return undefined;
  for (const key of ['supplier', 'bill', 'date'] as const) {
    const values = new Set(
      pages.map((p) => numericDigits(normalize(p[key]))).filter(Boolean),
    );
    if (values.size > 1) throw new Error('DIFFERENT_BILLS');
  }
  const pick = <K extends keyof Draft>(k: K, last = false) =>
    (last ? [...pages].reverse() : pages).find((p) => p[k])?.[k] ?? first[k];
  const lines: Row[] = [];
  for (const [i, page] of pages.entries()) {
    lines.push(
      ...page.lines.slice(overlap(pages[i - 1]?.lines ?? [], page.lines)),
    );
    if (lines.length > 250) throw new Error('TOO_MANY_ROWS');
  }
  return {
    ...first,
    supplier: pick('supplier'),
    bill: pick('bill'),
    date: pick('date'),
    tax: pick('tax', true),
    freight: pick('freight', true),
    total: pick('total', true),
    printedQuantities: pages.at(-1)?.printedQuantities,
    lines,
  };
}
