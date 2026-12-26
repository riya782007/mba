// In-memory fixtures only. No provider credentials, persistence or shop identifiers.
import {
  ewbCanGenerate,
  ewbRequired,
  ewbValidUntil,
  gstinCheckDigit,
  parseGstin,
  rateFor,
  splitTax,
} from './gst';
import { settlementTotals } from './settlement';
import { mulDiv } from './units';

export const labOrder = {
  shop: 'TEST-MUM',
  sku: 'TEE-104',
  id: 'MKT-1042',
  stock: 36,
  unitPrice: 215000,
  hsn: '6109',
  date: '2026-12-21',
} as const;

type Basket = { quantity: number; destination: '27' | '29' };
type Mode = 'card' | 'upi';
export type LabEvent =
  | ({ type: 'order'; shop: string; sku: string; id: string } & Basket)
  | { type: 'cancel' }
  | { type: 'invoice'; buyerGstin: string; outcome?: 'timeout' }
  | {
      type: 'lookupIrn';
      key: string;
      buyerGstin: string;
      gross: number;
      outcome: 'registered' | 'confirmedAbsent' | 'unknown';
    }
  | { type: 'backupIrp' }
  | { type: 'waybill'; generatedOn: string }
  | {
      type: 'terminal';
      mode: Mode;
      outcome: 'timeout' | 'approved' | 'declined';
    }
  | { type: 'status'; reference: string; amount: number; approved: boolean }
  | { type: 'consent'; granted: boolean }
  | { type: 'queue' | 'dispatch' };

export interface LabState {
  order?: Basket;
  cancelled: boolean;
  irn?: string;
  registration?: {
    key: string;
    phase: 'unknown' | 'cleared' | 'primary' | 'secondary';
  };
  waybill?: { reference: string; until: string };
  attempts: number;
  pending?: { mode: Mode; reference: string };
  paid?: {
    mode: Mode;
    reference: string;
    totals: ReturnType<typeof settlementTotals>;
  };
  consent: boolean;
  message: 'idle' | 'queued' | 'delivered' | 'suppressed';
}

export function startLab(): LabState {
  return { cancelled: false, attempts: 0, consent: false, message: 'idle' };
}

export function labBuyer(destination: Basket['destination']) {
  const prefix = destination + 'ABCDE1234F1Z';
  return prefix + gstinCheckDigit(prefix);
}

export function labQuote({ quantity, destination }: Basket) {
  const taxable = labOrder.unitPrice * quantity;
  const rate = rateFor(labOrder.hsn, labOrder.unitPrice, labOrder.date);
  const tax = splitTax(taxable, rate, '27', destination);
  const gross = taxable + tax.total;
  return {
    taxable,
    tax,
    gross,
    needsWaybill: ewbRequired(gross),
    distance: destination === '29' ? 980 : 160,
  };
}

export function labAvailable(s: LabState) {
  return labOrder.stock - (s.cancelled ? 0 : (s.order?.quantity ?? 0));
}

// One synthetic order and one marketing template per run. Rejected callbacks
// never change the input. Terminal timeouts hold the attempt open until lookup.
export function simulateProvider(s: LabState, e: LabEvent) {
  const result = <T extends string>(code: T, changes?: Partial<LabState>) => ({
    code,
    state: changes ? { ...s, ...changes } : s,
  });
  const order = s.order;
  if (e.type === 'order') {
    if (
      e.shop !== labOrder.shop ||
      e.sku !== labOrder.sku ||
      e.id !== labOrder.id
    )
      return result('unmapped');
    if (order)
      return result(
        e.quantity === order.quantity && e.destination === order.destination
          ? 'duplicate'
          : 'conflict',
      );
    if (
      !Number.isSafeInteger(e.quantity) ||
      e.quantity < 1 ||
      e.quantity > labOrder.stock
    )
      return result('stock');
    return result('reserved', {
      order: { quantity: e.quantity, destination: e.destination },
    });
  }
  if (!order || s.cancelled) return result('inactive');
  const quote = labQuote(order);
  function approve(mode: Mode, reference: string, attempts: number) {
    const gross = quote.gross;
    // Example merchant contract, not an actual provider tariff.
    const fee = mode === 'card' ? mulDiv(gross, 175, 10000) : 0;
    const totals = settlementTotals([
      {
        mode,
        date: labOrder.date,
        gross,
        fee,
        feeGst: mulDiv(fee, 1800, 10000),
      },
    ]);
    return result('paid', {
      attempts,
      pending: undefined,
      paid: { mode, reference, totals },
    });
  }
  // The immutable demo order has a single seller, financial year and INV.
  // The portal is never part of the identity, even when the route changes.
  const key = labOrder.shop + '/2026-27/INV/' + labOrder.id;
  function issue(phase: 'primary' | 'secondary') {
    return result(phase === 'secondary' ? 'backupIssued' : 'invoiced', {
      irn: 'TEST-IRN-' + labOrder.id,
      registration: { key, phase },
    });
  }
  const phase = s.registration?.phase;
  switch (e.type) {
    case 'cancel':
      return s.registration
        ? result('locked')
        : result('released', { cancelled: true });
    case 'invoice':
      try {
        if (parseGstin(e.buyerGstin).gstin !== labBuyer(order.destination))
          return result('buyer');
      } catch {
        return result('buyer');
      }
      if (s.irn) return result('duplicate');
      if (phase === 'unknown') return result('lookupFirst');
      if (phase === 'cleared') return result('useBackup');
      if (e.outcome === 'timeout')
        return result('irpTimeout', {
          registration: { key, phase: 'unknown' },
        });
      return issue('primary');
    case 'lookupIrn':
      if (s.irn) return result('duplicate');
      if (phase !== 'unknown') return result('noLookup');
      if (
        e.key !== key ||
        e.buyerGstin !== labBuyer(order.destination) ||
        e.gross !== quote.gross
      )
        return result('wrongReceipt');
      if (e.outcome === 'unknown') return result('lookupFirst');
      if (e.outcome === 'registered') return issue('primary');
      return result('useBackup', { registration: { key, phase: 'cleared' } });
    case 'backupIrp':
      if (s.irn) return result('duplicate');
      if (phase === 'unknown') return result('lookupFirst');
      if (phase !== 'cleared') return result('notCleared');
      return issue('secondary');
    case 'waybill':
      if (!s.irn) return result('invoiceFirst');
      if (!quote.needsWaybill) return result('below');
      if (s.waybill) return result('duplicate');
      if (!ewbCanGenerate(labOrder.date, e.generatedOn).ok)
        return result('age');
      return result('issued', {
        waybill: {
          reference: 'TEST-EWB-' + labOrder.id,
          until: ewbValidUntil(e.generatedOn, quote.distance),
        },
      });
    case 'terminal': {
      if (!s.irn) return result('invoiceFirst');
      if (s.paid) return result('duplicate');
      if (s.pending) return result('check');
      const attempts = s.attempts + 1;
      const reference = 'TEST-PAY-' + attempts;
      if (e.outcome === 'declined') return result('declined', { attempts });
      if (e.outcome === 'timeout')
        return result('timeout', {
          attempts,
          pending: { reference, mode: e.mode },
        });
      return approve(e.mode, reference, attempts);
    }
    case 'status':
      if (e.amount !== quote.gross) return result('mismatch');
      if (s.paid?.reference === e.reference && e.approved)
        return result('duplicate');
      if (!s.pending || s.pending.reference !== e.reference)
        return result('mismatch');
      return e.approved
        ? approve(s.pending.mode, e.reference, s.attempts)
        : result('declined', { pending: undefined });
    case 'consent':
      if (!e.granted && s.message === 'queued')
        return result('suppressed', { consent: false, message: 'suppressed' });
      return result(e.granted ? 'optedIn' : 'withdrawn', {
        consent: e.granted,
      });
    case 'queue':
      if (!s.paid) return result('payFirst');
      if (!s.consent) return result('blocked');
      if (s.message === 'delivered' || s.message === 'queued')
        return result('duplicate');
      return result('queued', { message: 'queued' });
    case 'dispatch':
      if (!s.consent || s.message === 'suppressed') return result('blocked');
      if (s.message !== 'queued') return result('noQueue');
      return result('delivered', { message: 'delivered' });
  }
}
export type LabResult = ReturnType<typeof simulateProvider>['code'];
