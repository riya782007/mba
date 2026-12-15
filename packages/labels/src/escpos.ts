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

/**
 * Normalize ₹, diacritics, quotes, dashes, and control bytes into safe Code-Page-437 ASCII
 * so thermal POS printers never stall or emit garbage bytes.
 */
export function sanitizeEscposText(raw: string): string {
  return (
    String(raw || '')
      .replace(/₹/g, 'Rs.')
      .replace(/[–—]/g, '-')
      .replace(/[“”]/g, '"')
      .replace(/[‘’]/g, "'")
      .normalize('NFKD')
      .replace(/[\u0300-\u036f]/g, '')
      // eslint-disable-next-line no-control-regex
      .replace(/[\u0000-\u001f\u007f]/g, ' ')
      .replace(/[^ -~]/g, '')
      .replace(/\s{2,}/g, ' ')
      .trim()
  );
}

export function escpos(
  lines: Line[],
  o: {
    feedMm?: number;
    cut?: ReceiptCut;
    qr?: string;
    qrCaption?: string;
    tail?: Line[];
    cutAheadMm?: number;
    dpi?: 203 | 300;
    cols?: 32 | 42 | 48;
    sanitize?: boolean;
  } = {},
): Uint8Array {
  if (
    ![o.feedMm ?? 25, o.cutAheadMm ?? 0].every(
      (n) => Number.isFinite(n) && n >= 0 && n <= 200,
    ) ||
    (o.qr?.length ?? 0) > 512
  )
    throw new Error('Invalid job');
  const dpm = o.dpi === 300 ? 12 : 8;
  const bytes: number[] = [ESC, 0x40, ESC, 0x74, 0x00]; // reset; code page 437
  const text = (rawStr: string) => {
    const s = o.sanitize ? sanitizeEscposText(rawStr) : rawStr;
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
    bytes.push(GS, 0x28, 0x6b, 3, 0, 0x31, 0x43, o.dpi === 300 ? 9 : 6); // module size scaled by DPI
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
      ? Math.round(o.cutAheadMm * dpm)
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
  const marginDots = Math.round(3 * dpm);
  if (pending) feedDots(marginDots); // 3 mm under the bill; the cut falls here
  y = 0;
  if (pending) feedDots(marginDots); // and 3 mm above the slip
  for (const l of o.tail || []) {
    const h = Math.round((l.big ? 7.5 : 3.75) * dpm);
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
    Math.round((o.feedMm ?? 25) * dpm),
    gapDots ? gapDots + marginDots : 0,
  );
  for (let left = feed; left > 0; left -= 255)
    bytes.push(ESC, 0x4a, Math.min(255, left));
  if (o.cut !== 'manual') bytes.push(GS, 0x56, o.cut === 'full' ? 0x00 : 0x01);
  return Uint8Array.from(bytes);
}

export interface ThermalReceiptItem {
  readonly name: string;
  readonly sku?: string;
  readonly pieces: number;
  readonly ratePaise: number;
  readonly netPaise: number;
}

export interface ThermalReceiptData {
  readonly shopName: string;
  readonly phone?: string;
  readonly address?: string;
  readonly gstin?: string;
  readonly billNumber: string;
  readonly dateText: string;
  readonly kindLabel?: string;
  readonly customerName?: string;
  readonly salesperson?: string;
  readonly items: readonly ThermalReceiptItem[];
  readonly goodsPaise: number;
  readonly cgstPaise?: number;
  readonly sgstPaise?: number;
  readonly igstPaise?: number;
  readonly grandPaise: number;
  readonly duePaise?: number;
  readonly upiUri?: string;
  readonly duplicate?: boolean;
}

function moneyStr(paise: number): string {
  const r = (paise || 0) / 100;
  return Number.isInteger(r) ? `Rs.${r}` : `Rs.${r.toFixed(2)}`;
}

function padColumns(left: string, right: string, cols: number): string {
  const l = sanitizeEscposText(left);
  const r = sanitizeEscposText(right);
  const maxLeft = Math.max(4, cols - r.length - 1);
  const trimmedL = l.length > maxLeft ? l.slice(0, maxLeft) : l;
  const spaces = Math.max(1, cols - trimmedL.length - r.length);
  return `${trimmedL}${' '.repeat(spaces)}${r}`;
}

/**
 * Format an 58mm (32 cols), 76mm (42 cols), or 80mm (48 cols) ESC/POS thermal GST/cash receipt.
 */
export function formatThermalReceipt(
  data: ThermalReceiptData,
  opt: {
    widthCols?: 32 | 42 | 48;
    dpi?: 203 | 300;
    cut?: ReceiptCut;
    footer?: string;
  } = {},
): Uint8Array {
  const cols = opt.widthCols ?? 48;
  const hr = '-'.repeat(cols);
  const lines: Line[] = [
    { t: data.shopName, bold: true, big: true, center: true },
  ];
  if (data.address) lines.push({ t: data.address, center: true });
  if (data.phone) lines.push({ t: `Ph: ${data.phone}`, center: true });
  if (data.gstin) lines.push({ t: `GSTIN: ${data.gstin}`, center: true });
  if (data.duplicate) {
    lines.push({ t: '*** DUPLICATE COPY ***', bold: true, center: true });
  }
  lines.push({ t: hr });
  lines.push({
    t: padColumns(
      `${data.kindLabel || 'BILL'} #${data.billNumber}`,
      data.dateText,
      cols,
    ),
    bold: true,
  });
  if (data.customerName) {
    lines.push({ t: `Cust: ${data.customerName}` });
  }
  if (data.salesperson) {
    lines.push({ t: `Staff: ${data.salesperson}` });
  }
  lines.push({ t: hr });

  for (const item of data.items) {
    const labelText = item.sku ? `${item.name} (${item.sku})` : item.name;
    lines.push({ t: labelText.slice(0, cols), bold: true });
    lines.push({
      t: padColumns(
        `  ${item.pieces} x ${moneyStr(item.ratePaise)}`,
        moneyStr(item.netPaise),
        cols,
      ),
    });
  }

  lines.push({ t: hr });
  lines.push({
    t: padColumns('Subtotal', moneyStr(data.goodsPaise), cols),
  });
  if (data.cgstPaise) {
    lines.push({ t: padColumns('CGST', moneyStr(data.cgstPaise), cols) });
  }
  if (data.sgstPaise) {
    lines.push({ t: padColumns('SGST', moneyStr(data.sgstPaise), cols) });
  }
  if (data.igstPaise) {
    lines.push({ t: padColumns('IGST', moneyStr(data.igstPaise), cols) });
  }
  lines.push({
    t: padColumns('GRAND TOTAL', moneyStr(data.grandPaise), cols),
    bold: true,
  });
  if (data.duePaise !== undefined && data.duePaise > 0) {
    lines.push({
      t: padColumns('Balance Due', moneyStr(data.duePaise), cols),
      bold: true,
    });
  }
  lines.push({ t: hr });
  if (opt.footer) {
    lines.push({ t: opt.footer, center: true });
  }
  lines.push({ t: 'Thank you for visiting!', center: true });

  return escpos(lines, {
    cols,
    dpi: opt.dpi ?? 203,
    cut: opt.cut ?? 'partial',
    feedMm: 22,
    qr: data.upiUri,
    qrCaption: data.upiUri ? 'Scan UPI to pay' : undefined,
    sanitize: true,
  });
}

/**
 * Generate a 0-100mm feed & cutter alignment test slip so staff can verify column width
 * and auto-cutter offset on any Epson/TVS/Retsol/Xprinter thermal receipt unit.
 */
export function cutterTestJob(
  opt: {
    widthCols?: 32 | 42 | 48;
    dpi?: 203 | 300;
    cut?: ReceiptCut;
  } = {},
): Uint8Array {
  const cols = opt.widthCols ?? 48;
  const dpi = opt.dpi ?? 203;
  const scale = Array.from({ length: cols }, (_, i) =>
    i % 10 === 0 ? '|' : i % 5 === 0 ? '+' : '.',
  ).join('');
  const lines: Line[] = [
    { t: 'THERMAL CUTTER TEST SLIP', bold: true, center: true },
    {
      t: `Width: ${cols} cols | ${dpi} DPI | Cut: ${opt.cut ?? 'partial'}`,
      center: true,
    },
    { t: scale },
    { t: '1234567890'.repeat(Math.ceil(cols / 10)).slice(0, cols) },
    { t: '0 mm  --- header start ---' },
    { t: '25 mm --- logo / gst zone ---' },
    { t: '50 mm --- items zone ---' },
    { t: '75 mm --- totals zone ---' },
    { t: '100 mm -- cutter target line --', bold: true, center: true },
  ];
  return escpos(lines, {
    cols,
    dpi,
    cut: opt.cut ?? 'partial',
    feedMm: 24,
    sanitize: true,
  });
}
