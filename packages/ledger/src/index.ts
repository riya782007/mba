export function fifo(
  bills: { id: string; due: number }[],
  received: number,
  advance: boolean,
) {
  if (!Number.isSafeInteger(received) || received <= 0)
    throw new RangeError('INVALID_AMOUNT');
  const rows: { id: string | null; amount: number }[] = [];
  for (const b of bills) {
    if (!Number.isSafeInteger(b.due) || b.due < 0)
      throw new RangeError('INVALID_BALANCE');
    const amount = Math.min(b.due, received);
    if (amount) rows.push({ id: b.id, amount });
    received -= amount;
    if (!received) break;
  }
  if (received && !advance) throw new RangeError('ADVANCE_CONFIRMATION');
  if (received) rows.push({ id: null, amount: received });
  return rows;
}
export function balanced(values: number[]) {
  return (
    values.length > 1 &&
    values.every((v) => Number.isSafeInteger(v) && v !== 0) &&
    values.reduce((s, v) => s + BigInt(v), 0n) === 0n
  );
}
