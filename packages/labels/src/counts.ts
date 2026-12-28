export const numericDigits = (value: unknown) =>
  String(value ?? '').replace(/[०-९]/g, (d) => String(d.charCodeAt(0) - 0x966));
/** Normalize visible counts without confusing pieces, packets and sticker copies. */
export function readCount(value: unknown): string {
  const raw = numericDigits(value)
    .trim()
    .replace(/^(\d[\d,]*(?:\.0+)?)\s*(?:PCS?|PIECES?|NOS?)\.?$/i, '$1');
  if (
    raw.includes(',') &&
    !/^\d{1,3}(?:,\d{3})+(?:\.0+)?$/.test(raw) &&
    !/^\d{1,2}(?:,\d{2})+,\d{3}(?:\.0+)?$/.test(raw)
  )
    return raw;
  const numeric = raw.replace(/,/g, '');
  if (!/^\d+(?:\.0+)?$/.test(numeric)) return raw;
  const n = Number(numeric);
  return Number.isSafeInteger(n) && n > 0 ? String(n) : raw;
}
export function readPacketSize(value: unknown): string {
  const raw = numericDigits(value).trim();
  const dozen = /^(\d+(?:\.0+)?)\s*(?:DOZ(?:EN)?S?\.?|DZN)$/i.exec(raw);
  if (dozen) return readCount(String(Number(dozen[1]) * 12));
  const count =
    /^(?:X\s*)?(\d[\d,]*(?:\.0+)?)(?:\s*(?:PCS?|PIECES?|PAIR|SET)(?:\s*(?:\/|PER)\s*(?:BOX|PACKET|PKT|PACK))?)?$/i.exec(
      raw,
    );
  return readCount(count?.[1] ?? raw);
}
