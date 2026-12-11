import type { AcSession, Reading } from './types';
import type { Period } from './periods';
import { addDays, atTime, dateKey, nightsBetween } from './dates';

const HOUR_MS = 3_600_000;
export const FORGOTTEN_HOURS = 14;
const EVENING = 18; // a night's AC use starts between 18:00 and 03:00
const SMALL_HOURS = 3;

const startMs = (s: AcSession) => Date.parse(s.startAt);
const endMs = (s: AcSession) => (s.endAt === null ? Infinity : Date.parse(s.endAt));

export function sortSessions(sessions: AcSession[]): AcSession[] {
  return [...sessions].sort((a, b) => startMs(a) - startMs(b));
}

export function runningSession(sessions: AcSession[], now: number): AcSession | null {
  return sessions.find((s) => startMs(s) <= now && endMs(s) > now) ?? null;
}

/** On with no off time for longer than anyone would sleep: probably never switched off in the app. */
export function isForgotten(s: AcSession, now: number): boolean {
  return s.endAt === null && now - startMs(s) > FORGOTTEN_HOURS * HOUR_MS;
}

/** Hours of the session that fall inside [from, to]. */
export function overlapHours(s: AcSession, from: number, to: number): number {
  return Math.max(0, Math.min(endMs(s), to) - Math.max(startMs(s), from)) / HOUR_MS;
}

export function sessionsBetween(sessions: AcSession[], from: number, to: number): AcSession[] {
  return sortSessions(sessions.filter((s) => overlapHours(s, from, to) > 0));
}

export function sessionsOverlap(a: AcSession, b: AcSession): boolean {
  return startMs(a) < endMs(b) && startMs(b) < endMs(a);
}

/** Why the session can't be saved, or null when it is fine. */
export function sessionProblem(s: AcSession, others: AcSession[], now: number): string | null {
  if (startMs(s) > now) return "The on time can't be in the future.";
  if (endMs(s) <= startMs(s)) return 'The off time must be after the on time.';
  if (others.some((o) => o.id !== s.id && sessionsOverlap(s, o))) return 'This overlaps another AC session.';
  return null;
}

/** Nights between two readings that have no AC session. Readings on the same day need any session at all.
 *  An afternoon nap does not count for the night: only use between 18:00 and 12:00 the next day does. */
export function missingNights(fromISO: string, toISO: string, sessions: AcSession[]): string[] {
  const from = Date.parse(fromISO);
  const to = Date.parse(toISO);
  const nights = nightsBetween(fromISO, toISO);
  if (!nights.length) return sessionsBetween(sessions, from, to).length ? [] : [dateKey(new Date(to))];
  return nights.filter((n) => {
    const a = Math.max(from, atTime(n, EVENING));
    const b = Math.min(to, atTime(addDays(n, 1), 12));
    return !sessions.some((s) => overlapHours(s, a, b) > 0);
  });
}

const startsAtNight = (s: AcSession) => {
  const h = new Date(s.startAt).getHours();
  return h >= EVENING || h < SMALL_HOURS;
};

/** Timestamp of a night-time clock time on a given night; small hours belong to the next date. */
function onNight(night: string, hours: number, minutes: number): number {
  return atTime(hours < SMALL_HOURS ? addDays(night, 1) : night, hours, minutes);
}

/** Copies the latest finished night session before `night` onto that night, cut off at `until`. */
export function sameAsLastNight(sessions: AcSession[], night: string, until: number, id: string): AcSession | null {
  const before = atTime(night, EVENING);
  const last = sortSessions(sessions.filter((s) => s.endAt !== null && startsAtNight(s) && startMs(s) < before)).pop();
  if (!last) return null;
  const clock = new Date(last.startAt);
  const start = onNight(night, clock.getHours(), clock.getMinutes());
  const end = Math.min(start + (endMs(last) - startMs(last)), until);
  if (end <= start) return null;
  return { id, startAt: new Date(start).toISOString(), endAt: new Date(end).toISOString(), setpoint: last.setpoint, outdoorAvg: null };
}

/** When the AC will probably go on tonight: the usual clock time (22:00 without history), or now if it's on or that has passed. */
export function plannedStart(sessions: AcSession[], now: number): number {
  if (runningSession(sessions, now)) return now;
  const last = sortSessions(sessions.filter(startsAtNight)).pop();
  const clock = last ? new Date(last.startAt) : null;
  const tonight = dateKey(new Date(now - SMALL_HOURS * HOUR_MS));
  return Math.max(now, onNight(tonight, clock?.getHours() ?? 22, clock?.getMinutes() ?? 0));
}

/** Next time the clock shows HH:MM after `now`, as ISO. */
export function nextClock(hhmm: string, now: number): string {
  const [h, m] = hhmm.split(':').map(Number);
  const today = dateKey(new Date(now));
  const t = atTime(today, h, m);
  return new Date(t > now ? t : atTime(addDays(today, 1), h, m)).toISOString();
}

/** A typed AC setting, or null when it isn't a believable one. */
export function parseSetpoint(text: string): number | null {
  const n = text.trim() === '' ? NaN : Number(text.replace(',', '.'));
  return n >= 10 && n <= 35 ? n : null;
}

/** What to tell the user about a typed setting. Quiet for a single digit: they are still typing. */
export function setpointProblem(text: string): string | null {
  return text.trim().length > 1 && parseSetpoint(text) === null ? 'Enter a setting from 10 to 35°C.' : null;
}

export function lastSetpoint(sessions: AcSession[], readings: Reading[]): number | null {
  const s = sortSessions(sessions.filter((x) => x.setpoint !== null)).pop();
  if (s) return s.setpoint;
  const r = readings.filter((x) => x.acSetpoint !== null).sort((a, b) => Date.parse(a.takenAt) - Date.parse(b.takenAt)).pop();
  return r?.acSetpoint ?? null;
}

export function periodAcHours(p: Period, sessions: AcSession[]): number {
  const from = Date.parse(p.start.takenAt);
  const to = Date.parse(p.end.takenAt);
  return sessions.reduce((a, s) => a + overlapHours(s, from, to), 0);
}

/** The setting with the most AC hours in the period, or the reading's own setting when there are no sessions. */
export function periodSetpoint(p: Period, sessions: AcSession[]): number | null {
  const from = Date.parse(p.start.takenAt);
  const to = Date.parse(p.end.takenAt);
  const hours = new Map<number, number>();
  for (const s of sessions) {
    const h = overlapHours(s, from, to);
    if (h > 0 && s.setpoint !== null) hours.set(s.setpoint, (hours.get(s.setpoint) ?? 0) + h);
  }
  return [...hours].sort((a, b) => b[1] - a[1])[0]?.[0] ?? p.end.acSetpoint;
}
