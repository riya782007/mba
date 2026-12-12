import type { ReceiptCut } from './printing';
const ESC = 27,
  GS = 29;
export type Line = {
  t: string;
  bold?: boolean;
  big?: boolean;
  center?: boolean;
  right?: boolean;
};
export function escpos(
  lines: Line[],
  o: {
    feedMm?: number;
    cut?: ReceiptCut;
    qr?: string;
    qrCaption?: string;
    tail?: Line[];
    cutAheadMm?: number;
  } = {},
): Uint8Array {
  if (
    ![o.feedMm ?? 25, o.cutAheadMm ?? 0].every(
      (n) => Number.isFinite(n) && n >= 0 && n <= 200,
    ) ||
    (o.qr?.length ?? 0) > 512
  )
    throw new Error('Invalid job');
  const bytes: number[] = [ESC, 0x40, ESC, 0x74, 0x00]; // reset; code page 437 (plain ASCII is the same in all)
  const text = (s: string) => {
    if (/[^ -~]/.test(s)) throw new Error('Use bitmap printing');
    for (const ch of s) bytes.push(ch.charCodeAt(0) & 0x7f);
  };
  for (const l of lines) {
    bytes.push(ESC, 0x61, l.center ? 1 : l.right ? 2 : 0); // align
    bytes.push(ESC, 0x45, l.bold ? 1 : 0); // bold
    bytes.push(GS, 0x21, l.big ? 0x11 : 0x00); // double width + height
    text(l.t);
    bytes.push(0x0a);
  }
  bytes.push(GS, 0x21, 0, ESC, 0x45, 0);
  if (o.qr) {
    const data = Array.from(new TextEncoder().encode(o.qr)),
      len = data.length + 3;
    bytes.push(ESC, 0x61, 1);
    bytes.push(GS, 0x28, 0x6b, 4, 0, 0x31, 0x41, 0x32, 0x00); // model 2
    bytes.push(GS, 0x28, 0x6b, 3, 0, 0x31, 0x43, 6); // module size 6
    bytes.push(GS, 0x28, 0x6b, 3, 0, 0x31, 0x45, 0x31); // error correction M
    bytes.push(GS, 0x28, 0x6b, len & 0xff, len >> 8, 0x31, 0x50, 0x30, ...data);
    bytes.push(GS, 0x28, 0x6b, 3, 0, 0x31, 0x51, 0x30); // print it
    if (o.qrCaption) {
      text(o.qrCaption);
      bytes.push(0x0a);
    }
    bytes.push(ESC, 0x61, 0);
  }

  const gapDots =
    o.cutAheadMm &&
    o.cutAheadMm >= 5 &&
    o.cutAheadMm <= 120 &&
    o.cut !== 'manual'
      ? Math.round(o.cutAheadMm * 8)
      : 0;
  let y = 0,
    pending = !!gapDots && !!o.tail?.length;
  const feedDots = (n: number) => {
    for (let left = Math.round(n); left > 0; left -= 255)
      bytes.push(ESC, 0x4a, Math.min(255, left));
    y += Math.max(0, Math.round(n));
  };
  const cutNow = () => {
    feedDots(gapDots - y);
    bytes.push(GS, 0x56, o.cut === 'full' ? 0x00 : 0x01);
    pending = false;
  };
  if (pending) feedDots(24); // 3 mm under the bill; the cut falls here
  y = 0;
  if (pending) feedDots(24); // and 3 mm above the slip
  for (const l of o.tail || []) {
    // a slip joined below (cash slip on the same paper)
    const h = l.big ? 60 : 30; // dots this line moves the paper (set just below)
    if (pending && y + h > gapDots) cutNow();
    bytes.push(
      ESC,
      0x33,
      h,
      ESC,
      0x61,
      l.center ? 1 : l.right ? 2 : 0,
      ESC,
      0x45,
      l.bold ? 1 : 0,
      GS,
      0x21,
      l.big ? 0x11 : 0x00,
    );
    text(l.t);
    bytes.push(0x0a);
    y += h;
  }
  if (pending) cutNow(); // a slip shorter than the gap: cut once it is past
  bytes.push(ESC, 0x32, GS, 0x21, 0, ESC, 0x45, 0, ESC, 0x61, 0);
  // with a measured cutter gap the last piece must also clear the cutter, or the cut would go through the slip
  const feed = Math.max(
    0,
    Math.round((o.feedMm ?? 25) / 0.125),
    gapDots ? gapDots + 24 : 0,
  ); // dots (8 per mm)
  for (let left = feed; left > 0; left -= 255)
    bytes.push(ESC, 0x4a, Math.min(255, left));
  if (o.cut !== 'manual') bytes.push(GS, 0x56, o.cut === 'full' ? 0x00 : 0x01);
  return Uint8Array.from(bytes);
}
