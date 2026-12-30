import type { BillingSettings, BillInput } from '@mba/contracts';

import type { Totals } from './index';
export type Party = BillingSettings['seller'] & { id: string; code?: string };
export type RackStock = {
  wholesale?: number;
  variant: string;
  rack: string;
  location: string;
  sku: string;
  name: string;
  colour: string;
  article: string;
  pieces: number;
  rate: number;
  aliases?: string[];
};
export type BillKind =
  'estimate' | 'cash' | 'gst' | 'order' | 'return' | 'openReturn';
export type Snapshot = Omit<BillInput, 'lines' | 'tax'> & {
  tax: 'inclusive' | 'exclusive' | 'none';
  seller: BillingSettings['seller'];
  buyer?: Party;
  mode?: string;
  lines: (BillInput['lines'][number] &
    Pick<RackStock, 'sku' | 'name' | 'colour' | 'location' | 'article'> & {
      bps: number;
      hsn: string;
    })[];
  totals: Totals;
};
export type DocumentRow = {
  id: string;
  version: number;
  state: string;
  number: string;
  kind: BillKind;
  snapshot: Snapshot;
  total: number;
  date: string;
  source: string | null;
  returned: Record<string, number>;
  due: number;
  reason: string | null;
  websiteOrder?: string | null;
  dispatch?: { tracking: string; carrier: string; delivered: boolean };
};
export type Entry = {
  id: string;
  operation: string;
  bill: string | null;
  customer: string | null;
  amount: number;
  account: string;
  kind: string;
  date: string;
  note: string;
};
export type BillingView = {
  shop: string;
  user: string;
  actions: string[];
  version: number;
  config: BillingSettings;
  stock: RackStock[];
  customers: Party[];
  documents: DocumentRow[];
  entries: Entry[];
  active: boolean;
  // Kachha book lock for the "both" billing style: minutes before the
  // estimates hide again on a screen, or null when the owner set no code.
  kachhaLock: { minutes: number } | null;
  // Owner only: today's kachha and pakka totals and who touched kachha bills.
  kachhaReport?: KachhaReport;
};
export type KachhaReport = {
  today: {
    kachha: number;
    pakka: number;
    kachhaCount: number;
    pakkaCount: number;
  };
  log: {
    date: string;
    action: string;
    name: string;
    number: string | null;
    reason?: string | null;
  }[];
};
