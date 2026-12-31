import type { LabelCfg } from './layout';

const mm = (x: number) => Number(x.toFixed(2));

/** Full paper size, including gutters. Never scale this to the printer's imageable area. */
export function mediaSize(c: LabelCfg) {
  if (c.mode === 'sheet') return { width: c.sheetW, height: c.sheetH };
  return {
    width:
      c.driverPaper && c.edgeR
        ? c.edgeR
        : mm(c.cols * c.w + (c.cols - 1) * c.gapX),
    height: c.h,
  };
}

/** A positive measurement means the print landed right of / below its target.
 * The additional drift is measured relative to the FIRST cell, not the origin. */
export function alignmentCorrection(
  c: LabelCfg,
  x: number,
  y: number,
  driftX: number,
  driftY: number,
) {
  const sheet = c.mode === 'sheet';
  if (
    ![x, y, driftX, driftY].every(Number.isFinite) ||
    (c.cols < 2 && driftX !== 0) ||
    (!sheet && (driftX !== 0 || driftY !== 0)) ||
    (c.rows < 2 && driftY !== 0)
  )
    return;
  const offX = mm(c.offX - x),
    offY = mm(c.offY - y);
  const gapX = mm(c.gapX - (driftX ? driftX / (c.cols - 1) : 0));
  const gapY = mm(c.gapY - (driftY ? driftY / (c.rows - 1) : 0));
  if (
    [offX, offY].some((n) => n < -10 || n > 15) ||
    [gapX, gapY].some((n) => n < 0 || n > 30)
  )
    return;
  return {
    offX,
    offY,
    ...(driftX ? { customGapX: gapX } : {}),
    ...(driftY ? { customGapY: gapY } : {}),
  };
}

export function validateRollMargins(c: LabelCfg) {
  if (c.mode !== 'roll') return;
  const { width } = mediaSize(c);
  if (
    c.rollLimitMm !== undefined &&
    (!Number.isFinite(c.rollLimitMm) || width > c.rollLimitMm + 0.001)
  )
    throw new Error(
      'Row needs ' +
        width +
        ' mm. Choose fewer columns or a wider roll and print head.',
    );
  const end = c.offX + c.w * c.cols + (c.cols - 1) * c.gapX;
  // A driver-sized row reserves 0.6 mm against a blank feed. With a
  // measured right stop the last column is re-laid out to its reduced width.
  const allowance = c.driverPaper && c.output === 'browser' ? 0.6 : 0;
  if (
    c.offX < -c.pad ||
    (!c.edgeR && end > width + c.pad + 0.001) ||
    c.offY < -c.pad ||
    c.offY + allowance > c.pad + 0.001
  )
    throw new Error(
      'Print would cross a roll edge. Reset X/Y, check the driver paper size and calibrate the sensor.',
    );
}
