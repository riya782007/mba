import { ErpError, int, isoDate } from './units';

// GST returns (Ginesys EaseMyGST data side): GSTR-1 section for each outward
// document and the GSTR-3B input tax credit set-off.

// Invoice-wise reporting of inter-state supplies to unregistered persons
// (Table 5, B2C Large): above ₹2.5 lakh until 31 Jul 2024, above ₹1 lakh from
// 1 Aug 2024 (Notification 12/2024-Central Tax).
export function b2clThreshold(date: string) {
  return isoDate(date) >= '2024-08-01' ? 10_000_000 : 25_000_000;
}

export type Gstr1Section = 'b2b' | 'b2cl' | 'b2cs';

export function gstr1Section(x: {
  gstin: string | null;
  interState: boolean;
  invoiceValue: number;
  date: string;
}): Gstr1Section {
  int(x.invoiceValue, 'value');
  if (x.gstin) return 'b2b';
  if (x.interState && x.invoiceValue > b2clThreshold(x.date)) return 'b2cl';
  return 'b2cs';
}

export interface Heads {
  igst: number;
  cgst: number;
  sgst: number;
}

// Set-off of input tax credit against output tax (Sections 49, 49A, 49B and
// Rule 88A): IGST credit first against IGST, then against CGST and SGST; CGST
// credit against CGST, then IGST; SGST credit against SGST, then IGST. CGST
// credit can never pay SGST, nor SGST credit CGST. What is left is paid in cash.
export function setOff(liability: Heads, credit: Heads) {
  for (const h of [liability, credit])
    for (const k of ['igst', 'cgst', 'sgst'] as const)
      if (!Number.isSafeInteger(h[k]) || h[k] < 0)
        throw new ErpError('INVALID_AMOUNT', { head: k });
  const due = { ...liability };
  const left = { ...credit };
  const used: Record<string, number> = {};
  const use = (from: keyof Heads, to: keyof Heads) => {
    const n = Math.min(left[from], due[to]);
    left[from] -= n;
    due[to] -= n;
    if (n) used[`${from}->${to}`] = n;
  };
  use('igst', 'igst');
  use('igst', 'cgst');
  use('igst', 'sgst');
  use('cgst', 'cgst');
  use('cgst', 'igst');
  use('sgst', 'sgst');
  use('sgst', 'igst');
  return { used, cash: due, carryForward: left };
}
