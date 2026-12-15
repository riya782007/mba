/**
 * ZPL II (^XA / ^GFA / ^XZ) thermal printer encoder for Zebra ZD220/ZD230/GK420d/ZT230
 * and ZPL-emulation label printers at 203 DPI (8 dots/mm) or 300 DPI (12 dots/mm).
 */

export type ZplMediaSensor = 'gap' | 'bline' | 'continuous';

export interface ZplRowBitmap {
  readonly width: number;
  readonly height: number;
  /** TSPL polarity bitmap (`0` = black dot, `1` = white paper, unused tail bits = `1`). */
  readonly bytes: Uint8Array;
}

export interface ZplBitmapCfg {
  readonly dpi?: 203 | 300;
  readonly density?: number;
  readonly speed?: number;
  readonly mediaSensor?: ZplMediaSensor;
  readonly offX?: number;
  readonly offY?: number;
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

function zplDotsPerMm(dpi?: 203 | 300): 8 | 12 {
  return dpi === 300 ? 12 : 8;
}

/**
 * Convert TSPL 1-bit row bytes (`0` = black, `1` = white) into uppercase ZPL `^GFA` ASCII hex
 * (`1` = black, `0` = white). Inverting each byte also guarantees unused right-edge bits (`1` -> `0`)
 * never paint black edge artifacts.
 */
export function tsplToZplHex(bytes: Uint8Array): string {
  const hex: string[] = new Array(bytes.length);
  for (let i = 0; i < bytes.length; i++) {
    const inverted = ~(bytes[i] ?? 0) & 0xff;
    hex[i] = inverted.toString(16).toUpperCase().padStart(2, '0');
  }
  return hex.join('');
}

/**
 * Invert TSPL bitmap bytes (`0` = black) to raw ZPL polarity (`1` = black) as bytes.
 */
export function tsplToZplBitmap(bytes: Uint8Array): Uint8Array {
  const out = new Uint8Array(bytes.length);
  for (let i = 0; i < bytes.length; i++) {
    out[i] = ~(bytes[i] ?? 0) & 0xff;
  }
  return out;
}

function mediaTrackingCommand(sensor: ZplMediaSensor | undefined): string {
  if (sensor === 'bline') return '^MNM';
  if (sensor === 'continuous') return '^MNN';
  return '^MNY';
}

/**
 * Encode one rendered bitmap row (`1` label row across 1-up or 2-up web) as a single `^XA...^XZ`
 * ZPL II graphic label using uncompressed ASCII hex (`^GFA`) for maximum firmware compatibility.
 */
export function encodeZplBitmapRow(
  cfg: ZplBitmapCfg,
  bitmap: ZplRowBitmap,
): Uint8Array {
  const dpm = zplDotsPerMm(cfg.dpi);
  const bytesPerRow = Math.ceil(bitmap.width / 8);
  const totalBytes = bytesPerRow * bitmap.height;
  if (bitmap.bytes.length !== totalBytes) {
    throw new Error(
      `Invalid ZPL bitmap size: expected ${totalBytes} bytes (${bytesPerRow}x${bitmap.height}), got ${bitmap.bytes.length}.`,
    );
  }
  // Map TSPL density (0..15) onto ZPL absolute darkness (02..30) and print speed (2..12 ips).
  const sd = clamp(Math.round(((cfg.density ?? 10) / 15) * 30), 2, 30)
    .toString()
    .padStart(2, '0');
  const speed = clamp(Math.round(cfg.speed ?? 3), 2, 12);
  // ZPL ^LS shifts left/right (-9999..9999) and ^LT shifts top/bottom (-120..120 dots).
  const shiftX = Math.round((cfg.offX ?? 0) * dpm);
  const shiftY = clamp(Math.round((cfg.offY ?? 0) * dpm), -120, 120);
  const tracking = mediaTrackingCommand(cfg.mediaSensor);
  const hexData = tsplToZplHex(bitmap.bytes);

  const zpl = [
    '^XA',
    `~SD${sd}`,
    `^PR${speed}`,
    tracking,
    `^PW${bitmap.width}`,
    `^LL${bitmap.height}`,
    '^LH0,0',
    shiftX !== 0 ? `^LS${shiftX}` : '',
    shiftY !== 0 ? `^LT${shiftY}` : '',
    `^FO0,0^GFA,${totalBytes},${totalBytes},${bytesPerRow},${hexData}^FS`,
    '^PQ1,0,1,Y',
    '^XZ',
    '',
  ]
    .filter(Boolean)
    .join('\r\n');

  return new TextEncoder().encode(zpl);
}
