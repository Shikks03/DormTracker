import type { AcSession } from './types';
import type { Period } from './periods';
import { isForgotten, missingNights, overlapHours, sessionsBetween } from './sessions';
import { round } from './stats';

/** One period whose AC use is fully known, ready for comparing and modelling. */
export interface Observation {
  periodId: string;
  nightDate: string;
  nights: number;
  kWh: number;
  hours: number; // AC hours inside the period
  starts: number; // sessions that started inside the period
  setpoint: number;
  outdoor: number | null; // °C while the AC was on, weighted by hours
}

export type ExclusionReason = 'reset' | 'times' | 'unfinished' | 'short' | 'setting';

/** With less AC time than this, meter rounding and other small errors swamp the kWh per hour. */
export const MIN_AC_HOURS = 0.5;

export interface Exclusion {
  periodId: string;
  reason: ExclusionReason;
}

export function buildObservations(periods: Period[], sessions: AcSession[]): { observations: Observation[]; excluded: Exclusion[] } {
  const observations: Observation[] = [];
  const excluded: Exclusion[] = [];
  for (const p of periods) {
    const from = Date.parse(p.start.takenAt);
    const to = Date.parse(p.end.takenAt);
    const inside = sessionsBetween(sessions, from, to);
    const hours = inside.reduce((a, s) => a + overlapHours(s, from, to), 0);
    const settings = new Set(inside.map((s) => s.setpoint));
    const [setpoint] = settings;
    const reason: ExclusionReason | null = p.reset
      ? 'reset'
      : missingNights(p.start.takenAt, p.end.takenAt, sessions).length
        ? 'times'
        : inside.some((s) => isForgotten(s, to))
          ? 'unfinished'
          : hours < MIN_AC_HOURS
            ? 'short'
            : settings.size !== 1 || setpoint === null
              ? 'setting'
              : null;
    if (reason || setpoint === null) {
      excluded.push({ periodId: p.id, reason: reason ?? 'setting' });
      continue;
    }
    const parts = inside.map((s) => ({ hours: overlapHours(s, from, to), temp: s.outdoorAvg }));
    const known = parts.every((x) => x.temp !== null);
    observations.push({
      periodId: p.id,
      nightDate: p.nightDate,
      nights: p.nights,
      kWh: p.kWh,
      hours,
      starts: inside.filter((s) => Date.parse(s.startAt) >= from).length,
      setpoint,
      outdoor: known ? round(parts.reduce((a, x) => a + x.hours * (x.temp as number), 0) / hours, 2) : null,
    });
  }
  return { observations, excluded };
}

const REASONS: [ExclusionReason, string][] = [
  ['times', 'without AC times'],
  ['reset', 'meter reset'],
  ['unfinished', 'with an unfinished AC session'],
  ['short', 'with under 30 min of AC'],
  ['setting', 'with no or mixed AC settings'],
];

/** "2 readings left out: 1 without AC times, 1 meter reset", or null when nothing was left out. */
export function describeExclusions(excluded: Exclusion[]): string | null {
  if (!excluded.length) return null;
  const bits = REASONS.map(([r, label]) => [excluded.filter((e) => e.reason === r).length, label] as const)
    .filter(([n]) => n > 0)
    .map(([n, label]) => `${n} ${label}`);
  return `${excluded.length} reading${excluded.length === 1 ? '' : 's'} left out: ${bits.join(', ')}`;
}
