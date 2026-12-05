/** Map any angle (degrees, clockwise) into (-180, 180]. */
export function normalizeAngle(a: number): number {
  const r = ((((a + 180) % 360) + 360) % 360) - 180; // [-180, 180)
  return (r === -180 ? 180 : r) + 0; // + 0 turns -0 into 0
}

/** Split an angle into a multiple of 90 and a fine tilt in [-45, 45]. */
export function splitAngle(a: number): { quarter: number; tilt: number } {
  const n = normalizeAngle(a);
  const quarter = normalizeAngle(Math.round(n / 90) * 90);
  return { quarter, tilt: n - (Math.round(n / 90) * 90) + 0 };
}

/** Turn a quarter step clockwise (1) or anticlockwise (-1). */
export function rotateQuarter(a: number, dir: 1 | -1): number {
  return normalizeAngle(a + 90 * dir);
}
