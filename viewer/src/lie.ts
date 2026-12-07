/** Horn slope at one analysis-grid cell. Matches golfseek.lie.slope_at_cell. */

export interface CellSlope {
  slopeRiseOverRun: number;
  slopePercent: number;
  slopeDeg: number;
  downhillAzimuthDegFromNorth: number;
}

export function slopeAtCell(
  elevation: ArrayLike<number>,
  mask: ArrayLike<number>,
  width: number,
  height: number,
  spacingM: number,
  row: number,
  col: number,
): CellSlope | null {
  if (row <= 0 || col <= 0 || row >= height - 1 || col >= width - 1) return null;
  const at = (r: number, c: number) => {
    const index = r * width + c;
    if (mask[index] !== 1 || !Number.isFinite(elevation[index])) return null;
    return elevation[index];
  };
  const a = at(row - 1, col - 1);
  const b = at(row - 1, col);
  const c = at(row - 1, col + 1);
  const d = at(row, col - 1);
  const f = at(row, col + 1);
  const g = at(row + 1, col - 1);
  const h = at(row + 1, col);
  const i = at(row + 1, col + 1);
  const center = at(row, col);
  if ([a, b, c, d, f, g, h, i, center].some((value) => value == null)) return null;
  const dzEast = ((c! + 2 * f! + i!) - (a! + 2 * d! + g!)) / (8 * spacingM);
  const dzSouth = ((g! + 2 * h! + i!) - (a! + 2 * b! + c!)) / (8 * spacingM);
  const rise = Math.hypot(dzEast, dzSouth);
  const downhillEast = -dzEast;
  const downhillNorth = dzSouth;
  const azimuth = (Math.atan2(downhillEast, downhillNorth) * 180) / Math.PI;
  return {
    slopeRiseOverRun: rise,
    slopePercent: rise * 100,
    slopeDeg: (Math.atan(rise) * 180) / Math.PI,
    downhillAzimuthDegFromNorth: (azimuth + 360) % 360,
  };
}

export function aimDegreesFromEast(dxEast: number, dzSouth: number): number {
  return (Math.atan2(dzSouth, dxEast) * 180) / Math.PI;
}
