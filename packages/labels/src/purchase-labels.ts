import type { BagLabel } from './bag-labels';
import type { Product, Purchase } from './products';

/* `line` = the line of the supplier's bill these labels are for, printed small on each sticker so whoever is
   labelling knows which goods (which line of the bill) a sticker goes on. */
export type PurchaseLabelJob = {
  p: Product;
  qtyOnLabel: number;
  copies: number;
  line?: number | string;
  labelIndex?: number;
  bag?: BagLabel;
  sourceQr?: string;
  tag?: string;
  blank?: boolean;
  purchaseLineId?: string;
};
export function productForLabel(p: Product, qtyOnLabel: number): Product {
  return {
    ...p,
    pack: qtyOnLabel,
    cost_code: p.cost_code?.replace(
      /X\d+[A-Z]+$/i,
      `X${qtyOnLabel}${p.type || 'PCS'}`,
    ),
  };
}
export function purchaseLabelJobs(
  purchase: Purchase,
  products: Product[],
): PurchaseLabelJob[] {
  if (purchase.deleted || purchase.status !== 'final')
    throw new Error('Save the purchase before printing labels');
  const map = new Map(products.map((p) => [p.id, p]));
  const jobs = purchase.items.flatMap((line, i) => {
    const sr = line.bill_sr?.trim() || i + 1; // the supplier bill's own serial when it was read ("1-10")
    const stored = map.get(line.product_id);
    const pack = line.label_pack ?? line.pack ?? 1;
    if (
      line.print_qty !== undefined &&
      (!Number.isSafeInteger(line.print_qty) ||
        line.print_qty < 0 ||
        line.print_qty > 5000)
    )
      throw new Error('Check purchase sticker quantities');
    const multiplier = line.label_multiplier ?? 1;
    if (![1, 2, 3].includes(multiplier))
      throw new Error('Check purchase label multiplier');
    if (line.print_qty === 0) return [];
    if (!stored || stored.deleted || !stored.item.trim())
      throw new Error(
        'A purchase item is missing its product/name. Review it before printing.',
      );
    const p = {
      ...stored,
      style: line.style ?? stored.style,
      color: line.color ?? stored.color,
      rate: line.rate || stored.rate,
      entry_code: line.entry_code,
    };
    if (
      !Number.isSafeInteger(line.qty) ||
      line.qty < 1 ||
      !Number.isSafeInteger(pack) ||
      pack < 1
    )
      throw new Error('Check purchase label quantities');
    if (
      line.print_qty !== undefined &&
      line.print_qty !== Math.ceil(line.qty / pack)
    )
      return [
        {
          p,
          qtyOnLabel: pack,
          copies: line.print_qty * multiplier,
          line: sr,
          purchaseLineId: line.id,
        },
      ];
    const full = Math.floor(line.qty / pack),
      remainder = line.qty % pack;
    return [
      ...(full
        ? [
            {
              p,
              qtyOnLabel: pack,
              copies: full * multiplier,
              line: sr,
              purchaseLineId: line.id,
            },
          ]
        : []),
      ...(remainder
        ? [
            {
              p,
              qtyOnLabel: remainder,
              copies: multiplier,
              line: sr,
              purchaseLineId: line.id,
            },
          ]
        : []),
    ];
  });
  if (!jobs.length && !purchase.items.length)
    throw new Error('This purchase has no items to print');
  if (jobs.reduce((n, j) => n + j.copies, 0) > 5000)
    throw new Error(
      'Purchase has over 5000 labels. Prepare smaller batches from the item form.',
    );
  return jobs;
}

/** An odd last packet is a second run with the same paper line and SKU.
 * Use stored runs, never rebuild a printed sticker from today's catalogue. */
export function purchasePrintRows(snapshot: PurchaseLabelJob[]) {
  const groups: { first: number; copies: number; runs: PurchaseLabelJob[] }[] =
    [];
  for (const [first, job] of snapshot.entries()) {
    if (!job.line || job.tag || job.blank || job.bag || job.sourceQr) return [];
    const previous = groups.at(-1);
    const head = previous?.runs[0];
    if (
      previous &&
      head &&
      head.line === job.line &&
      head.p.id === job.p.id &&
      head.qtyOnLabel > job.qtyOnLabel &&
      job.copies === 1 &&
      previous.runs.length === 1
    ) {
      previous.runs.push(job);
      previous.copies += job.copies;
    } else groups.push({ first, copies: job.copies, runs: [job] });
  }
  return groups;
}
