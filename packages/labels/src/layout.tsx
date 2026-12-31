import { memo } from 'react';

import { mediaSize, validateRollMargins } from './alignment';
import { type BagLabel, bagLabelCfg, bagPayload } from './bag-labels';
import {
  labelArtworkGeometry,
  labelPayloadText,
  renderLabelSvg,
} from './label-artwork';
import { fakeLetterPool } from './label-cost-code';
import {
  DEFAULT_LABEL_DENSITY,
  DEFAULT_LABEL_SPEED,
  labelHeat,
} from './label-darkness';
import { labelTSPL } from './label-tspl';
import { type LabelBatch, labelBatches, runsOf } from './labelBatches';
import { validateLegacyCopy } from './legacy-label-copy';
import { DEFAULT_PRN_TEMPLATE } from './prn-template';
import { type Product } from './products';
import { productForLabel, type PurchaseLabelJob } from './purchase-labels';
import type { ZplMediaSensor } from './zpl';

export type LabelProtocol = 'tspl' | 'zpl' | 'prn';
export type LabelTransport = 'browser' | 'qz' | 'serial';
export type LabelSymbology = 'qr' | 'code128' | 'ean13';
export type LabelShape = 'rect' | 'rat-tail' | 'dumbbell';
export type LabelPayloadMode = 'shop' | 'rungnna' | 'sku' | 'rj2';
export type LabelDisguise = 'cipher' | 'wrap' | 'none';

export type LabelCfg = {
  textVersion?: 1; // Item-name-only defaults, including existing saved printer setups.
  output?: 'browser' | 'tspl' | 'qz';
  transport?: LabelTransport;
  protocol?: LabelProtocol;
  dpi?: 203 | 300;
  baudRate?: number;
  mediaSensor?: ZplMediaSensor;
  shape?: LabelShape;
  printableW?: number; // rat-tail adhesive-free printable head width (mm)
  neckW?: number; // dumbbell folding bridge width (mm)
  foldFlip?: boolean; // mirror/rotate right wing 180° for folding dumbbell jewellery tags
  symbology?: LabelSymbology;
  payloadMode?: LabelPayloadMode;
  disguise?: LabelDisguise;
  disguisePrefix?: string;
  disguiseSuffix?: string;
  startCell?: number; // 0-based skipped sticker count for partially used A4/sheet media
  prnTemplate?: string;
  maxWidthMm?: number; // printer hardware head width clamp (default 104mm for 4-in heads)
  qzPrinter?: string;
  density?: number;
  speed?: number;
  compactCostCode?: boolean;
  fakeLetters?: string;
  preset: string;
  mode: 'roll' | 'sheet';
  w: number;
  h: number;
  cols: number;
  gapX: number;
  gapY: number;
  sheetW: number;
  sheetH: number;
  top: number;
  left: number;
  rows: number;
  qr: number;
  font: number;
  pad: number;
  offX: number;
  offY: number;
  shop: string;
  format: 'shop' | 'rungnna';
  layout: 'shop' | 'stack';
  show: {
    shop: boolean;
    item: boolean;
    style: boolean;
    color: boolean;
    rate: boolean;
    tk: boolean;
    code: boolean;
    qty: boolean;
    cost_code: boolean;
    line?: boolean;
    ref?: boolean;
    collection?: boolean;
    material?: boolean;
    mrp?: boolean;
    gross_wt?: boolean;
    net_wt?: boolean;
    purity?: boolean;
    huid?: boolean;
    size?: boolean;
    polish?: boolean;
  };
  order?: string[]; // the parts top to bottom (lib/label-order); missing = the usual order
  newRow?: boolean; // each bill line starts on a fresh row of the roll (default on; blanks fill the row)
  batch?: number; // stickers handed to the printer at a time (0 = all at once) — see lib/labelBatches
  testFirst?: boolean; // a long run starts with one test row (only until this computer's setup is confirmed)
  pauseBatches?: boolean; // wait for "Print next" after every batch (default: carry on by itself)
  rollLimitMm?: number; // Smaller of usable roll width and printer head width.
  edgeR?: number; // sheet: page x (mm) where the printer stops printing; a sticker past it is laid out narrower
  cur?: string; // printed before the rate: "9" on the shop's old stickers, or ₹ / Rs. / nothing
  driverPaper?: boolean; // roll: the page size comes from the printer's own stock (one row of stickers), not the page
  rateScale?: number; // rate line size, × text size
  codeOff?: 1; // the product-code line was switched off once (24 Oct); later choices are kept
};

/** Where one sticker goes on a sheet page, and how wide it can be before the printer's right edge. */
export function cellBox(cfg: LabelCfg, c: number, r: number) {
  const x = cfg.left + cfg.offX + c * (cfg.w + cfg.gapX),
    y = cfg.top + cfg.offY + r * (cfg.h + cfg.gapY);
  const limit = Math.min(cfg.edgeR ?? cfg.sheetW, cfg.sheetW);
  return { x, y, w: Math.min(cfg.w, Math.round((limit - x) * 100) / 100) };
}

export const PRESETS: { key: string; name: string; cfg: Partial<LabelCfg> }[] =
  [
    /* What his old software does (and why its stickers always land right): every printed "page" is ONE ROW of three
     stickers, and the printer's gap sensor lines up the top of every row by itself. A 4 × 6 in page of 9 rows can't:
     its rows are drawn 16.93 mm apart but the stickers are ~17.6 mm apart (15 mm + gap), so content drifts a little
     more each row, and a short print feeds out a whole page of blanks (both seen on 16 Oct).
     Measured from his roll: liner ~105 mm, three 33 mm stickers ~1 mm apart, first one ~2.5 mm in from the edge the
     print starts at. The page is the TSC driver's own stock "Three-across row" (104 × 15 mm), so Chrome never rotates or
     shrinks it. Text sizes copied from his old stickers: 6 pt lines, rate twice that. QR 8 mm: the smallest that still gives every QR square 2 whole printer dots at 203 dpi. */
    {
      key: 'rjrow',
      name: 'Three-across row: one row of 3 stickers per print (like the old software)',
      cfg: {
        mode: 'roll',
        driverPaper: true,
        w: 33,
        h: 15,
        cols: 3,
        gapX: 1.3,
        gapY: 0,
        offX: 2.5,
        offY: 0,
        edgeR: 104,
        qr: 8,
        font: 6,
        rateScale: 1.8,
        pad: 1.4,
      },
    },
    /* Fitted to the shop's printer exactly as it is already set up (screenshot, 15 Oct 2026): the TSC driver's
     paper is USER 101.6 × 152.4 mm (4 × 6 in). Nothing on that computer changes; the app lays its 33 × 15 mm
     stickers onto that page instead: 3 across × 9 down = 27 a page. 9 rows × 16.93 mm = 152.4 mm, so every
     page ends exactly where the next one starts and the rows stay on the stickers page after page. */
    /* First real print (photo, 15 Oct night): rows sat right vertically, but the stickers start ~3.5 mm right of the
     page's left edge (first letters cut off on the left column) and the head prints nothing past ~100 mm (shop name
     cut on the right column). So: left 3.5, and the third sticker's content stops at 100 mm. */
    {
      key: 'rjpage',
      name: 'Label printer as set: 4 × 6 in page, 27 stickers of 33 × 15 mm',
      cfg: {
        mode: 'sheet',
        driverPaper: false,
        shape: 'rect',
        offX: 0,
        offY: 0,
        sheetW: 101.6,
        sheetH: 152.4,
        w: 33,
        h: 15,
        cols: 3,
        rows: 9,
        gapX: 1.3,
        gapY: 1.93,
        top: 0,
        left: 3.5,
        edgeR: 100,
        qr: 8,
        font: 5,
        pad: 0.8,
      },
    },
    /* The shop's actual stock (photographed 15 Oct 2026): a TSC roll three stickers across, each 33 × 15 mm,
     ~2 mm apart. One printed "page" is one row of three: 103 × 15 mm. */
    {
      key: 'rj3',
      name: 'Label roll: 3 across, 33 × 15 mm',
      cfg: {
        mode: 'roll',
        driverPaper: false,
        edgeR: undefined,
        shape: 'rect',
        offX: 0,
        offY: 0,
        w: 33,
        h: 15,
        cols: 3,
        gapX: 2,
        gapY: 0,
        qr: 11,
        font: 5,
        pad: 0.8,
      },
    },
    {
      key: 'rj',
      name: '50 × 20 mm roll',
      cfg: {
        mode: 'roll',
        driverPaper: false,
        edgeR: undefined,
        shape: 'rect',
        offX: 0,
        offY: 0,
        w: 50,
        h: 20,
        cols: 1,
        gapX: 0,
        gapY: 0,
        qr: 15,
        font: 7.5,
        pad: 1.2,
      },
    },
    {
      key: '50x25',
      name: '50 × 25 mm roll (most common)',
      cfg: {
        mode: 'roll',
        driverPaper: false,
        edgeR: undefined,
        shape: 'rect',
        offX: 0,
        offY: 0,
        w: 50,
        h: 25,
        cols: 1,
        gapX: 0,
        gapY: 0,
        qr: 20,
        font: 6.5,
        pad: 1.4,
      },
    },
    {
      key: '2up50',
      name: '2-up 50 × 25 mm roll (104 mm liner)',
      cfg: {
        mode: 'roll',
        driverPaper: false,
        edgeR: undefined,
        shape: 'rect',
        offX: 0,
        offY: 0,
        w: 50,
        h: 25,
        cols: 2,
        gapX: 2,
        gapY: 0,
        qr: 19,
        font: 6.5,
        pad: 1.4,
      },
    },
    {
      key: '38x25',
      name: '38 × 25 mm roll',
      cfg: {
        mode: 'roll',
        driverPaper: false,
        edgeR: undefined,
        shape: 'rect',
        offX: 0,
        offY: 0,
        w: 38,
        h: 25,
        cols: 1,
        gapX: 0,
        gapY: 0,
        qr: 18,
        font: 6,
        pad: 1.2,
      },
    },
    {
      key: '2up38',
      name: '2-up 38 × 25 mm roll (80 mm wide)',
      cfg: {
        mode: 'roll',
        driverPaper: false,
        edgeR: undefined,
        shape: 'rect',
        offX: 0,
        offY: 0,
        w: 38,
        h: 25,
        cols: 2,
        gapX: 2,
        gapY: 0,
        qr: 18,
        font: 6,
        pad: 1.2,
      },
    },
    {
      key: '40x30',
      name: '40 × 30 mm roll',
      cfg: {
        mode: 'roll',
        driverPaper: false,
        edgeR: undefined,
        shape: 'rect',
        offX: 0,
        offY: 0,
        w: 40,
        h: 30,
        cols: 1,
        gapX: 0,
        gapY: 0,
        qr: 22,
        font: 7,
        pad: 1.4,
      },
    },
    {
      key: '75x38',
      name: '75 × 38 mm roll',
      cfg: {
        mode: 'roll',
        driverPaper: false,
        edgeR: undefined,
        shape: 'rect',
        offX: 0,
        offY: 0,
        w: 75,
        h: 38,
        cols: 1,
        gapX: 0,
        gapY: 0,
        qr: 32,
        font: 9,
        pad: 1.8,
      },
    },
    {
      key: 'tag',
      name: 'Jewellery tail tag 65 × 13 mm',
      cfg: {
        mode: 'roll',
        driverPaper: false,
        edgeR: undefined,
        shape: 'rat-tail',
        printableW: 36,
        offX: 0,
        offY: 0,
        w: 65,
        h: 13,
        cols: 1,
        gapX: 0,
        gapY: 0,
        qr: 10,
        font: 5,
        pad: 0.8,
      },
    },
    {
      key: 'rat-tail-81x12',
      name: 'Jewellery rat-tail 81 × 12 mm (printable head 42 mm)',
      cfg: {
        mode: 'roll',
        driverPaper: false,
        edgeR: undefined,
        shape: 'rat-tail',
        printableW: 42,
        offX: 0,
        offY: 0,
        w: 81,
        h: 12,
        cols: 1,
        gapX: 0,
        gapY: 0,
        qr: 9,
        font: 4.8,
        pad: 0.8,
      },
    },
    {
      key: 'rat-tail-90x12',
      name: 'Jewellery rat-tail 90 × 12 mm (printable head 45 mm)',
      cfg: {
        mode: 'roll',
        driverPaper: false,
        edgeR: undefined,
        shape: 'rat-tail',
        printableW: 45,
        offX: 0,
        offY: 0,
        w: 90,
        h: 12,
        cols: 1,
        gapX: 0,
        gapY: 0,
        qr: 9,
        font: 5,
        pad: 0.8,
      },
    },
    {
      key: 'dumbbell-50x12',
      name: 'Jewellery dumbbell 50 × 12 mm (ring/chain folding)',
      cfg: {
        mode: 'roll',
        driverPaper: false,
        edgeR: undefined,
        shape: 'dumbbell',
        neckW: 6,
        foldFlip: true,
        offX: 0,
        offY: 0,
        w: 50,
        h: 12,
        cols: 1,
        gapX: 0,
        gapY: 0,
        qr: 9,
        font: 4.5,
        pad: 0.7,
      },
    },
    {
      key: 'dumbbell-55x12',
      name: 'Jewellery dumbbell 55 × 12 mm (bangle/necklace folding)',
      cfg: {
        mode: 'roll',
        driverPaper: false,
        edgeR: undefined,
        shape: 'dumbbell',
        neckW: 7,
        foldFlip: true,
        offX: 0,
        offY: 0,
        w: 55,
        h: 12,
        cols: 1,
        gapX: 0,
        gapY: 0,
        qr: 9,
        font: 4.8,
        pad: 0.7,
      },
    },
    {
      key: 'a4-65',
      name: 'A4 sheet, 65 labels (38.1 × 21.2)',
      cfg: {
        mode: 'sheet',
        driverPaper: false,
        edgeR: undefined,
        shape: 'rect',
        offX: 0,
        offY: 0,
        w: 38.1,
        h: 21.2,
        cols: 5,
        rows: 13,
        gapX: 2.5,
        gapY: 0,
        top: 10.7,
        left: 4.7,
        sheetW: 210,
        sheetH: 297,
        qr: 18,
        font: 5.5,
        pad: 1.2,
      },
    },
    {
      key: 'a4-48',
      name: 'A4 sheet, 48 labels (48 × 24)',
      cfg: {
        mode: 'sheet',
        driverPaper: false,
        edgeR: undefined,
        shape: 'rect',
        offX: 0,
        offY: 0,
        w: 48,
        h: 24,
        cols: 4,
        rows: 12,
        gapX: 2,
        gapY: 0,
        top: 4.5,
        left: 6,
        sheetW: 210,
        sheetH: 297,
        qr: 18,
        font: 6,
        pad: 1.2,
      },
    },
    {
      key: 'a4-40',
      name: 'A4 sheet, 40 labels (52.5 × 29.7)',
      cfg: {
        mode: 'sheet',
        driverPaper: false,
        edgeR: undefined,
        shape: 'rect',
        offX: 0,
        offY: 0,
        w: 52.5,
        h: 29.7,
        cols: 4,
        rows: 10,
        gapX: 0,
        gapY: 0,
        top: 0,
        left: 0,
        sheetW: 210,
        sheetH: 297,
        qr: 24,
        font: 7,
        pad: 1.4,
      },
    },
    {
      key: 'a4-24',
      name: 'A4 sheet, 24 labels (70 × 37)',
      cfg: {
        mode: 'sheet',
        driverPaper: false,
        edgeR: undefined,
        shape: 'rect',
        offX: 0,
        offY: 0,
        w: 70,
        h: 37,
        cols: 3,
        rows: 8,
        gapX: 0,
        gapY: 0,
        top: 0.5,
        left: 0,
        sheetW: 210,
        sheetH: 297,
        qr: 30,
        font: 9,
        pad: 1.6,
      },
    },
    // Alternate die cuts can have the same label count but different pitch.
    ...(
      [
        ['die-65', 37.8, 21.2, 5, 13, 2.5, 0, 4.5, 11.2],
        ['die-48', 45.7, 22.5, 4, 12, 2.5, 0, 8, 13.5],
        ['die-40', 45.7, 25.4, 4, 10, 2.5, 0, 8, 21.5],
        ['die-24', 63.5, 33.9, 3, 8, 2.5, 0, 7.2, 12.7],
        ['die-64', 23, 33, 8, 8, 2, 2, 6, 8],
      ] as const
    ).map(([key, w, h, cols, rows, gapX, gapY, left, top]) => ({
      key,
      name: 'A4 die-cut · ' + cols * rows + ' (' + w + ' × ' + h + ' mm)',
      cfg: {
        mode: 'sheet' as const,
        driverPaper: false,
        edgeR: undefined,
        shape: 'rect' as const,
        offX: 0,
        offY: 0,
        w,
        h,
        cols,
        rows,
        gapX,
        gapY,
        left,
        top,
        sheetW: 210,
        sheetH: 297,
        qr: w < 30 ? 10 : 15,
        font: 5.5,
        pad: 1,
      },
    })),
    {
      key: 'custom',
      name: 'Custom label size & layout',
      cfg: {
        mode: 'roll',
        driverPaper: false,
        edgeR: undefined,
        shape: 'rect',
        offX: 0,
        offY: 0,
        w: 50,
        h: 25,
        cols: 1,
        gapX: 2,
        gapY: 2.5,
        qr: 16,
        font: 6.5,
        pad: 1.4,
      },
    },
  ];

export const DEFAULT_CFG: LabelCfg = {
  textVersion: 1,
  output: 'browser',
  transport: 'browser',
  protocol: 'tspl',
  dpi: 203,
  baudRate: 9600,
  mediaSensor: 'gap',
  shape: 'rect',
  symbology: 'qr',
  payloadMode: 'shop',
  disguise: 'cipher',
  disguisePrefix: '',
  disguiseSuffix: '',
  startCell: 0,
  prnTemplate: DEFAULT_PRN_TEMPLATE,
  maxWidthMm: 104,
  compactCostCode: true,
  fakeLetters: 'Z',
  density: DEFAULT_LABEL_DENSITY,
  speed: DEFAULT_LABEL_SPEED,
  preset: 'rjrow',
  mode: 'roll',
  driverPaper: true,
  w: 33,
  h: 15,
  cols: 3,
  gapX: 1.3,
  gapY: 0,
  sheetW: 101.6,
  sheetH: 152.4,
  top: 0,
  left: 0,
  edgeR: 104,
  rows: 9,
  qr: 8,
  font: 6,
  rateScale: 1.8,
  pad: 1.4,
  offX: 2.5,
  offY: 0,
  shop: 'EXAMPLE',
  format: 'shop',
  layout: 'shop',
  show: {
    shop: false,
    item: true,
    style: false,
    color: false,
    rate: false,
    tk: false,
    code: false,
    qty: false,
    cost_code: false,
    line: false,
    mrp: false,
    gross_wt: false,
    net_wt: false,
    purity: false,
    huid: false,
    size: false,
    polish: false,
  },
  cur: '9',
};

export type Job = PurchaseLabelJob;

export function padLines<
  T extends { p: { id: string }; line?: number | string; blank?: boolean },
>(list: T[], cols: number): T[] {
  if (cols <= 1) return list;
  const out: T[] = [];
  const key = (j: T) => `${j.line ?? ''}|${j.p.id}`;
  for (const j of list) {
    const prev = out[out.length - 1];
    if (prev && key(prev) !== key(j))
      while (out.length % cols) out.push({ ...prev, blank: true });
    out.push(j);
  }
  return out;
}
export type PrintStartResult =
  { started: true } | { started: false; message: string; cancelled?: boolean };
/** One entry per sticker, in queue order (capped at 5000). */
export const expandJobs = (jobs: Job[]) =>
  jobs
    .flatMap((j) =>
      Array.from({ length: Math.max(0, Math.min(5000, j.copies)) }, () => j),
    )
    .slice(0, 5000);

/* Saved printer settings, brought up to date. Two earlier defaults were set before the shop's printer was
   seen: 50 × 20 mm one across, then 103 × 15 mm rows (which needed a new paper size in Windows). A device still
   on either, untouched, moves to the page the printer is already set to. Anything set by hand is left alone. */
export function upgradeLabelCfg(
  saved: Partial<LabelCfg> | null | undefined,
): LabelCfg {
  const c = {
    ...DEFAULT_CFG,
    ...(saved || {}),
    show: { ...DEFAULT_CFG.show, ...(saved?.show || {}) },
  };
  const old50 = c.preset === 'rj' && c.w === 50 && c.h === 20 && c.cols === 1;
  const oldRow =
    c.preset === 'rj3' &&
    c.mode === 'roll' &&
    c.w === 33 &&
    c.h === 15 &&
    c.cols === 3;
  // the 4 × 6 in page layouts (any of its three versions) as set by the app, never nudged by hand
  const page =
    c.preset === 'rjpage' &&
    c.offX === 0 &&
    c.offY === 0 &&
    c.sheetH === 152.4 &&
    c.rows === 9;
  const upgraded =
    old50 || oldRow || page
      ? {
          ...c,
          ...PRESETS.find((x) => x.key === 'rjrow')?.cfg,
          preset: 'rjrow',
        }
      : c;
  if (saved?.textVersion !== 1) {
    upgraded.show = { ...DEFAULT_CFG.show };
    upgraded.textVersion = 1;
  }
  // Earlier single-column USB settings can survive a move to the shop's roll.
  // That transport cannot print multiple columns; normal browser printing can.

  // goes off once on every computer; switching "Product code" back on is remembered.
  const codeOnce = upgraded.codeOff
    ? upgraded
    : {
        ...upgraded,
        codeOff: 1 as const,
        show: { ...upgraded.show, code: false },
      };
  return codeOnce.output === 'tspl' &&
    (codeOnce.mode !== 'roll' || codeOnce.cols !== 1)
    ? { ...codeOnce, output: 'browser' }
    : codeOnce;
}
export function validateLabelGeometry(cfg: LabelCfg) {
  labelHeat(cfg);
  if (
    ![cfg.w, cfg.h, cfg.qr, cfg.font].every(
      (n) => Number.isFinite(n) && n > 0,
    ) ||
    cfg.w > 200 ||
    cfg.h > 300 ||
    ![cfg.gapX, cfg.gapY, cfg.pad].every((n) => Number.isFinite(n) && n >= 0) ||
    ![cfg.offX, cfg.offY].every(Number.isFinite) ||
    !Number.isSafeInteger(cfg.cols) ||
    cfg.cols < 1 ||
    cfg.cols > 20
  )
    throw new Error('Check label size, gaps and columns in printer settings');
  if (
    cfg.mode === 'sheet' &&
    (!Number.isSafeInteger(cfg.rows) ||
      cfg.rows < 1 ||
      cfg.rows > 100 ||
      ![cfg.sheetW, cfg.sheetH].every((n) => Number.isFinite(n) && n > 0) ||
      ![cfg.top, cfg.left].every((n) => Number.isFinite(n) && n >= 0) ||
      (cfg.startCell ?? 0) >= cfg.rows * cfg.cols ||
      cfg.left + cfg.offX < 0 ||
      cfg.top + cfg.offY < 0 ||
      cellBox(cfg, cfg.cols - 1, 0).w <
        (cfg.symbology && cfg.symbology !== 'qr' ? 0 : cfg.qr) +
          cfg.pad * 2 +
          8 ||
      (cfg.edgeR === undefined &&
        cfg.left + cfg.offX + cfg.cols * cfg.w + (cfg.cols - 1) * cfg.gapX >
          cfg.sheetW + 0.01) ||
      cfg.top + cfg.offY + cfg.rows * cfg.h + (cfg.rows - 1) * cfg.gapY >
        cfg.sheetH + 0.01)
  )
    throw new Error('Labels do not fit the selected sheet');
  const effectiveW =
    cfg.shape === 'rat-tail' && cfg.printableW
      ? Math.min(cfg.w, cfg.printableW)
      : cfg.shape === 'dumbbell'
        ? Math.max(8, (cfg.w - (cfg.neckW ?? 6)) / 2)
        : cfg.w;
  if (
    cfg.pad * 2 >= Math.min(effectiveW, cfg.h) ||
    (cfg.symbology === 'qr' || !cfg.symbology
      ? cfg.qr + cfg.pad * 2 >= effectiveW
      : cfg.pad * 2 + 8 >= effectiveW)
  )
    throw new Error('Leave room for the product name beside the code');
  validateRollMargins(cfg);
  const lastX = cfg.offX + (cfg.cols - 1) * (cfg.w + cfg.gapX);
  const minWidth =
    cfg.mode === 'sheet'
      ? cellBox(cfg, cfg.cols - 1, 0).w
      : Math.min(cfg.w, (cfg.edgeR ?? Infinity) - lastX);
  if (minWidth <= 0)
    throw new Error("Labels do not fit the printer's right edge");
  return minWidth;
}
export function validateLabelPrint(cfg: LabelCfg, jobs: Job[]) {
  const minWidth = validateLabelGeometry(cfg);
  if (
    !jobs.length ||
    jobs.some(
      (j) =>
        !j.p.item.trim() ||
        !Number.isSafeInteger(j.copies) ||
        j.copies < 1 ||
        !Number.isSafeInteger(j.qtyOnLabel) ||
        j.qtyOnLabel < 1,
    ) ||
    jobs.reduce((n, j) => n + j.copies, 0) > 5000
  )
    throw new Error(
      'Review product names and print quantities (maximum 5000 labels)',
    );
  for (const j of jobs) {
    const look = j.bag ? bagLabelCfg(cfg) : cfg;
    renderLabelSvg(
      minWidth < cfg.w ? { ...look, w: minWidth } : look,
      j.p,
      j.qtyOnLabel,
      j.line,
      j.labelIndex,
      j.bag ? bagPayload(j.bag) : j.tag || validateLegacyCopy(j),
    );
  }
}
// Describe the exact sample that goes to the printer, including the
// narrowest column on a multi-column roll or sheet.
export function stickerProof(cfg: LabelCfg, job: Job) {
  validateLabelPrint(cfg, [job]);
  const last = cfg.cols - 1;
  const w =
    cfg.mode === 'sheet'
      ? cellBox(cfg, last, 0).w
      : Math.min(
          cfg.w,
          (cfg.edgeR ?? Infinity) - cfg.offX - last * (cfg.w + cfg.gapX),
        );
  const g = labelArtworkGeometry({ ...cfg, w }, job.p, job.qtyOnLabel);
  const moduleDots = g.barcode1d
    ? Math.floor(
        ((g.shape === 'dumbbell' ? g.wingW : g.printableW - g.brand) -
          2 * g.pad) /
          g.barcode1d.modules.length,
      )
    : g.qr.moduleDots;
  return { payload: g.payload, moduleDots };
}
export const LabelView = memo(function LabelView({
  cfg,
  p,
  qtyOnLabel = 1,
  line,
  labelIndex = 0,
  bag,
  sourceQr,
}: {
  cfg: LabelCfg;
  p: Product;
  qtyOnLabel?: number;
  line?: number | string;
  labelIndex?: number;
  bag?: BagLabel;
  sourceQr?: string;
}) {
  let artwork: string;
  try {
    artwork = renderLabelSvg(
      bag ? bagLabelCfg(cfg) : cfg,
      p,
      qtyOnLabel,
      line,
      labelIndex,
      bag ? bagPayload(bag) : sourceQr,
    );
  } catch (e) {
    return (
      <div className="sm mut" role="status">
        {e instanceof Error ? e.message : 'Review the sticker settings'}
      </div>
    );
  }
  return (
    <div
      className="lbl"
      style={{
        width: cfg.w + 'mm',
        height: cfg.h + 'mm',
        padding: 0,
        display: 'block',
        overflow: 'hidden',
      }}
      dangerouslySetInnerHTML={{ __html: artwork }}
    />
  );
});
export function tscCommands(cfg: LabelCfg, list: Job[]) {
  validateRollMargins(cfg);
  if (cfg.mode !== 'roll' || cfg.cols !== 1)
    throw new Error(
      `USB / serial TSC printing supports one sticker across. This setup is ${cfg.cols} across: choose "QZ Tray → Windows TSC printer" for direct roll printing or "Browser / Windows printer driver" in Printer settings.`,
    );
  const runs =
    cfg.compactCostCode && fakeLetterPool(cfg.fakeLetters).length > 1
      ? list.map((j, index) => ({
          item: { ...j, labelIndex: j.labelIndex ?? index },
          n: 1,
        }))
      : runsOf(list);
  return runs
    .map(({ item: j, n }) => {
      const product = j.sourceQr
        ? { ...j.p, pack: j.qtyOnLabel }
        : productForLabel(j.p, j.qtyOnLabel);
      return labelTSPL(
        { ...(j.bag ? bagLabelCfg(cfg) : cfg), labelIndex: j.labelIndex },
        product,
        j.qtyOnLabel,
        n,
        j.bag
          ? bagPayload(j.bag)
          : j.tag || validateLegacyCopy(j) || labelPayloadText(cfg, product),
      );
    })
    .join('');
}
export const printerSig = (c: LabelCfg) =>
  [
    c.output || 'browser',
    c.qzPrinter || '',
    c.preset,
    c.protocol || 'tspl',
    c.transport || c.output || 'browser',
    c.dpi ?? 203,
    c.mediaSensor || 'gap',
    c.shape || 'rect',
    c.printableW ?? '',
    c.neckW ?? '',
    c.foldFlip ? 1 : 0,
    c.symbology && c.symbology !== 'qr' ? c.symbology + '-whole-dots-v2' : 'qr',
    c.payloadMode || c.format || 'shop',
    c.disguise || 'cipher',
    c.disguisePrefix || '',
    c.disguiseSuffix || '',
    c.startCell ?? 0,
    c.mode,
    c.w,
    c.h,
    c.cols,
    c.gapX,
    c.gapY,
    c.offX,
    c.offY,
    JSON.stringify(c.show),
    c.shop,
    c.cur,
    JSON.stringify(c.order),
    c.driverPaper ? 1 : 0,
    c.edgeR ?? '',
    ...(c.mode === 'roll' && c.rollLimitMm !== undefined
      ? ['roll-limit', c.rollLimitMm]
      : []),
    c.sheetW,
    c.sheetH,
    c.rows,
    c.left,
    c.top,
    c.qr,
    c.font,
    c.pad,
    c.rateScale ?? '',
    c.layout,
    c.format,
    c.density ?? DEFAULT_LABEL_DENSITY,
    c.speed ?? DEFAULT_LABEL_SPEED,
    c.compactCostCode ? 1 : 0,
    c.fakeLetters ?? 'Z',
  ].join('|');

export function runBatches(
  total: number,
  unit: number,
  perBatch: number,
  testFirst: boolean,
  verified: boolean,
): LabelBatch[] {
  // A calibrated device can skip short test prints. Large new runs still start
  // with a row so a quantity mistake can be stopped before a full batch.
  if (verified || total <= unit)
    return labelBatches(total, unit, perBatch, testFirst);
  return [
    { from: 0, to: unit },
    ...labelBatches(total - unit, unit, perBatch, false).map((b) => ({
      from: b.from + unit,
      to: b.to + unit,
    })),
  ];
}
export function PrintSheet({ cfg, jobs }: { cfg: LabelCfg; jobs: Job[] }) {
  if (cfg.mode === 'roll') {
    const pageW =
      cfg.driverPaper && cfg.edgeR
        ? cfg.edgeR
        : cfg.cols * cfg.w + (cfg.cols - 1) * cfg.gapX;
    const rows: Job[][] = [];
    for (let i = 0; i < jobs.length; i += cfg.cols)
      rows.push(jobs.slice(i, i + cfg.cols));
    return (
      <>
        {/* driverPaper: no page size from here. Chrome then uses the printer's own one-row stock as it is, so it never
          turns a wide, short page sideways (the rotated stickers of 15 Oct) or shrinks a bigger one onto it. */}
        <style>
          {cfg.driverPaper
            ? '@page{margin:0}'
            : `@page{size:${pageW}mm ${cfg.h}mm;margin:0}`}
        </style>
        {rows.map((r, i) => (
          // on the printer's own paper a row is drawn a hair shorter than the sticker: if it were even 0.1 mm taller
          // than what the driver can print, every row would spill onto a second, blank sticker row
          <div
            key={i}
            style={{
              position: 'relative',
              width: pageW + 'mm',
              height: (cfg.driverPaper ? cfg.h - 0.6 : cfg.h) + 'mm',
              overflow: 'hidden',
              pageBreakAfter: i === rows.length - 1 ? 'auto' : 'always',
              breakAfter: i === rows.length - 1 ? 'auto' : 'page',
            }}
          >
            {r.map((j, k) => {
              const x = cfg.offX + k * (cfg.w + cfg.gapX),
                w = Math.min(cfg.w, (cfg.edgeR ?? 1e9) - x);
              return j.blank ? null : (
                <div
                  key={k}
                  style={{
                    position: 'absolute',
                    left: x + 'mm',
                    top: cfg.offY + 'mm',
                  }}
                >
                  <LabelView
                    cfg={w < cfg.w ? { ...cfg, w } : cfg}
                    p={j.p}
                    qtyOnLabel={j.qtyOnLabel}
                    line={j.line}
                    bag={j.bag}
                    sourceQr={j.tag || j.sourceQr}
                    labelIndex={j.labelIndex ?? i * cfg.cols + k}
                  />
                </div>
              );
            })}
          </div>
        ))}
      </>
    );
  }
  const startCell = Math.max(0, Math.min(200, Math.round(cfg.startCell ?? 0)));
  const firstJob = jobs[0];
  const sheetJobs: Job[] =
    startCell > 0 && firstJob
      ? [
          ...Array.from({ length: startCell }, (): Job => ({
            ...firstJob,
            blank: true,
          })),
          ...jobs,
        ]
      : jobs;
  const per = cfg.cols * cfg.rows;
  const pages: Job[][] = [];
  for (let i = 0; i < sheetJobs.length; i += per)
    pages.push(sheetJobs.slice(i, i + per));
  return (
    <>
      <style>{`@page{size:${cfg.sheetW}mm ${cfg.sheetH}mm;margin:0}`}</style>
      {pages.map((pg, i) => (
        <div
          key={i}
          style={{
            width: cfg.sheetW + 'mm',
            height: cfg.sheetH + 'mm',
            position: 'relative',
            pageBreakAfter: i === pages.length - 1 ? 'auto' : 'always',
            breakAfter: i === pages.length - 1 ? 'auto' : 'page',
            overflow: 'hidden',
          }}
        >
          {pg.map((j, k) => {
            const b = cellBox(cfg, k % cfg.cols, Math.floor(k / cfg.cols));
            return j.blank ? null : (
              <div
                key={k}
                style={{
                  position: 'absolute',
                  left: b.x + 'mm',
                  top: b.y + 'mm',
                }}
              >
                <LabelView
                  cfg={b.w < cfg.w ? { ...cfg, w: b.w } : cfg}
                  p={j.p}
                  qtyOnLabel={j.qtyOnLabel}
                  line={j.line}
                  bag={j.bag}
                  sourceQr={j.tag || j.sourceQr}
                  labelIndex={j.labelIndex ?? i * per + k}
                />
              </div>
            );
          })}
        </div>
      ))}
    </>
  );
}

/**
 * Generate a 1:1 calibration SVG for one full sheet or one roll row
 * so merchants can inspect printer left/right/top drift and edge clipping before a bulk print run.
 */
export function buildAlignmentRulerSvg(cfg: LabelCfg): string {
  const { width: rowW, height: h } = mediaSize(cfg);
  if (
    !Number.isSafeInteger(cfg.cols) ||
    cfg.cols < 1 ||
    cfg.cols > 20 ||
    !Number.isSafeInteger(cfg.rows) ||
    cfg.rows < 1 ||
    cfg.rows > 100 ||
    ![rowW, h].every((n) => Number.isFinite(n) && n > 0 && n < 5000)
  )
    return '';
  const ticks: string[] = [];
  for (let x = 0; x <= rowW + 0.001; x += 1) {
    const isTen = x % 10 === 0;
    const isFive = x % 5 === 0;
    const len = isTen ? 3.2 : isFive ? 2.2 : 1.3;
    const stroke = isTen ? 0.35 : 0.2;
    ticks.push(
      `<line x1="${x}" y1="0" x2="${x}" y2="${len}" stroke="#000" stroke-width="${stroke}"/>`,
    );
    if (isTen && x > 0 && x < rowW - 3) {
      ticks.push(
        `<text x="${x}" y="5.6" font-family="Arial,sans-serif" font-size="2.3" font-weight="700" text-anchor="middle" fill="#000">${x}</text>`,
      );
    }
  }
  const boxes: string[] = [];
  const sheet = cfg.mode === 'sheet';
  for (let r = 0; r < (sheet ? cfg.rows : 1); r++) {
    for (let c = 0; c < cfg.cols; c++) {
      const { x, y, w } = sheet
        ? cellBox(cfg, c, r)
        : {
            x: cfg.offX + c * (cfg.w + cfg.gapX),
            y: cfg.offY,
            w: Math.min(cfg.w, rowW - cfg.offX - c * (cfg.w + cfg.gapX)),
          };
      if (w <= 0) continue;
      const cx = (x + w / 2).toFixed(2),
        cy = (y + cfg.h / 2).toFixed(2);
      boxes.push(
        `<rect x="${x.toFixed(2)}" y="${y.toFixed(2)}" width="${w.toFixed(2)}" height="${cfg.h.toFixed(2)}" fill="none" stroke="#000" stroke-width="0.2" stroke-dasharray="1 0.8"/><path transform="translate(${cx} ${cy})" d="M-2 0h4M0 -2v4" stroke="#000" stroke-width="0.2"/>`,
      );
    }
  }
  const spec = `${rowW.toFixed(1)}x${h}mm | ${cfg.cols}up | ${cfg.dpi ?? 203}dpi | X${cfg.offX} Y${cfg.offY}`;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${rowW}mm" height="${h}mm" viewBox="0 0 ${rowW} ${h}"><rect width="${rowW}" height="${h}" fill="#fff"/>${boxes.join('')}${ticks.join('')}<text x="${(rowW / 2).toFixed(2)}" y="${Math.max(8, h - 1.5).toFixed(2)}" font-family="Arial,sans-serif" font-size="2.4" font-weight="700" text-anchor="middle" fill="#000">${spec}</text></svg>`;
}
