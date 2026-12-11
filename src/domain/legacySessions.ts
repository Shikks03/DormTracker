import type { AcSession, Reading } from './types';
import { addDays, atTime, nightsBetween } from './dates';
import { buildPeriods } from './periods';

const HHMM = /^([01]\d|2[0-3]):([0-5]\d)$/;

const parse = (t: string | null | undefined) => {
  const m = t ? HHMM.exec(t) : null;
  return m ? { h: Number(m[1]), m: Number(m[2]) } : null;
};

/** Turns the old per-reading on/off clock times into one session per covered night.
 *  Sessions are cut to their period, so they never overlap. Ids are stable: converting twice gives the same rows. */
export function legacySessions(readings: Reading[]): AcSession[] {
  const out: AcSession[] = [];
  // A reading without a usable date can't be placed; skipping it must never stop the others.
  for (const p of buildPeriods(readings.filter((r) => Number.isFinite(Date.parse(r.takenAt))))) {
    const from = parse(p.end.acFrom);
    const until = parse(p.end.acUntil);
    if (!from || !until) continue;
    const overnight = nightsBetween(p.start.takenAt, p.end.takenAt).length > 0;
    for (const night of p.dates) {
      const day = overnight && from.h < 12 ? addDays(night, 1) : night;
      const on = atTime(day, from.h, from.m);
      const sameDay = atTime(day, until.h, until.m);
      const off = sameDay > on ? sameDay : atTime(addDays(day, 1), until.h, until.m);
      const start = Math.max(on, Date.parse(p.start.takenAt));
      const end = Math.min(off, Date.parse(p.end.takenAt));
      if (end <= start) continue;
      out.push({
        id: `legacy-${p.end.id}-${night}`,
        startAt: new Date(start).toISOString(),
        endAt: new Date(end).toISOString(),
        setpoint: p.end.acSetpoint ?? null,
        outdoorAvg: null,
      });
    }
  }
  return out;
}
