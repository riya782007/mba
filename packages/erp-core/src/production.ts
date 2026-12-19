import { ErpError, int, mulDiv, UNIT } from './units';

// Multi-level BOM consumption with shrinkage, job-order cancellation returns,
// jobber landing cost and cost-sheet projected RSP.

export interface BomLine {
  material: string;
  perPiece: number; // milli-units of material per finished piece
  shrinkBp: number; // wastage/tolerance, basis points (5% = 500)
  // Optional sub-assembly: its own BOM is exploded per unit of this material.
  children?: BomLine[];
}

// M = parent × u × (1 + σ), in milli-units, rounded up so the floor is never
// short of material. `parentMilli` is the parent quantity in milli-units.
function gross(parentMilli: number, line: BomLine) {
  int(line.perPiece, 'per_piece', 1);
  int(line.shrinkBp, 'shrink');
  if (line.shrinkBp >= 10_000) throw new ErpError('SHRINK_TOO_HIGH');
  const exact =
    BigInt(parentMilli) *
    BigInt(line.perPiece) *
    BigInt(10_000 + line.shrinkBp);
  const d = BigInt(UNIT) * 10_000n;
  return Number((exact + d - 1n) / d);
}

// Total gross requirement per raw material for N finished pieces (milli-units).
// Sub-assemblies are exploded level by level, each with its own wastage.
export function requirement(pieces: number, bom: readonly BomLine[]) {
  int(pieces, 'pieces', 1);
  const need: Record<string, number> = {};
  const walk = (
    parentMilli: number,
    lines: readonly BomLine[],
    depth: number,
  ) => {
    if (depth > 10) throw new ErpError('BOM_TOO_DEEP');
    for (const l of lines) {
      const m = gross(parentMilli, l);
      if (l.children?.length) walk(m, l.children, depth + 1);
      else need[l.material] = (need[l.material] ?? 0) + m;
    }
  };
  walk(pieces * UNIT, bom, 0);
  return need;
}

// Material allowed back when N pending pieces of a job order are cancelled.
export function cancellationReturn(cancelled: number, bom: readonly BomLine[]) {
  return requirement(cancelled, bom);
}

export interface LandingInput {
  materials: { qty: number; unitCost: number }[]; // actually consumed, milli-units
  jobberCharges: number[]; // paise, per process
  overheads: number; // paise
  finished: number; // whole pieces received
}

export function landingCost(x: LandingInput) {
  int(x.finished, 'finished', 1);
  const material = x.materials.reduce(
    (a, m) => a + mulDiv(m.qty, m.unitCost, UNIT),
    0,
  );
  const services = x.jobberCharges.reduce((a, c) => a + int(c, 'charge'), 0);
  const total = material + services + int(x.overheads, 'overheads');
  return { total, perPiece: mulDiv(total, 1, x.finished) };
}

// Cost-sheet RSP. Markup is on cost; margin is on the pre-tax selling price.
export function projectedPrice(
  landed: number,
  pricing: { markupBp: number } | { marginBp: number },
  gstRateFor: (taxablePerPiece: number) => number,
) {
  int(landed, 'landed');
  let taxable: number;
  if ('markupBp' in pricing)
    taxable = mulDiv(landed, 10_000 + int(pricing.markupBp, 'markup'), 10_000);
  else {
    if (int(pricing.marginBp, 'margin') >= 10_000)
      throw new ErpError('MARGIN_TOO_HIGH');
    taxable = mulDiv(landed, 10_000, 10_000 - pricing.marginBp);
  }
  const rate = gstRateFor(taxable);
  return { taxable, rate, rsp: taxable + mulDiv(taxable, rate, 10_000) };
}

// ---- Cost sheet --------------------------------------------------------------

export interface CostSheetInput {
  bom: readonly BomLine[];
  /** Paise per whole unit of each material, or null when no cost is known. */
  unitCost: Readonly<Record<string, number | null>>;
  /** Job work charge per finished piece, paise. */
  chargePerPiece: number;
  /** Other costs per finished piece (overheads, freight), paise. */
  overheadPerPiece: number;
  pricing: { markupBp: number } | { marginBp: number };
  /** Picks the GST rate for a pre-tax price per piece. */
  gstRateFor: (taxablePerPiece: number) => number;
  /** Today's RSP, GST included, to compare against. */
  currentRsp?: number;
  /** Today's GST rate at that RSP, basis points. */
  currentRate?: number;
}

/**
 * Cost per finished piece from the BOM (wastage included, sub-assemblies
 * exploded), the job charge and overheads; then the projected RSP and the
 * margin today's RSP leaves. A material with no known cost is listed in
 * `missing` and no price is projected.
 */
export function costSheet(x: CostSheetInput) {
  int(x.chargePerPiece, 'charge');
  int(x.overheadPerPiece, 'overheads');
  // Requirement for 1,000 pieces keeps the per-piece wastage exact to the
  // milli-unit, instead of rounding one piece up.
  const need = requirement(1000, x.bom);
  const missing: string[] = [];
  const lines = Object.entries(need)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([material, per1000]) => {
      const unit = x.unitCost[material];
      if (unit === null || unit === undefined) missing.push(material);
      else int(unit, 'unit_cost');
      const qty = per1000 / 1000; // milli-units per piece, may be fractional
      const cost =
        unit === null || unit === undefined
          ? null
          : mulDiv(per1000, unit, UNIT * 1000);
      return { material, qtyPerPiece: qty, unitCost: unit ?? null, cost };
    });
  const material = lines.reduce((a, l) => a + (l.cost ?? 0), 0);
  const landed = material + x.chargePerPiece + x.overheadPerPiece;
  const projected = missing.length
    ? null
    : projectedPrice(landed, x.pricing, x.gstRateFor);
  let current: { rsp: number; taxable: number; marginBp: number } | null = null;
  if (x.currentRsp !== undefined && x.currentRate !== undefined) {
    int(x.currentRsp, 'rsp');
    const taxable = mulDiv(x.currentRsp, 10_000, 10_000 + x.currentRate);
    current = {
      rsp: x.currentRsp,
      taxable,
      marginBp:
        !missing.length && taxable
          ? mulDiv(taxable - landed, 10_000, taxable)
          : 0,
    };
  }
  return {
    lines,
    missing,
    material,
    charge: x.chargePerPiece,
    overhead: x.overheadPerPiece,
    landed,
    projected,
    current,
  };
}

type MaterialBalance = { qty: string; value: string };
export function materialUnitCost(
  stock?: MaterialBalance | null,
  last?: MaterialBalance | null,
) {
  const balance = stock ?? last;
  if (!balance) return { unitCost: null, source: null };
  return {
    unitCost: mulDiv(
      int(Number(balance.value), 'value'),
      UNIT,
      int(Number(balance.qty), 'quantity', 1),
    ),
    source: stock ? ('stock' as const) : ('lastReceipt' as const),
  };
}
