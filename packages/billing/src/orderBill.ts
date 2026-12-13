// Adapted from Yogendra 493afea. Compat helpers operate on bounded integer paise.
import { multiplyByRatio } from '@mba/money';
export type BillTax = 'none' | 'inclusive' | 'exclusive';
export function ratio(value: number, num: number, den: number) {
  return Number(
    multiplyByRatio(
      { amountMinor: BigInt(value), currency: 'INR' },
      BigInt(num),
      BigInt(den),
    ).amountMinor,
  );
}
export function orderStoredTotalPaise(x: {
  itemsPaise: number;
  packingPaise?: number;
  courierPaise?: number;
  adjustmentPaise?: number;
  channel?: string;
  billType?: string;
}) {
  return (
    x.itemsPaise +
    (x.packingPaise ?? 0) +
    (x.courierPaise ?? 0) +
    (x.adjustmentPaise ?? 0)
  );
}
export const orderPayablePaise = (n: number, tax: BillTax, rate = 3) =>
  tax === 'exclusive' ? n + ratio(n, rate, 100) : n;
export const taxFromBill = (type: string, mode: string | null): BillTax =>
  type === 'cash' ? 'none' : mode === 'exclusive' ? 'exclusive' : 'inclusive';
export const billTypeFromTax = (tax: BillTax) =>
  tax === 'none' ? 'cash' : 'gst';
export const gstModeFromTax = (tax: BillTax) => (tax === 'none' ? null : tax);
