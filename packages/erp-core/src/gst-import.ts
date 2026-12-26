import { parseGstin } from './gst';
import type { Invoice } from './reconcile';
import { ErpError, int } from './units';

function invalid(): never {
  throw new ErpError('INVALID_2B_FILE');
}
function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    return invalid();
  return value as Record<string, unknown>;
}
function paise(value: unknown) {
  if (typeof value !== 'string' && typeof value !== 'number') return invalid();
  const match = /^(-?)(\d{1,10})(?:\.(\d{1,2}))?$/.exec(String(value).trim());
  if (!match) return invalid();
  return (
    (match[1] ? -1 : 1) *
    (Number(match[2]) * 100 + Number((match[3] ?? '').padEnd(2, '0')))
  );
}
function amounts(row: Record<string, unknown>) {
  if (row.igst == null && row.cgst == null && row.sgst == null)
    return invalid();
  return {
    taxable: paise(row.txval),
    tax: paise(row.igst ?? 0) + paise(row.cgst ?? 0) + paise(row.sgst ?? 0),
  };
}
function invoice(
  gstin: unknown,
  number: unknown,
  values: { taxable: number; tax: number },
  ims?: string,
  credit?: unknown,
): Invoice {
  if (
    typeof gstin !== 'string' ||
    typeof number !== 'string' ||
    !number.trim() ||
    number.trim().length > 16
  )
    return invalid();
  if (
    Math.abs(values.taxable) > 100_000_000_000 ||
    Math.abs(values.tax) > 100_000_000_000
  )
    return invalid();
  if (
    ims !== undefined &&
    ims !== '' &&
    ims !== 'accepted' &&
    ims !== 'pending' &&
    ims !== 'rejected'
  )
    return invalid();
  if (credit != null && credit !== 'N' && credit !== 'Y') return invalid();
  return {
    gstin: parseGstin(gstin).gstin,
    number: number.trim(),
    ...values,
    ...(ims ? { ims: ims as Invoice['ims'] } : {}),
    ...(credit === 'N' ? { itcUnavailable: true } : {}),
  };
}
// Deliberately narrow CSV template. Reject a bad row instead of silently
// changing an amount or comparing a partial upload with a full ledger.
export function read2B(
  text: string,
  scope?: { month: string; gstin?: string | null },
) {
  const data = text.trim();
  const out: Invoice[] = [];
  if (data.startsWith('{')) {
    const j = object(object(JSON.parse(data)).data);
    if (
      scope &&
      j.rtnprd !== undefined &&
      j.rtnprd !== scope.month.slice(5) + scope.month.slice(0, 4)
    )
      throw new ErpError('WRONG_PERIOD');
    if (
      scope &&
      j.gstin !== undefined &&
      (!scope.gstin || scope.gstin !== j.gstin)
    )
      throw new ErpError('WRONG_GSTIN');
    const groups = object(j.docdata).b2b;
    if (!Array.isArray(groups)) return invalid();
    for (const group of groups) {
      const supplier = object(group);
      if (!Array.isArray(supplier.inv)) return invalid();
      for (const entry of supplier.inv) {
        const row = object(entry);
        let values;
        if (row.txval !== undefined) values = amounts(row);
        else {
          if (!Array.isArray(row.items) || !row.items.length) return invalid();
          let taxable = 0,
            tax = 0;
          for (const item of row.items) {
            const part = amounts(object(item));
            taxable = int(
              taxable + part.taxable,
              'amount',
              Number.MIN_SAFE_INTEGER,
            );
            tax = int(tax + part.tax, 'tax', Number.MIN_SAFE_INTEGER);
          }
          values = { taxable, tax };
        }
        out.push(
          invoice(supplier.ctin, row.inum, values, undefined, row.itcavl),
        );
      }
    }
  } else {
    const [header, ...lines] = data.split(/\r?\n/);
    const cells = (s: string) =>
      s.split(',').map((c) =>
        c
          .trim()
          .replace(/^"([^"]*)"$/, '$1')
          .trim(),
      );
    const columns = cells(header ?? '')
      .join(',')
      .toLowerCase();
    if (
      columns !== 'gstin,invoice,taxable,tax' &&
      columns !== 'gstin,invoice,taxable,tax,ims'
    )
      return invalid();
    for (const line of lines) {
      const fields = cells(line);
      if (
        fields.length !== (columns.endsWith(',ims') ? 5 : 4) ||
        fields.some((f) => f.includes('"'))
      )
        return invalid();
      const [gstin, number, taxable, tax, ims] = fields;
      out.push(
        invoice(
          gstin,
          number,
          { taxable: paise(taxable), tax: paise(tax) },
          ims?.toLowerCase(),
        ),
      );
    }
  }
  if (!out.length || out.length > 5000) return invalid();
  return out;
}
