import type { PurchaseLabelJob } from './purchase-labels';

// ERP items on the shop's label printers. The ERP sends a batch to a label
// counter's print queue; that counter prints it with its own saved printer
// setup, like a supplier bill's labels. The label carries the item's barcode
// (or its SKU), so it scans at both counters.

export type ErpLabelItem = {
  id: string;
  sku: string;
  barcode: string | null;
  style: string;
  styleCode: string;
  size: string;
  colour: string;
  uom: string;
  /** Selling price in paise. */
  rsp: number;
  mrp: number;
  copies: number;
};

export const ERP_LABEL_MAX = 5000;

export function erpLabelJobs(
  items: readonly ErpLabelItem[],
): PurchaseLabelJob[] {
  const jobs = items
    .filter((i) => i.copies > 0)
    .map((i, n) => {
      if (!Number.isSafeInteger(i.copies) || i.copies > ERP_LABEL_MAX)
        throw new Error('Check label copies');
      return {
        p: {
          id: i.id,
          code: (i.barcode || i.sku).toUpperCase(),
          item: i.style,
          type: i.uom || 'PCS',
          style: i.styleCode,
          color: i.colour,
          size: i.size,
          tk: '',
          rate: i.rsp,
          mrp: i.mrp,
          pack: 1,
        },
        qtyOnLabel: 1,
        copies: i.copies,
        line: n + 1,
      };
    });
  const total = jobs.reduce((t, j) => t + j.copies, 0);
  if (!total) throw new Error('Choose at least one label');
  if (total > ERP_LABEL_MAX) throw new Error('At most 5,000 labels a batch');
  return jobs;
}
