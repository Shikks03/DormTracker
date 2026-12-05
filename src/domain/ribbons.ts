import { dateKey, parseKey } from './dates';
import type { Period } from './periods';

export interface RibbonSegment {
  id: string; // period id (closing reading id)
  row: number; // week row in the month grid, 0-based
  x0: number; // extent within the row, in cell units (0..7)
  x1: number;
  capStart: boolean; // piece begins at the real evening
  capEnd: boolean; // piece ends at the real morning
  t: number; // 0..1 height scale from kWh per night
  nights: number;
  kWh: number;
  perNight: number;
  endDate: string; // date key of the closing reading
}

const DAY_MS = 86_400_000;

/** Ribbons for the month grid: each period runs from the evening half of its first night's cell
 *  to the morning half of the cell where the closing reading was taken, split per week row. */
export function ribbonSegments(periods: Period[], month: string): RibbonSegment[] {
  const first = parseKey(`${month}-01`);
  const lead = (first.getDay() + 6) % 7;
  const days = new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate();
  const rows = Math.ceil((lead + days) / 7);
  const idx = (key: string) => lead + Math.round((parseKey(key).getTime() - first.getTime()) / DAY_MS);

  const spans = periods.map((p) => {
    const endDate = dateKey(new Date(p.end.takenAt));
    const a = idx(p.dates[0]);
    const b = idx(endDate);
    const [us, ue] = b > a ? [a + 0.6, b + 0.4] : [a + 0.1, a + 0.9];
    return { p, endDate, us, ue };
  }).filter((s) => s.ue > lead && s.us < lead + days); // only ribbons touching a real day cell

  const rates = spans.map((s) => s.p.perNight);
  const lo = Math.min(...rates);
  const hi = Math.max(...rates);

  const out: RibbonSegment[] = [];
  for (const { p, endDate, us, ue } of spans) {
    const t = hi > lo ? (p.perNight - lo) / (hi - lo) : 0.5;
    // Keep ribbons over real day cells: blank lead/trail cells never carry one.
    const from = Math.max(us, lead);
    const to = Math.min(ue, lead + days);
    for (let row = Math.floor(from / 7); row <= Math.min(rows - 1, Math.floor((to - 1e-9) / 7)); row++) {
      const x0 = Math.max(from, row * 7) - row * 7;
      const x1 = Math.min(to, row * 7 + 7) - row * 7;
      if (x1 - x0 <= 1e-9) continue;
      out.push({
        id: p.id, row, x0, x1, t, nights: p.nights, kWh: p.kWh, perNight: p.perNight, endDate,
        capStart: us >= row * 7 && us >= lead,
        capEnd: ue <= row * 7 + 7 && ue <= lead + days,
      });
    }
  }
  return out;
}
