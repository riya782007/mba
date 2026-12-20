import { ErpError } from './units';

type Movement = 'opening' | 'earn' | 'redeem' | 'refund' | 'reverse' | 'expire';
type Horizon = 'overdue' | 'soon' | 'later' | 'never';
export type LoyaltyMovements = Partial<
  Record<Movement | Horizon, { points: string; value: string }>
>;

function safe(value: string | number) {
  const result = Number(value);
  if (!Number.isSafeInteger(result)) throw new ErpError('OVERFLOW');
  return result;
}

// Movement amounts are signed paise at posting time. A later rule change
// must never reprice old points. A missing chart is different from zero.
export function reconcileLoyalty(
  entries: LoyaltyMovements,
  creditBalance: string | null,
) {
  const read = (kind: Movement | Horizon) => ({
    points: safe(entries[kind]?.points ?? '0'),
    value: safe(entries[kind]?.value ?? '0'),
  });
  const movements = {
    opening: read('opening'),
    earn: read('earn'),
    redeem: read('redeem'),
    refund: read('refund'),
    reverse: read('reverse'),
    expire: read('expire'),
  };
  const expiry = {
    overdue: read('overdue'),
    soon: read('soon'),
    later: read('later'),
    never: read('never'),
  };
  const totalOf = (rows: { points: number; value: number }[]) =>
    rows.reduce(
      (total, row) => ({
        points: safe(total.points + row.points),
        value: safe(total.value + row.value),
      }),
      { points: 0, value: 0 },
    );
  const closing = totalOf(Object.values(movements));
  const byExpiry = totalOf(Object.values(expiry));
  if (closing.points !== byExpiry.points || closing.value !== byExpiry.value)
    throw new ErpError('LOYALTY_TOTAL_MISMATCH');
  const ledger = creditBalance === null ? null : safe(creditBalance);
  return {
    ...movements,
    closing,
    expiry,
    ledger,
    difference: ledger === null ? null : safe(closing.value - ledger),
  };
}

export type LoyaltyReconciliation = ReturnType<typeof reconcileLoyalty>;
