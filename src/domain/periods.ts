import type { Reading } from './types';
import { dateKey, nightsBetween } from './dates';
import { round } from './stats';

export interface Period {
  id: string; // id of the closing reading
  start: Reading;
  end: Reading;
  kWh: number;
  hours: number;
  nights: number;
  perNight: number;
  nightDate: string; // last covered date
  dates: string[]; // every covered date
  reset: boolean;
}

const time = (r: Reading) => Date.parse(r.takenAt);

export function sortReadings(readings: Reading[]): Reading[] {
  return [...readings].sort((a, b) => time(a) - time(b));
}

export function buildPeriods(readings: Reading[]): Period[] {
  const sorted = sortReadings(readings);
  const out: Period[] = [];
  for (let i = 1; i < sorted.length; i++) {
    const start = sorted[i - 1];
    const end = sorted[i];
    const reset = end.isReset || end.kWh < start.kWh;
    const kWh = round(reset ? end.kWh : end.kWh - start.kWh);
    const covered = nightsBetween(start.takenAt, end.takenAt);
    const dates = covered.length ? covered : [dateKey(new Date(end.takenAt))];
    const nights = dates.length;
    out.push({
      id: end.id,
      start,
      end,
      kWh,
      hours: round((time(end) - time(start)) / 3_600_000, 2),
      nights,
      perNight: round(kWh / nights),
      nightDate: dates[dates.length - 1],
      dates,
      reset,
    });
  }
  return out;
}

export function periodsByDate(periods: Period[]): Map<string, Period[]> {
  const m = new Map<string, Period[]>();
  for (const p of periods) for (const d of p.dates) m.set(d, [...(m.get(d) ?? []), p]);
  return m;
}

export function previousReading(readings: Reading[], takenAt: string, excludeId?: string): Reading | null {
  const t = Date.parse(takenAt);
  let best: Reading | null = null;
  for (const r of readings) {
    if (r.id === excludeId) continue;
    const rt = time(r);
    if (rt < t && (!best || rt > time(best))) best = r;
  }
  return best;
}
