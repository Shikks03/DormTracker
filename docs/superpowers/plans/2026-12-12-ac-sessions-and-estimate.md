# AC Sessions and Estimate (Phase 1) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.
>
> **Shell safety (copy into every subagent brief):** Run commands in the foreground by default. Never feed a program an empty heredoc, and never run bare `python`, `python -` or `python -i`. Give tests and builds a timeout. Background only a dev server, log it to a file, and stop it when done.

**Goal:** Answer "how much does 23°C for N hours use and cost?" from the user's own readings, backed by accurate AC on/off times.

**Architecture:** AC use becomes its own `sessions` table, matched to reading periods by time. Pure domain code joins the two into observations, fits a small usage model, and produces findings and estimates. Nothing derived is stored. The UI adds an AC on/off card, a session editor and an estimate card.

**Tech Stack:** Vite 6, React 18.3, TypeScript 5.6, Dexie 4, Chart.js 4, Vitest 3, fake-indexeddb. No new dependencies.

**Spec:** `docs/superpowers/specs/2026-12-12-ac-sessions-and-estimate-design.md`

## Before you start

- The code below was built and tested in a throwaway clone. Every task compiled and passed the `src` tests on its own commit, and the screens were tried in headless Chrome at 390 px.
- Do the tasks in order. Each one leaves the app working.
- Diff blocks show two lines of context and apply to the code as the previous task left it.
- The Windows checkout uses CRLF (`core.autocrlf=true`). Match on text, not on line endings.
- `tests/photos/` and `scripts/ocr-eval.ts` are the user's uncommitted work. Don't change, stage or commit them. Never use `git add -A`.
- Never loosen or edit the OCR tests.

## File map

```
src/domain/types.ts            + AcSession; acFrom/acUntil deprecated
src/domain/dates.ts            + atTime, formatTime
src/domain/sessions.ts         session helpers (new)
src/domain/legacySessions.ts   old on/off times -> sessions (new)
src/domain/observations.ts     periods + sessions -> observations and exclusions (new)
src/domain/model.ts            usage model, choice of level, estimate (new)
src/domain/findings.ts         findings per AC hour, cost per hour
src/domain/acHours.ts          deleted in task 11
src/data/db.ts, hooks.ts       sessions table, version 2 upgrade, useSessions
src/data/backup.ts             version 2 format, version 1 import
src/data/weather.ts            + wholeHours, forecastAvg
src/data/weatherSync.ts        + session temperatures
src/ui/useNow.ts               30 s clock (new)
src/ui/SessionEditor.tsx       add/edit one session (new)
src/ui/SessionRow.tsx          one session in a list (new)
src/ui/AcCard.tsx              AC on/off card (new)
src/ui/EstimateCard.tsx        estimate card (new)
src/ui/CalendarView.tsx, DaySheet.tsx, FindingsView.tsx, SettingsView.tsx
src/ui/add/AddReading.tsx, ConfirmStep.tsx
src/App.tsx                    wiring
```

---

## Task 1: AC sessions

The `AcSession` type and the pure helpers everything else uses: running state, overlaps, missing nights, "same as last night", tonight's start time.

**Files:**
- Modify: `src/domain/dates.ts`
- Create: `src/domain/sessions.test.ts`
- Create: `src/domain/sessions.ts`
- Modify: `src/domain/types.ts`

- [ ] **Step 1: Write the failing tests**

Create `src/domain/sessions.test.ts`:

```ts
import { describe, expect, it } from 'vitest';
import { buildPeriods } from './periods';
import {
  isForgotten, lastSetpoint, missingNights, nextClock, overlapHours, periodAcHours, periodSetpoint, plannedStart,
  runningSession, sameAsLastNight, sessionProblem, sessionsBetween,
} from './sessions';
import type { AcSession, Reading } from './types';

const at = (d: number, h: number, min = 0) => new Date(2026, 11, d, h, min).toISOString();
const ms = (d: number, h: number, min = 0) => Date.parse(at(d, h, min));
let n = 0;
const S = (startAt: string, endAt: string | null, setpoint: number | null = 23): AcSession => ({
  id: `s${++n}`, startAt, endAt, setpoint, outdoorAvg: null,
});
const R = (id: string, takenAt: string, kWh: number, acSetpoint: number | null = null): Reading => ({
  id, takenAt, kWh, acSetpoint, outdoorAvg: null, outdoorMax: null, photoThumb: null, note: '', isReset: false,
});

describe('running state', () => {
  it('treats a future off time as still running and a passed one as ended', () => {
    const s = S(at(3, 22), at(4, 6));
    expect(runningSession([s], ms(4, 1))).toBe(s);
    expect(runningSession([s], ms(4, 6))).toBeNull();
    expect(runningSession([s], ms(3, 21))).toBeNull();
  });

  it('flags a session without an off time after 14 hours', () => {
    const s = S(at(3, 20), null);
    expect(isForgotten(s, ms(4, 10))).toBe(false);
    expect(isForgotten(s, ms(4, 10, 1))).toBe(true);
    expect(isForgotten(S(at(3, 20), at(4, 12)), ms(4, 11))).toBe(false);
  });
});

describe('overlap', () => {
  it('counts only the hours inside the window', () => {
    expect(overlapHours(S(at(3, 22), at(4, 6)), ms(3, 8), ms(4, 4))).toBe(6);
    expect(overlapHours(S(at(3, 22), null), ms(3, 8), ms(4, 4))).toBe(6);
    expect(overlapHours(S(at(3, 22), at(4, 6)), ms(4, 6), ms(4, 8))).toBe(0);
  });

  it('lists sessions in a window in time order', () => {
    const a = S(at(3, 13), at(3, 15));
    const b = S(at(3, 22), at(4, 6));
    const c = S(at(5, 22), at(6, 6));
    expect(sessionsBetween([c, b, a], ms(3, 8), ms(4, 8))).toEqual([a, b]);
  });
});

describe('sessionProblem', () => {
  const now = ms(10, 12);
  it('accepts back-to-back sessions and ignores itself', () => {
    const a = S(at(3, 22), at(4, 2));
    const b = S(at(4, 2), at(4, 6));
    expect(sessionProblem(b, [a, b], now)).toBeNull();
  });
  it('rejects bad order, overlaps and future starts', () => {
    expect(sessionProblem(S(at(4, 6), at(3, 22)), [], now)).toMatch('must be after');
    expect(sessionProblem(S(at(4, 1), at(4, 3)), [S(at(3, 22), at(4, 2))], now)).toMatch('overlaps');
    expect(sessionProblem(S(at(4, 1), at(4, 3)), [S(at(3, 22), null)], now)).toMatch('overlaps');
    expect(sessionProblem(S(at(11, 1), null), [], now)).toMatch('future');
  });
});

describe('missingNights', () => {
  it('finds covered nights without a session', () => {
    const ss = [S(at(1, 22), at(2, 6)), S(at(3, 23), at(4, 6))];
    expect(missingNights(at(1, 8), at(4, 8), ss)).toEqual(['2026-12-02']);
  });
  it('does not let an afternoon nap stand in for the night', () => {
    expect(missingNights(at(3, 8), at(4, 8), [S(at(3, 13), at(3, 15))])).toEqual(['2026-12-03']);
  });
  it('ignores a session that started after the closing reading', () => {
    expect(missingNights(at(3, 8), at(4, 8), [S(at(4, 9), at(4, 10))])).toEqual(['2026-12-03']);
  });
  it('needs any session between readings on the same day', () => {
    expect(missingNights(at(3, 8), at(3, 20), [])).toEqual(['2026-12-03']);
    expect(missingNights(at(3, 8), at(3, 20), [S(at(3, 13), at(3, 15))])).toEqual([]);
  });
});

describe('sameAsLastNight', () => {
  it('copies clock times and setting from the latest earlier night', () => {
    const ss = [S(at(1, 22), at(2, 6), 25), S(at(2, 22, 30), at(3, 6, 45), 23), S(at(3, 13), at(3, 15), 20)];
    expect(sameAsLastNight(ss, '2026-12-03', ms(4, 8), 'new')).toEqual({
      id: 'new', startAt: at(3, 22, 30), endAt: at(4, 6, 45), setpoint: 23, outdoorAvg: null,
    });
  });
  it('puts a start after midnight on the next date and stops at the reading', () => {
    const s = sameAsLastNight([S(at(2, 0, 30), at(2, 8))], '2026-12-03', ms(4, 7), 'new');
    expect(s).toMatchObject({ startAt: at(4, 0, 30), endAt: at(4, 7) });
  });
  it('is null without an earlier finished night', () => {
    expect(sameAsLastNight([S(at(2, 22), null)], '2026-12-03', ms(4, 8), 'x')).toBeNull();
    expect(sameAsLastNight([S(at(2, 13), at(2, 15))], '2026-12-03', ms(4, 8), 'x')).toBeNull();
  });
});

describe('plannedStart', () => {
  it('uses the usual clock time tonight', () => {
    expect(plannedStart([S(at(2, 22, 30), at(3, 6))], ms(3, 15))).toBe(ms(3, 22, 30));
    expect(plannedStart([S(at(3, 0, 30), at(3, 6))], ms(3, 15))).toBe(ms(4, 0, 30));
    expect(plannedStart([], ms(3, 15))).toBe(ms(3, 22));
  });
  it('is now once that time has passed or the AC is on', () => {
    expect(plannedStart([], ms(3, 23))).toBe(ms(3, 23));
    expect(plannedStart([], ms(4, 1))).toBe(ms(4, 1));
    expect(plannedStart([S(at(3, 14), null)], ms(3, 15))).toBe(ms(3, 15));
  });
});

describe('nextClock', () => {
  it('finds the next time the clock shows HH:MM', () => {
    expect(nextClock('06:30', ms(3, 22))).toBe(at(4, 6, 30));
    expect(nextClock('23:00', ms(3, 22))).toBe(at(3, 23));
  });
});

describe('settings', () => {
  it('prefers the latest session, then the latest reading', () => {
    expect(lastSetpoint([S(at(3, 22), at(4, 6), 25), S(at(2, 22), at(3, 6), 23)], [R('a', at(9, 8), 1, 20)])).toBe(25);
    expect(lastSetpoint([], [R('b', at(4, 8), 2, 24), R('a', at(3, 8), 1, 20)])).toBe(24);
    expect(lastSetpoint([], [])).toBeNull();
  });

  it('summarises a period by hours', () => {
    const [p] = buildPeriods([R('a', at(3, 8), 1), R('b', at(4, 8), 3, 20)]);
    const ss = [S(at(3, 13), at(3, 15), 25), S(at(3, 22), at(4, 10), 23)];
    expect(periodAcHours(p, ss)).toBe(12);
    expect(periodSetpoint(p, ss)).toBe(23);
    expect(periodSetpoint(p, [])).toBe(20);
  });
});
```


- [ ] **Step 2: Run them and see them fail**

Run: `npx vitest run src/domain/sessions.test.ts`
Expected: FAIL, because `./sessions` does not exist.

- [ ] **Step 3: Implement**

Change `src/domain/dates.ts`:

```diff
@@ -18,4 +18,11 @@ export function addDays(key: string, n: number): string {
 }
 
+/** Local timestamp (ms) of a clock time on a date key. */
+export function atTime(key: string, hours: number, minutes = 0): number {
+  const d = parseKey(key);
+  d.setHours(hours, minutes, 0, 0);
+  return d.getTime();
+}
+
 export function monthOf(key: string): string {
   return key.slice(0, 7);
@@ -65,4 +72,8 @@ export function formatDateTime(iso: string): string {
 }
 
+export function formatTime(iso: string): string {
+  return new Date(iso).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
+}
+
 /** ISO timestamp for 07:30 local on a date key: a morning reading closes the previous night. */
 export function morningOf(key: string): string {
```

Create `src/domain/sessions.ts`:

```ts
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
```

Change `src/domain/types.ts`:

```diff
@@ -3,7 +3,9 @@ export interface Reading {
   takenAt: string; // ISO timestamp
   kWh: number; // cumulative meter value
-  acSetpoint: number | null; // °C
-  acFrom?: string | null; // HH:MM the AC went on (nightly clock time); absent on older readings
-  acUntil?: string | null; // HH:MM the AC went off
+  acSetpoint: number | null; // °C; fallback for periods without AC sessions
+  /** @deprecated Replaced by AcSession; read only by legacySessions(). */
+  acFrom?: string | null; // HH:MM
+  /** @deprecated Replaced by AcSession; read only by legacySessions(). */
+  acUntil?: string | null; // HH:MM
   outdoorAvg: number | null; // °C over the period this reading closes
   outdoorMax: number | null;
@@ -13,4 +15,12 @@ export interface Reading {
 }
 
+export interface AcSession {
+  id: string;
+  startAt: string; // ISO timestamp
+  endAt: string | null; // null = on with no planned off time; in the future = planned off time
+  setpoint: number | null; // °C
+  outdoorAvg: number | null; // °C while the AC was on, filled by the weather sync
+}
+
 export interface Crop {
   x: number;
```


- [ ] **Step 4: Check**

Run: `npx tsc --noEmit` and then `npx vitest run src`
Expected: no type errors, all tests pass.

- [ ] **Step 5: Commit**

```bash
git add -- src/domain/dates.ts src/domain/sessions.test.ts src/domain/sessions.ts src/domain/types.ts
git commit -m "feat(domain): AC sessions"
```

## Task 2: Convert the old on/off times

Turns `acFrom`/`acUntil` on existing readings into sessions. Used by the database upgrade and by version 1 backups.

**Files:**
- Create: `src/domain/legacySessions.test.ts`
- Create: `src/domain/legacySessions.ts`

- [ ] **Step 1: Write the failing tests**

Create `src/domain/legacySessions.test.ts`:

```ts
import { describe, expect, it } from 'vitest';
import { legacySessions } from './legacySessions';
import type { Reading } from './types';

const at = (d: number, h: number, min = 0) => new Date(2026, 11, d, h, min).toISOString();
const R = (id: string, takenAt: string, acFrom?: string | null, acUntil?: string | null): Reading => ({
  id, takenAt, kWh: Number(takenAt.slice(8, 10)), acSetpoint: 23, acFrom, acUntil,
  outdoorAvg: null, outdoorMax: null, photoThumb: null, note: '', isReset: false,
});
const times = (rs: Reading[]) => legacySessions(rs).map((s) => [s.startAt, s.endAt]);

describe('legacySessions', () => {
  it('converts a night that crosses midnight', () => {
    expect(legacySessions([R('a', at(3, 8)), R('b', at(4, 8), '22:30', '06:45')])).toEqual([
      { id: 'legacy-b-2026-12-03', startAt: at(3, 22, 30), endAt: at(4, 6, 45), setpoint: 23, outdoorAvg: null },
    ]);
  });

  it('puts a start after midnight on the next date', () => {
    expect(times([R('a', at(3, 8)), R('b', at(4, 8), '00:30', '06:00')])).toEqual([[at(4, 0, 30), at(4, 6)]]);
  });

  it('makes one session per covered night', () => {
    expect(times([R('a', at(1, 8)), R('b', at(3, 8), '22:00', '06:00')])).toEqual([
      [at(1, 22), at(2, 6)],
      [at(2, 22), at(3, 6)],
    ]);
  });

  it('cuts sessions to the period and drops empty ones', () => {
    expect(times([R('a', at(3, 8)), R('b', at(4, 5), '22:00', '06:00')])).toEqual([[at(3, 22), at(4, 5)]]);
    expect(times([R('a', at(3, 8)), R('b', at(4, 7), '10:00', '11:00')])).toEqual([]);
  });

  it('keeps daytime use between same-day readings on that date', () => {
    expect(times([R('a', at(3, 8)), R('b', at(3, 20), '13:00', '15:30')])).toEqual([[at(3, 13), at(3, 15, 30)]]);
  });

  it('reads equal times as a full day, cut to the period', () => {
    expect(times([R('a', at(3, 8)), R('b', at(4, 23), '20:00', '20:00')])).toEqual([[at(3, 20), at(4, 20)]]);
  });

  it('skips missing or malformed times and the first reading', () => {
    expect(legacySessions([R('a', at(3, 8), '22:00', '06:00'), R('b', at(4, 8)), R('c', at(5, 8), '25:00', '06:00'), R('d', at(6, 8), '22:00', null)])).toEqual([]);
  });

  it('gives the same result when run twice', () => {
    const rs = [R('a', at(1, 8)), R('b', at(3, 8), '22:00', '06:00')];
    expect(legacySessions(rs)).toEqual(legacySessions(rs));
  });
});
```


- [ ] **Step 2: Run them and see them fail**

Run: `npx vitest run src/domain/legacySessions.test.ts`
Expected: FAIL, because `./legacySessions` does not exist.

- [ ] **Step 3: Implement**

Create `src/domain/legacySessions.ts`:

```ts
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
  for (const p of buildPeriods(readings)) {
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
        setpoint: p.end.acSetpoint,
        outdoorAvg: null,
      });
    }
  }
  return out;
}
```


- [ ] **Step 4: Check**

Run: `npx tsc --noEmit` and then `npx vitest run src`
Expected: no type errors, all tests pass.

- [ ] **Step 5: Commit**

```bash
git add -- src/domain/legacySessions.test.ts src/domain/legacySessions.ts
git commit -m "feat(domain): convert old on/off times to sessions"
```

## Task 3: Store sessions

Database version 2, with the conversion as its upgrade step. `replaceAllReadings` and `putReadings` become `replaceAll` and `mergeAll`, which also handle sessions.

**Files:**
- Modify: `src/data/db.test.ts`
- Modify: `src/data/db.ts`
- Modify: `src/data/hooks.ts`
- Modify: `src/ui/SettingsView.tsx`

- [ ] **Step 1: Write the failing tests**

Change `src/data/db.test.ts`:

```diff
@@ -1,6 +1,10 @@
 import 'fake-indexeddb/auto';
 import { beforeEach, describe, expect, it } from 'vitest';
-import { clearTempsAfter, db, deleteReading, getSettings, listReadings, newId, replaceAllReadings, saveReading, saveSettings } from './db';
-import { DEFAULT_SETTINGS, type Reading } from '../domain/types';
+import Dexie from 'dexie';
+import {
+  AppDB, clearTempsAfter, db, deleteReading, deleteSession, getSettings, listReadings, listSessions, mergeAll, newId,
+  replaceAll, saveReading, saveReadingWithSessions, saveSession, saveSettings,
+} from './db';
+import { DEFAULT_SETTINGS, type AcSession, type Reading } from '../domain/types';
 
 const R = (takenAt: string, kWh: number): Reading => ({
@@ -11,4 +15,5 @@ beforeEach(async () => {
   await db.readings.clear();
   await db.settings.clear();
+  await db.sessions.clear();
 });
 
@@ -42,9 +47,73 @@ describe('readings', () => {
   it('replaces all readings atomically', async () => {
     await saveReading(R('2026-12-03T00:00:00.000Z', 5));
-    await replaceAllReadings([R('2026-11-01T00:00:00.000Z', 1)]);
+    await replaceAll([R('2026-11-01T00:00:00.000Z', 1)]);
     expect((await listReadings()).map((r) => r.kWh)).toEqual([1]);
   });
 });
 
+const S = (id: string, startAt: string, endAt: string | null, outdoorAvg: number | null = null): AcSession => ({
+  id, startAt, endAt, setpoint: 23, outdoorAvg,
+});
+
+describe('sessions', () => {
+  it('saves, lists by start and deletes', async () => {
+    await saveSession(S('b', '2026-12-03T14:00:00.000Z', null));
+    await saveSession(S('a', '2026-12-02T14:00:00.000Z', '2026-12-02T22:00:00.000Z'));
+    expect((await listSessions()).map((s) => s.id)).toEqual(['a', 'b']);
+    await deleteSession('a');
+    expect((await listSessions()).map((s) => s.id)).toEqual(['b']);
+  });
+
+  it('clears the temperature only when a time changes', async () => {
+    const s = S('a', '2026-12-02T14:00:00.000Z', '2026-12-02T22:00:00.000Z', 27);
+    await saveSession(s);
+    await saveSession({ ...s, setpoint: 25 });
+    expect((await listSessions())[0]).toMatchObject({ setpoint: 25, outdoorAvg: 27 });
+    await saveSession({ ...s, endAt: '2026-12-02T21:00:00.000Z' });
+    expect((await listSessions())[0].outdoorAvg).toBeNull();
+  });
+
+  it('saves a reading and its session changes together', async () => {
+    await saveSession(S('old', '2026-12-01T14:00:00.000Z', '2026-12-01T22:00:00.000Z'));
+    await saveReadingWithSessions(R('2026-12-03T00:00:00.000Z', 5), [S('new', '2026-12-02T14:00:00.000Z', '2026-12-02T22:00:00.000Z')], ['old']);
+    expect(await listReadings()).toHaveLength(1);
+    expect((await listSessions()).map((s) => s.id)).toEqual(['new']);
+  });
+
+  it('merge skips sessions that overlap a different one and replaces equal ids', async () => {
+    await saveSession(S('a', '2026-12-02T14:00:00.000Z', '2026-12-02T22:00:00.000Z'));
+    const skipped = await mergeAll([], [
+      { ...S('a', '2026-12-02T14:00:00.000Z', '2026-12-02T22:00:00.000Z'), setpoint: 25 },
+      S('clash', '2026-12-02T20:00:00.000Z', '2026-12-02T23:00:00.000Z'),
+      S('c', '2026-12-03T14:00:00.000Z', '2026-12-03T22:00:00.000Z'),
+    ]);
+    expect(skipped).toBe(1);
+    expect((await listSessions()).map((s) => [s.id, s.setpoint])).toEqual([['a', 25], ['c', 23]]);
+  });
+});
+
+describe('upgrade from version 1', () => {
+  it('keeps readings and turns their on/off times into sessions', async () => {
+    const name = 'upgrade-test';
+    const at = (d: number, h: number) => new Date(2026, 11, d, h).toISOString();
+    const v1 = new Dexie(name);
+    v1.version(1).stores({ readings: 'id, takenAt', settings: 'key' });
+    const rows = [
+      { ...R(at(3, 8), 5), id: 'a' },
+      { ...R(at(4, 8), 7), id: 'b', acFrom: '22:00', acUntil: '06:00' },
+    ];
+    await v1.table('readings').bulkPut(rows);
+    v1.close();
+
+    const v2 = new AppDB(name);
+    expect(await v2.readings.toArray()).toEqual(rows);
+    expect(await v2.sessions.toArray()).toEqual([
+      { id: 'legacy-b-2026-12-03', startAt: at(3, 22), endAt: at(4, 6), setpoint: 24, outdoorAvg: null },
+    ]);
+    v2.close();
+    await Dexie.delete(name);
+  });
+});
+
 describe('stale outdoor temps', () => {
   const T = (takenAt: string, kWh: number): Reading => ({ ...R(takenAt, kWh), outdoorAvg: 30, outdoorMax: 35 });
@@ -53,5 +122,5 @@ describe('stale outdoor temps', () => {
     const b = T('2026-12-02T00:00:00.000Z', 2);
     const c = T('2026-12-03T00:00:00.000Z', 3);
-    await replaceAllReadings([a, b, c]);
+    await replaceAll([a, b, c]);
     return { a, b, c };
   };
```


- [ ] **Step 2: Run them and see them fail**

Run: `npx vitest run src/data/db.test.ts`
Expected: FAIL, because `saveSession`, `replaceAll` and the others are not exported.

- [ ] **Step 3: Implement**

Change `src/data/db.ts`:

```diff
@@ -1,4 +1,6 @@
 import Dexie, { type Table } from 'dexie';
-import { DEFAULT_SETTINGS, type Reading, type Settings } from '../domain/types';
+import { legacySessions } from '../domain/legacySessions';
+import { sessionsOverlap } from '../domain/sessions';
+import { DEFAULT_SETTINGS, type AcSession, type Reading, type Settings } from '../domain/types';
 
 interface SettingsRow {
@@ -10,8 +12,16 @@ export class AppDB extends Dexie {
   readings!: Table<Reading, string>;
   settings!: Table<SettingsRow, string>;
+  sessions!: Table<AcSession, string>;
 
   constructor(name = 'dorm-ac-tracker') {
     super(name);
     this.version(1).stores({ readings: 'id, takenAt', settings: 'key' });
+    // v2 moves the on/off times out of readings. The old fields stay on the readings, so nothing is lost.
+    this.version(2)
+      .stores({ sessions: 'id, startAt' })
+      .upgrade(async (tx) => {
+        const readings = (await tx.table('readings').toArray()) as Reading[];
+        await tx.table('sessions').bulkPut(legacySessions(readings));
+      });
   }
 }
@@ -64,12 +74,55 @@ export async function deleteReading(id: string): Promise<void> {
 }
 
-export async function putReadings(rs: Reading[]): Promise<void> {
-  await db.readings.bulkPut(rs);
+export function listSessions(): Promise<AcSession[]> {
+  return db.sessions.orderBy('startAt').toArray();
 }
 
-export async function replaceAllReadings(rs: Reading[]): Promise<void> {
-  await db.transaction('rw', db.readings, async () => {
+/** Saves a session. A changed on or off time drops its temperature so the weather sync fetches it again. */
+export async function saveSession(s: AcSession): Promise<void> {
+  const old = await db.sessions.get(s.id);
+  const moved = old !== undefined && (old.startAt !== s.startAt || old.endAt !== s.endAt);
+  await db.sessions.put(moved ? { ...s, outdoorAvg: null } : s);
+  void requestPersistentStorage();
+}
+
+export async function deleteSession(id: string): Promise<void> {
+  await db.sessions.delete(id);
+}
+
+/** Saves a reading together with the session changes made on its confirm screen: all or nothing. */
+export async function saveReadingWithSessions(r: Reading, changed: AcSession[], removedIds: string[]): Promise<void> {
+  await db.transaction('rw', db.readings, db.sessions, async () => {
+    await db.sessions.bulkDelete(removedIds);
+    for (const s of changed) await saveSession(s);
+    await db.readings.put(r);
+  });
+  void requestPersistentStorage();
+}
+
+export async function replaceAll(readings: Reading[], sessions: AcSession[] = []): Promise<void> {
+  await db.transaction('rw', db.readings, db.sessions, async () => {
     await db.readings.clear();
-    await db.readings.bulkPut(rs);
+    await db.sessions.clear();
+    await db.readings.bulkPut(readings);
+    await db.sessions.bulkPut(sessions);
+  });
+}
+
+/** Adds imported rows, matching by id. A session that overlaps a different existing one is skipped.
+ *  Returns how many were skipped. */
+export async function mergeAll(readings: Reading[], sessions: AcSession[]): Promise<number> {
+  return db.transaction('rw', db.readings, db.sessions, async () => {
+    await db.readings.bulkPut(readings);
+    const kept = new Map((await db.sessions.toArray()).map((s) => [s.id, s]));
+    let skipped = 0;
+    for (const s of sessions) {
+      if ([...kept.values()].some((k) => k.id !== s.id && sessionsOverlap(k, s))) {
+        skipped++;
+        continue;
+      }
+      kept.set(s.id, s);
+      await db.sessions.put(s);
+    }
+    return skipped;
   });
 }
```

Change `src/data/hooks.ts`:

```diff
@@ -1,5 +1,5 @@
 import { useLiveQuery } from 'dexie-react-hooks';
-import { getSettings, listReadings } from './db';
-import type { Reading, Settings } from '../domain/types';
+import { getSettings, listReadings, listSessions } from './db';
+import type { AcSession, Reading, Settings } from '../domain/types';
 
 export function useReadings(): Reading[] | undefined {
@@ -7,4 +7,8 @@ export function useReadings(): Reading[] | undefined {
 }
 
+export function useSessions(): AcSession[] | undefined {
+  return useLiveQuery(() => listSessions(), []);
+}
+
 export function useSettings(): Settings | undefined {
   return useLiveQuery(() => getSettings(), []);
```

Change `src/ui/SettingsView.tsx`:

```diff
@@ -1,4 +1,4 @@
 import { useEffect, useState } from 'react';
-import { putReadings, replaceAllReadings, saveSettings } from '../data/db';
+import { mergeAll, replaceAll, saveSettings } from '../data/db';
 import { fromBackup, parseBackup, toBackup, type BackupFile } from '../data/backup';
 import { geocode } from '../data/weather';
@@ -79,8 +79,8 @@ export function SettingsView({ readings, settings }: { readings: Reading[]; sett
     const incoming = fromBackup(pending);
     if (mode === 'replace') {
-      await replaceAllReadings(incoming);
+      await replaceAll(incoming);
       await saveSettings(pending.settings);
     } else {
-      await putReadings(incoming);
+      await mergeAll(incoming, []);
     }
     setMsg(`Imported ${incoming.length} readings (${mode}).`);
```


- [ ] **Step 4: Check**

Run: `npx tsc --noEmit` and then `npx vitest run src`
Expected: no type errors, all tests pass.

- [ ] **Step 5: Commit**

```bash
git add -- src/data/db.test.ts src/data/db.ts src/data/hooks.ts src/ui/SettingsView.tsx
git commit -m "feat(data): store AC sessions and convert old on/off times"
```

## Task 4: Backups with sessions

Exports version 2, still imports version 1.

**Files:**
- Modify: `src/App.tsx`
- Modify: `src/data/backup.test.ts`
- Modify: `src/data/backup.ts`
- Modify: `src/ui/SettingsView.tsx`

- [ ] **Step 1: Write the failing tests**

Change `src/data/backup.test.ts`:

```diff
@@ -1,5 +1,5 @@
 import { describe, expect, it } from 'vitest';
 import { fromBackup, needsBackupReminder, parseBackup, toBackup } from './backup';
-import { DEFAULT_SETTINGS, type Reading } from '../domain/types';
+import { DEFAULT_SETTINGS, type AcSession, type Reading } from '../domain/types';
 
 const reading: Reading = {
@@ -8,9 +8,12 @@ const reading: Reading = {
 };
 
+const session: AcSession = { id: 's', startAt: '2026-12-03T14:00:00.000Z', endAt: '2026-12-03T22:00:00.000Z', setpoint: 23, outdoorAvg: 27 };
+
 describe('backup', () => {
   it('round-trips readings including the photo blob', async () => {
-    const file = await toBackup([reading], DEFAULT_SETTINGS, new Date('2026-12-04T10:00:00Z'));
+    const file = await toBackup([reading], [session], DEFAULT_SETTINGS, new Date('2026-12-04T10:00:00Z'));
     const parsed = parseBackup(JSON.stringify(file));
-    const [r] = fromBackup(parsed);
+    const { readings: [r], sessions } = fromBackup(parsed);
+    expect(sessions).toEqual([session]);
     expect(r).toMatchObject({ id: 'a', kWh: 5.688, acSetpoint: 24, note: 'hi' });
     expect(r.photoThumb?.type).toBe('image/jpeg');
@@ -22,6 +25,22 @@ describe('backup', () => {
     expect(() => parseBackup('nope')).toThrow('Not a JSON file');
     expect(() => parseBackup('{"app":"other"}')).toThrow('Not an AC Meter Log backup');
-    expect(() => parseBackup('{"app":"dorm-ac-tracker","version":2,"readings":[]}')).toThrow('Unsupported backup version 2');
+    expect(() => parseBackup('{"app":"dorm-ac-tracker","version":3,"readings":[]}')).toThrow('Unsupported backup version 3');
     expect(() => parseBackup('{"app":"dorm-ac-tracker","version":1,"readings":[{"id":1}]}')).toThrow('Reading #1 is invalid');
+    expect(() => parseBackup('{"app":"dorm-ac-tracker","version":2,"readings":[]}')).toThrow('no AC sessions list');
+    const bad = { app: 'dorm-ac-tracker', version: 2, readings: [], sessions: [{ ...session, endAt: session.startAt }] };
+    expect(() => parseBackup(JSON.stringify(bad))).toThrow('AC session #1 is invalid');
+  });
+
+  it('turns on/off times in a version 1 file into sessions, but never in version 2', () => {
+    const at = (d: number, h: number) => new Date(2026, 11, d, h).toISOString();
+    const rows = [
+      { id: 'a', takenAt: at(3, 8), kWh: 5, photoThumb: null },
+      { id: 'b', takenAt: at(4, 8), kWh: 7, acSetpoint: 23, acFrom: '22:00', acUntil: '06:00', photoThumb: null },
+    ];
+    const file = { app: 'dorm-ac-tracker', exportedAt: at(4, 9), settings: DEFAULT_SETTINGS, readings: rows };
+    const v1 = fromBackup(parseBackup(JSON.stringify({ ...file, version: 1 })));
+    expect(v1.readings).toHaveLength(2);
+    expect(v1.sessions).toEqual([{ id: 'legacy-b-2026-12-03', startAt: at(3, 22), endAt: at(4, 6), setpoint: 23, outdoorAvg: null }]);
+    expect(fromBackup(parseBackup(JSON.stringify({ ...file, version: 2, sessions: [] }))).sessions).toEqual([]);
   });
 
```


- [ ] **Step 2: Run them and see them fail**

Run: `npx vitest run src/data/backup.test.ts`
Expected: FAIL on the version 2 and conversion tests.

- [ ] **Step 3: Implement**

Change `src/App.tsx`:

```diff
@@ -1,4 +1,4 @@
 import { useEffect, useMemo, useState } from 'react';
-import { useReadings, useSettings } from './data/hooks';
+import { useReadings, useSessions, useSettings } from './data/hooks';
 import { fillMissingTemps } from './data/weatherSync';
 import { needsBackupReminder } from './data/backup';
@@ -13,4 +13,5 @@ import { AddReading } from './ui/add/AddReading';
 export default function App() {
   const readings = useReadings();
+  const sessions = useSessions();
   const settings = useSettings();
   const [tab, setTab] = useState<Tab>('calendar');
@@ -29,5 +30,5 @@ export default function App() {
   }, [missingTemps, lat, lon]);
 
-  if (!readings || !settings) {
+  if (!readings || !sessions || !settings) {
     return <div className="app"><p className="muted">Loading…</p></div>;
   }
@@ -62,5 +63,5 @@ export default function App() {
       )}
       {tab === 'findings' && <FindingsView periods={periods} settings={settings} />}
-      {tab === 'settings' && <SettingsView readings={readings} settings={settings} />}
+      {tab === 'settings' && <SettingsView readings={readings} sessions={sessions} settings={settings} />}
       <TabBar tab={tab} onChange={go} />
     </div>
```

Change `src/data/backup.ts`:

```diff
@@ -1,3 +1,4 @@
-import type { Reading, Settings } from '../domain/types';
+import { legacySessions } from '../domain/legacySessions';
+import type { AcSession, Reading, Settings } from '../domain/types';
 
 export const BACKUP_APP = 'dorm-ac-tracker';
@@ -7,8 +8,9 @@ type SerializedReading = Omit<Reading, 'photoThumb'> & { photoThumb: string | nu
 export interface BackupFile {
   app: typeof BACKUP_APP;
-  version: 1;
+  version: 1 | 2;
   exportedAt: string;
   settings: Settings;
   readings: SerializedReading[];
+  sessions?: AcSession[]; // version 2 only; version 1 kept on/off times on the readings
 }
 
@@ -32,10 +34,11 @@ export function dataUrlToBlob(url: string): Blob {
 }
 
-export async function toBackup(readings: Reading[], settings: Settings, now = new Date()): Promise<BackupFile> {
+export async function toBackup(readings: Reading[], sessions: AcSession[], settings: Settings, now = new Date()): Promise<BackupFile> {
   return {
     app: BACKUP_APP,
-    version: 1,
+    version: 2,
     exportedAt: now.toISOString(),
     settings,
+    sessions,
     readings: await Promise.all(
       readings.map(async (r) => ({ ...r, photoThumb: r.photoThumb ? await blobToDataUrl(r.photoThumb) : null })),
@@ -53,5 +56,5 @@ export function parseBackup(json: string): BackupFile {
   const f = raw as Partial<BackupFile> | null;
   if (!f || f.app !== BACKUP_APP) throw new Error('Not an AC Meter Log backup');
-  if (f.version !== 1) throw new Error(`Unsupported backup version ${String(f.version)}`);
+  if (f.version !== 1 && f.version !== 2) throw new Error(`Unsupported backup version ${String(f.version)}`);
   if (!Array.isArray(f.readings)) throw new Error('Backup has no readings list');
   f.readings.forEach((r, i) => {
@@ -60,9 +63,17 @@ export function parseBackup(json: string): BackupFile {
     }
   });
+  if (f.version === 2) {
+    if (!Array.isArray(f.sessions)) throw new Error('Backup has no AC sessions list');
+    f.sessions.forEach((s, i) => {
+      const start = Date.parse(s?.startAt);
+      const ok = typeof s?.id === 'string' && !Number.isNaN(start) && (s.endAt === null || Date.parse(s.endAt) > start);
+      if (!ok) throw new Error(`AC session #${i + 1} is invalid`);
+    });
+  }
   return f as BackupFile;
 }
 
-export function fromBackup(f: BackupFile): Reading[] {
-  return f.readings.map((r): Reading => ({
+export function fromBackup(f: BackupFile): { readings: Reading[]; sessions: AcSession[] } {
+  const readings = f.readings.map((r): Reading => ({
     acSetpoint: null,
     outdoorAvg: null,
@@ -73,4 +84,15 @@ export function fromBackup(f: BackupFile): Reading[] {
     photoThumb: r.photoThumb ? dataUrlToBlob(r.photoThumb) : null,
   }));
+  const sessions =
+    f.version === 1
+      ? legacySessions(readings)
+      : (f.sessions ?? []).map((s): AcSession => ({
+          id: s.id,
+          startAt: s.startAt,
+          endAt: s.endAt,
+          setpoint: s.setpoint ?? null,
+          outdoorAvg: s.outdoorAvg ?? null,
+        }));
+  return { readings, sessions };
 }
 
```

Change `src/ui/SettingsView.tsx`:

```diff
@@ -4,7 +4,7 @@ import { fromBackup, parseBackup, toBackup, type BackupFile } from '../data/back
 import { geocode } from '../data/weather';
 import { dateKey } from '../domain/dates';
-import { DEFAULT_SETTINGS, type GeoLocation, type Reading, type Settings } from '../domain/types';
+import { DEFAULT_SETTINGS, type AcSession, type GeoLocation, type Reading, type Settings } from '../domain/types';
 
-export function SettingsView({ readings, settings }: { readings: Reading[]; settings: Settings }) {
+export function SettingsView({ readings, sessions, settings }: { readings: Reading[]; sessions: AcSession[]; settings: Settings }) {
   const [price, setPrice] = useState(settings.pricePerKWh ? String(settings.pricePerKWh) : '');
   const [currency, setCurrency] = useState(settings.currency);
@@ -54,5 +54,5 @@ export function SettingsView({ readings, settings }: { readings: Reading[]; sett
 
   const exportData = async () => {
-    const file = await toBackup(readings, settings);
+    const file = await toBackup(readings, sessions, settings);
     const url = URL.createObjectURL(new Blob([JSON.stringify(file)], { type: 'application/json' }));
     const a = document.createElement('a');
@@ -78,11 +78,13 @@ export function SettingsView({ readings, settings }: { readings: Reading[]; sett
     if (!pending) return;
     const incoming = fromBackup(pending);
+    let skipped = 0;
     if (mode === 'replace') {
-      await replaceAll(incoming);
+      await replaceAll(incoming.readings, incoming.sessions);
       await saveSettings(pending.settings);
     } else {
-      await mergeAll(incoming, []);
+      skipped = await mergeAll(incoming.readings, incoming.sessions);
     }
-    setMsg(`Imported ${incoming.length} readings (${mode}).`);
+    const note = skipped ? ` Skipped ${skipped} AC session${skipped === 1 ? '' : 's'} that overlapped yours.` : '';
+    setMsg(`Imported ${incoming.readings.length} readings and ${incoming.sessions.length - skipped} AC sessions (${mode}).${note}`);
     setPending(null);
   };
```


- [ ] **Step 4: Check**

Run: `npx tsc --noEmit` and then `npx vitest run src`
Expected: no type errors, all tests pass.

- [ ] **Step 5: Commit**

```bash
git add -- src/App.tsx src/data/backup.test.ts src/data/backup.ts src/ui/SettingsView.tsx
git commit -m "feat(data): include AC sessions in backups"
```

## Task 5: Outdoor temperature for AC hours

Fills each ended session's temperature, and adds the forecast used by the estimate card. `useNow` re-renders the app every 30 s, so a planned off time takes effect without a reload.

**Files:**
- Modify: `src/App.tsx`
- Modify: `src/data/weather.test.ts`
- Modify: `src/data/weather.ts`
- Modify: `src/data/weatherSync.test.ts`
- Modify: `src/data/weatherSync.ts`
- Create: `src/ui/useNow.ts`

- [ ] **Step 1: Write the failing tests**

Change `src/data/weather.test.ts`:

```diff
@@ -1,4 +1,4 @@
 import { describe, expect, it } from 'vitest';
-import { buildWeatherUrl, fetchPeriodTemps, geocode, summarizeHourly } from './weather';
+import { buildWeatherUrl, fetchPeriodTemps, forecastAvg, geocode, summarizeHourly, wholeHours } from './weather';
 
 const loc = { lat: 14.5995, lon: 120.9842, label: 'Test City' };
@@ -33,4 +33,43 @@ describe('buildWeatherUrl', () => {
 });
 
+describe('wholeHours', () => {
+  it('rounds the start down and the end up', () => {
+    const t = (h: number, m: number) => new Date(2026, 11, 3, h, m).getTime();
+    expect(wholeHours(t(13, 10), t(13, 50))).toEqual([local(2026, 12, 3, 13), local(2026, 12, 3, 14)]);
+    expect(wholeHours(t(13, 0), t(15, 0))).toEqual([local(2026, 12, 3, 13), local(2026, 12, 3, 15)]);
+    expect(wholeHours(t(22, 0), t(23, 30))[1]).toBe(local(2026, 12, 4, 0));
+  });
+});
+
+describe('forecastAvg', () => {
+  const body = { hourly: { time: ['2026-12-03T22:00', '2026-12-03T23:00', '2026-12-04T00:00'], temperature_2m: [28, 27, 26] } };
+  const start = new Date(2026, 11, 3, 22).getTime();
+  const counting = (ok = true) => {
+    const calls: string[] = [];
+    const fn = (async (url: string) => {
+      calls.push(url);
+      return { ok, status: ok ? 200 : 500, json: async () => body };
+    }) as unknown as typeof fetch;
+    return { fn, calls };
+  };
+
+  it('averages the planned hours and reuses the forecast for an hour', async () => {
+    const { fn, calls } = counting();
+    const here = { lat: 1, lon: 1, label: '' };
+    expect(await forecastAvg(here, start, 2, fn, start)).toBe(27);
+    expect(await forecastAvg(here, start, 1, fn, start + 1000)).toBe(27.5);
+    expect(calls).toHaveLength(1);
+    expect(calls[0]).toContain('forecast_days=3');
+    await forecastAvg(here, start, 1, fn, start + 3_600_000);
+    expect(calls).toHaveLength(2);
+  });
+
+  it('is null on errors and beyond the forecast', async () => {
+    const here = { lat: 2, lon: 2, label: '' };
+    expect(await forecastAvg(here, start, 2, counting(false).fn, start)).toBeNull();
+    expect(await forecastAvg(here, start + 10 * 86_400_000, 2, counting().fn, start)).toBeNull();
+  });
+});
+
 describe('fetchers', () => {
   const fakeFetch = (body: unknown, ok = true) =>
```

Change `src/data/weatherSync.test.ts`:

```diff
@@ -2,5 +2,6 @@ import 'fake-indexeddb/auto';
 import { beforeEach, describe, expect, it, vi } from 'vitest';
 
-vi.mock('./weather', () => ({
+vi.mock('./weather', async (original) => ({
+  ...(await original<typeof import('./weather')>()),
   fetchPeriodTemps: vi.fn(async () => {
     await new Promise((r) => setTimeout(r, 5));
@@ -9,5 +10,5 @@ vi.mock('./weather', () => ({
 }));
 
-import { db, listReadings, newId, saveReading, saveSettings } from './db';
+import { db, listReadings, listSessions, newId, saveReading, saveSession, saveSettings } from './db';
 import { fetchPeriodTemps } from './weather';
 import { fillMissingTemps } from './weatherSync';
@@ -21,4 +22,5 @@ beforeEach(async () => {
   await db.readings.clear();
   await db.settings.clear();
+  await db.sessions.clear();
   vi.mocked(fetchPeriodTemps).mockClear();
 });
@@ -33,3 +35,16 @@ describe('fillMissingTemps', () => {
     expect(rs.slice(1).every((r) => r.outdoorAvg === 25)).toBe(true);
   });
+
+  it('fills ended sessions and leaves running ones alone', async () => {
+    await saveSettings({ location: { lat: 14.6, lon: 121, label: 'Test' } });
+    const hour = 3_600_000;
+    const iso = (t: number) => new Date(t).toISOString();
+    const base = { setpoint: 23, outdoorAvg: null };
+    await saveSession({ id: 'nap', startAt: iso(Date.now() - 9 * hour), endAt: iso(Date.now() - 8.5 * hour), ...base });
+    await saveSession({ id: 'planned', startAt: iso(Date.now() - 2 * hour), endAt: iso(Date.now() + hour), ...base });
+    await fillMissingTemps();
+    expect((await listSessions()).map((s) => [s.id, s.outdoorAvg])).toEqual([['nap', 25], ['planned', null]]);
+    const [, from, to] = vi.mocked(fetchPeriodTemps).mock.calls[0];
+    expect(Date.parse(to) - Date.parse(from)).toBeGreaterThanOrEqual(hour);
+  });
 });
```


- [ ] **Step 2: Run them and see them fail**

Run: `npx vitest run src/data/weather.test.ts src/data/weatherSync.test.ts`
Expected: FAIL, because `wholeHours` and `forecastAvg` are not exported.

- [ ] **Step 3: Implement**

Change `src/App.tsx`:

```diff
@@ -5,4 +5,5 @@ import { needsBackupReminder } from './data/backup';
 import { buildPeriods } from './domain/periods';
 import type { Reading } from './domain/types';
+import { useNow } from './ui/useNow';
 import { TabBar, type Tab } from './ui/TabBar';
 import { CalendarView } from './ui/CalendarView';
@@ -20,5 +21,8 @@ export default function App() {
   const periods = useMemo(() => buildPeriods(readings ?? []), [readings]);
 
-  const missingTemps = readings?.filter((r) => r.outdoorAvg === null).length ?? 0;
+  const now = useNow();
+  const missingTemps =
+    (readings?.filter((r) => r.outdoorAvg === null).length ?? 0) +
+    (sessions?.filter((s) => s.outdoorAvg === null && s.endAt !== null && Date.parse(s.endAt) <= now).length ?? 0);
   const lat = settings?.location?.lat;
   const lon = settings?.location?.lon;
```

Change `src/data/weather.ts`:

```diff
@@ -7,6 +7,12 @@ export interface TempSummary {
 }
 
+interface Hourly {
+  times: string[];
+  temps: (number | null)[];
+}
+
 type Fetch = typeof fetch;
-const DAY_MS = 86_400_000;
+const HOUR_MS = 3_600_000;
+const DAY_MS = 24 * HOUR_MS;
 
 /** times are Open-Meteo local times ("YYYY-MM-DDTHH:mm", timezone=auto); they are parsed as
@@ -39,4 +45,11 @@ export function buildWeatherUrl(loc: GeoLocation, startISO: string, endISO: stri
 }
 
+async function fetchHourly(url: string, fetchFn: Fetch): Promise<Hourly | null> {
+  const res = await fetchFn(url);
+  if (!res.ok) throw new Error(`Open-Meteo ${res.status}`);
+  const body = (await res.json()) as { hourly?: { time: string[]; temperature_2m: (number | null)[] } };
+  return body.hourly ? { times: body.hourly.time, temps: body.hourly.temperature_2m } : null;
+}
+
 export async function fetchPeriodTemps(
   loc: GeoLocation,
@@ -46,9 +59,41 @@ export async function fetchPeriodTemps(
   now = new Date(),
 ): Promise<TempSummary | null> {
-  const res = await fetchFn(buildWeatherUrl(loc, startISO, endISO, now));
-  if (!res.ok) throw new Error(`Open-Meteo ${res.status}`);
-  const body = (await res.json()) as { hourly?: { time: string[]; temperature_2m: (number | null)[] } };
-  if (!body.hourly) return null;
-  return summarizeHourly(body.hourly.time, body.hourly.temperature_2m, startISO, endISO);
+  const h = await fetchHourly(buildWeatherUrl(loc, startISO, endISO, now), fetchFn);
+  return h && summarizeHourly(h.times, h.temps, startISO, endISO);
+}
+
+/** Widens a time range to whole hours, so even a 40-minute nap contains hourly values. */
+export function wholeHours(startMs: number, endMs: number): [string, string] {
+  const from = new Date(startMs);
+  from.setMinutes(0, 0, 0);
+  const to = new Date(endMs);
+  if (to.getMinutes() || to.getSeconds() || to.getMilliseconds()) to.setHours(to.getHours() + 1, 0, 0, 0);
+  return [from.toISOString(), to.toISOString()];
+}
+
+let forecast: { key: string; at: number; hourly: Hourly } | null = null;
+
+/** Average forecast temperature from `startMs` for `hours`. The forecast is kept for one hour.
+ *  Null when offline, on errors, or beyond the forecast. */
+export async function forecastAvg(loc: GeoLocation, startMs: number, hours: number, fetchFn: Fetch = fetch, now = Date.now()): Promise<number | null> {
+  const key = `${loc.lat.toFixed(4)},${loc.lon.toFixed(4)}`;
+  try {
+    if (!forecast || forecast.key !== key || now - forecast.at >= HOUR_MS) {
+      const params = new URLSearchParams({
+        latitude: loc.lat.toFixed(4),
+        longitude: loc.lon.toFixed(4),
+        hourly: 'temperature_2m',
+        timezone: 'auto',
+        forecast_days: '3',
+      });
+      const hourly = await fetchHourly(`https://api.open-meteo.com/v1/forecast?${params}`, fetchFn);
+      if (!hourly) return null;
+      forecast = { key, at: now, hourly };
+    }
+  } catch {
+    return null; // the caller falls back to recent nights
+  }
+  const [from, to] = wholeHours(startMs, startMs + hours * HOUR_MS);
+  return summarizeHourly(forecast.hourly.times, forecast.hourly.temps, from, to)?.avg ?? null;
 }
 
```

Change `src/data/weatherSync.ts`:

```diff
@@ -1,4 +1,4 @@
-import { db, getSettings, listReadings } from './db';
-import { fetchPeriodTemps } from './weather';
+import { db, getSettings, listReadings, listSessions } from './db';
+import { fetchPeriodTemps, wholeHours } from './weather';
 
 async function fillOnce(): Promise<number> {
@@ -21,4 +21,20 @@ async function fillOnce(): Promise<number> {
     }
   }
+  for (const s of await listSessions()) {
+    if (s.outdoorAvg !== null || s.endAt === null || Date.parse(s.endAt) > Date.now()) continue;
+    try {
+      const [from, to] = wholeHours(Date.parse(s.startAt), Date.parse(s.endAt));
+      const t = await fetchPeriodTemps(settings.location, from, to);
+      if (!t) continue;
+      // Skip the write if the times were edited while the request was running.
+      filled += await db.sessions
+        .where('id')
+        .equals(s.id)
+        .and((x) => x.startAt === s.startAt && x.endAt === s.endAt)
+        .modify({ outdoorAvg: t.avg });
+    } catch {
+      // offline or API error: retry on next call
+    }
+  }
   return filled;
 }
@@ -27,6 +43,6 @@ let inFlight: Promise<number> | null = null;
 let rerun = false;
 
-/** Fills outdoor temps for readings that close a period and don't have them yet.
- *  Failures are swallowed; the next call retries. Returns how many readings were filled.
+/** Fills outdoor temps for readings that close a period and for ended AC sessions that don't have them yet.
+ *  Failures are swallowed; the next call retries. Returns how many rows were filled.
  *  Concurrent calls are coalesced into the running sync with at most one follow-up pass. */
 export function fillMissingTemps(): Promise<number> {
```

Create `src/ui/useNow.ts`:

```ts
import { useEffect, useState } from 'react';

/** Current time in ms, refreshed every 30 s and whenever the app comes back to the front. */
export function useNow(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const tick = () => setNow(Date.now());
    const t = setInterval(tick, 30_000);
    document.addEventListener('visibilitychange', tick);
    return () => {
      clearInterval(t);
      document.removeEventListener('visibilitychange', tick);
    };
  }, []);
  return now;
}
```


- [ ] **Step 4: Check**

Run: `npx tsc --noEmit` and then `npx vitest run src`
Expected: no type errors, all tests pass.

- [ ] **Step 5: Commit**

```bash
git add -- src/App.tsx src/data/weather.test.ts src/data/weather.ts src/data/weatherSync.test.ts src/data/weatherSync.ts src/ui/useNow.ts
git commit -m "feat(data): outdoor temperature for AC hours and tonight's forecast"
```

## Task 6: Usable observations

Joins periods and sessions, and records why a period was left out.

**Files:**
- Create: `src/domain/observations.test.ts`
- Create: `src/domain/observations.ts`

- [ ] **Step 1: Write the failing tests**

Create `src/domain/observations.test.ts`:

```ts
import { describe, expect, it } from 'vitest';
import { buildObservations, describeExclusions } from './observations';
import { buildPeriods } from './periods';
import type { AcSession, Reading } from './types';

const at = (d: number, h: number, min = 0) => new Date(2026, 11, d, h, min).toISOString();
let n = 0;
const S = (startAt: string, endAt: string | null, setpoint: number | null = 23, outdoorAvg: number | null = null): AcSession => ({
  id: `s${++n}`, startAt, endAt, setpoint, outdoorAvg,
});
const R = (id: string, takenAt: string, kWh: number, isReset = false): Reading => ({
  id, takenAt, kWh, acSetpoint: null, outdoorAvg: null, outdoorMax: null, photoThumb: null, note: '', isReset,
});
const run = (rs: Reading[], ss: AcSession[]) => buildObservations(buildPeriods(rs), ss);
const oneNight = [R('a', at(3, 8), 5), R('b', at(4, 8), 8)];

describe('buildObservations', () => {
  it('describes a single night', () => {
    const { observations, excluded } = run(oneNight, [S(at(3, 22), at(4, 6), 23, 27)]);
    expect(excluded).toEqual([]);
    expect(observations).toEqual([
      { periodId: 'b', nightDate: '2026-12-03', nights: 1, kWh: 3, hours: 8, starts: 1, setpoint: 23, outdoor: 27 },
    ]);
  });

  it('adds a nap to the night and weights temperature by hours', () => {
    const [o] = run(oneNight, [S(at(3, 13), at(3, 15), 23, 32), S(at(3, 22), at(4, 4), 23, 28)]).observations;
    expect(o).toMatchObject({ hours: 8, starts: 2, outdoor: 29 });
  });

  it('splits a session at a photo taken while the AC is on and counts its start once', () => {
    const rs = [R('a', at(3, 8), 5), R('b', at(4, 5), 8), R('c', at(5, 8), 11)];
    const { observations } = run(rs, [S(at(3, 22), at(4, 7)), S(at(4, 22), at(5, 6))]);
    expect(observations.map((o) => [o.hours, o.starts])).toEqual([[7, 1], [10, 1]]);
  });

  it('uses a multi-night gap only when every night has a session', () => {
    const rs = [R('a', at(1, 8), 5), R('b', at(3, 8), 11)];
    const first = S(at(1, 22), at(2, 6));
    expect(run(rs, [first]).excluded).toEqual([{ periodId: 'b', reason: 'times' }]);
    expect(run(rs, [first, S(at(2, 22), at(3, 6))]).observations[0]).toMatchObject({ nights: 2, hours: 16, starts: 2 });
  });

  it('gives each exclusion reason', () => {
    const reason = (rs: Reading[], ss: AcSession[]) => run(rs, ss).excluded[0]?.reason;
    expect(reason([R('a', at(3, 8), 5), R('b', at(4, 8), 1, true)], [S(at(3, 22), at(4, 6))])).toBe('reset');
    expect(reason(oneNight, [])).toBe('times');
    expect(reason([R('a', at(3, 8), 5), R('b', at(4, 20), 8)], [S(at(3, 22), null)])).toBe('unfinished');
    expect(reason(oneNight, [S(at(3, 13), at(3, 15), 25), S(at(3, 22), at(4, 6), 23)])).toBe('setting');
    expect(reason(oneNight, [S(at(3, 22), at(4, 6), null)])).toBe('setting');
  });

  it('leaves the temperature out when any session lacks one', () => {
    expect(run(oneNight, [S(at(3, 13), at(3, 15), 23, 32), S(at(3, 22), at(4, 4))]).observations[0].outdoor).toBeNull();
  });
});

describe('describeExclusions', () => {
  it('counts readings by reason', () => {
    expect(describeExclusions([])).toBeNull();
    expect(describeExclusions([{ periodId: 'a', reason: 'reset' }, { periodId: 'b', reason: 'times' }])).toBe(
      '2 readings left out: 1 without AC times, 1 meter reset',
    );
    expect(describeExclusions([{ periodId: 'a', reason: 'setting' }])).toBe('1 reading left out: 1 with no or mixed AC settings');
  });
});
```


- [ ] **Step 2: Run them and see them fail**

Run: `npx vitest run src/domain/observations.test.ts`
Expected: FAIL, because `./observations` does not exist.

- [ ] **Step 3: Implement**

Create `src/domain/observations.ts`:

```ts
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

export type ExclusionReason = 'reset' | 'times' | 'unfinished' | 'setting';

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
    const settings = new Set(inside.map((s) => s.setpoint));
    const [setpoint] = settings;
    const reason: ExclusionReason | null = p.reset
      ? 'reset'
      : missingNights(p.start.takenAt, p.end.takenAt, sessions).length
        ? 'times'
        : inside.some((s) => isForgotten(s, to))
          ? 'unfinished'
          : settings.size !== 1 || setpoint === null
            ? 'setting'
            : null;
    if (reason || setpoint === null) {
      excluded.push({ periodId: p.id, reason: reason ?? 'setting' });
      continue;
    }
    const parts = inside.map((s) => ({ hours: overlapHours(s, from, to), temp: s.outdoorAvg }));
    const hours = parts.reduce((a, x) => a + x.hours, 0);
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
```


- [ ] **Step 4: Check**

Run: `npx tsc --noEmit` and then `npx vitest run src`
Expected: no type errors, all tests pass.

- [ ] **Step 5: Commit**

```bash
git add -- src/domain/observations.test.ts src/domain/observations.ts
git commit -m "feat(domain): periods with fully known AC use"
```

## Task 7: Usage model

Fits kWh against starts, hours and heat. Each level is kept only if it predicts held-out nights at least 5% better.

**Files:**
- Create: `src/domain/model.test.ts`
- Create: `src/domain/model.ts`

- [ ] **Step 1: Write the failing tests**

Create `src/domain/model.test.ts`:

```ts
import { describe, expect, it } from 'vitest';
import { buildModel, chooseModel, estimate, referenceSetting } from './model';
import type { Observation } from './observations';

let n = 0;
const O = (o: Partial<Observation> & { kWh: number; hours: number }): Observation => ({
  periodId: `p${++n}`, nightDate: `2026-12-${String((n % 28) + 1).padStart(2, '0')}`, nights: 1, starts: 1, setpoint: 23, outdoor: null, ...o,
});
// Small fixed wobble, so fits are never exact and the levels have to earn their place.
const WOBBLE = [0.03, -0.04, 0.02, -0.01, 0.04, -0.03, 0.01, -0.02, 0.03, -0.03, 0.02, -0.02];
const HOURS = [5, 9, 6, 8, 7, 10, 5.5, 8.5, 6.5, 9.5, 7.5, 6];
const TEMPS = [26, 28, 29, 25.5, 27, 26.5, 28.5, 25, 27.5, 29.5, 26, 28];
const nightsOf = (count: number, f: (i: number) => Partial<Observation> & { kWh: number; hours: number }) =>
  Array.from({ length: count }, (_, i) => O(f(i)));

describe('average level', () => {
  it('needs 3 observations at the setting', () => {
    const two = nightsOf(2, () => ({ kWh: 3, hours: 8 }));
    expect(buildModel(two, 23)).toBeNull();
    expect(buildModel([...two, O({ kWh: 3, hours: 8, setpoint: 25 })], 23)).toBeNull();
  });

  it('is total kWh over total hours', () => {
    const m = buildModel([O({ kWh: 2, hours: 5 }), O({ kWh: 4, hours: 10 }), O({ kWh: 6, hours: 15, nights: 2, starts: 2 })], 23)!;
    expect(m).toMatchObject({ hasStart: false, heat: false, count: 3, nights: 4 });
    expect(m.perHour).toBeCloseTo(0.4);
  });

  it('is null when nothing was used', () => {
    expect(buildModel(nightsOf(4, () => ({ kWh: 0, hours: 8 })), 23)).toBeNull();
  });
});

describe('start + hours level', () => {
  const make = (count: number, hours = HOURS) => nightsOf(count, (i) => ({ hours: hours[i], kWh: 0.8 + 0.3 * hours[i] + WOBBLE[i] }));

  it('recovers a known start cost and hourly cost', () => {
    const m = buildModel(make(12), 23)!;
    expect(m.hasStart).toBe(true);
    expect(Math.abs(m.start - 0.8)).toBeLessThan(0.15);
    expect(Math.abs(m.perHour - 0.3)).toBeLessThan(0.02);
  });

  it('needs 6 observations', () => {
    expect(buildModel(make(5), 23)!.hasStart).toBe(false);
    expect(buildModel(make(6), 23)!.hasStart).toBe(true);
  });

  it('needs hours that vary by 2', () => {
    const narrow = (w: number) => make(6, [6, 6 + w, 6 + w / 2, 6, 6 + w, 6 + w / 2]);
    expect(buildModel(narrow(1.9), 23)!.hasStart).toBe(false);
    expect(buildModel(narrow(2), 23)!.hasStart).toBe(true);
  });

  it('is not used for a negative start cost', () => {
    const obs = nightsOf(12, (i) => ({ hours: HOURS[i], kWh: -0.8 + 0.5 * HOURS[i] + WOBBLE[i] }));
    expect(buildModel(obs, 23)!.hasStart).toBe(false);
  });

  it('is not used when only noise separates the nights', () => {
    const noise = [0.5, -0.4, -0.5, 0.4, 0.3, -0.5, -0.3, 0.5, 0.4, -0.2, -0.4, 0.2];
    const m = buildModel(nightsOf(12, (i) => ({ hours: HOURS[i], kWh: 0.4 * HOURS[i] + noise[i], outdoor: TEMPS[i] })), 23)!;
    expect(m).toMatchObject({ hasStart: false, heat: false });
  });
});

describe('heat level', () => {
  const make = (count: number, temps: (number | null)[] = TEMPS) =>
    nightsOf(count, (i) => ({
      hours: HOURS[i], outdoor: temps[i], kWh: 0.8 + 0.3 * HOURS[i] + 0.04 * HOURS[i] * ((temps[i] ?? 27) - 27) + WOBBLE[i],
    }));

  it('recovers a known heat effect, and a start cost the weather was hiding', () => {
    const m = buildModel(make(12), 23)!;
    expect(m).toMatchObject({ hasStart: true, heat: true });
    expect(Math.abs(m.perDegreeHour - 0.04)).toBeLessThan(0.005);
    expect(Math.abs(estimate({ model: m, shift: 0, rough: false }, 8, 29).kWh - 3.84)).toBeLessThan(0.1);
  });

  it('needs 10 observations with temperatures', () => {
    expect(buildModel(make(9), 23)!.heat).toBe(false);
    expect(buildModel(make(10), 23)!.heat).toBe(true);
    const m = buildModel(make(12, [null, null, null, ...TEMPS.slice(3)]), 23)!;
    expect(m.heat).toBe(false);
  });

  it('needs temperatures that vary by 2 degrees', () => {
    const scaled = (w: number) => TEMPS.map((t) => 27 + ((t - 25) / 4.5) * w);
    const strong = (temps: number[]) =>
      nightsOf(12, (i) => ({ hours: HOURS[i], outdoor: temps[i], kWh: 0.8 + 0.3 * HOURS[i] + 0.2 * HOURS[i] * (temps[i] - 28) }));
    expect(buildModel(strong(scaled(1.9)), 23)!.heat).toBe(false);
    expect(buildModel(strong(scaled(2)), 23)!.heat).toBe(true);
  });
});

describe('estimate', () => {
  it('gives a range from how far off past nights were', () => {
    const m = buildModel([O({ kWh: 2, hours: 8 }), O({ kWh: 3, hours: 8 }), O({ kWh: 4, hours: 8 })], 23)!;
    const e = estimate({ model: m, shift: 0, rough: false }, 8, null);
    expect(e.kWh).toBeCloseTo(3);
    // Predicted from the other two, the outer nights are 1.5 kWh off.
    expect(e.range![0]).toBeCloseTo(1.5);
    expect(e.range![1]).toBeCloseTo(4.5);
    expect(e.warnings).toEqual([]);
  });

  it('never goes below zero', () => {
    const m = buildModel([O({ kWh: 0.1, hours: 8 }), O({ kWh: 0.1, hours: 8 }), O({ kWh: 6, hours: 8 })], 23)!;
    expect(estimate({ model: m, shift: 0, rough: false }, 8, null).range![0]).toBe(0);
  });

  it('warns outside the logged hours and temperatures', () => {
    const obs = nightsOf(12, (i) => ({ hours: HOURS[i], outdoor: TEMPS[i], kWh: 0.8 + 0.3 * HOURS[i] + 0.04 * HOURS[i] * (TEMPS[i] - 27) + WOBBLE[i] }));
    const c = chooseModel(obs, 23)!;
    expect(estimate(c, 8, 27).warnings).toEqual([]);
    expect(estimate(c, 12, 27).warnings).toEqual(["You've logged 5 to 10 h at 23°C, so 12 h is a stretch."]);
    expect(estimate(c, 8, 33).warnings).toEqual(['Tonight is hotter than any night in your data.']);
    expect(estimate(c, 8, 20).warnings).toEqual(['Tonight is cooler than any night in your data.']);
  });
});

describe('settings with little data', () => {
  const heat = nightsOf(12, (i) => ({ hours: HOURS[i], outdoor: TEMPS[i], kWh: 0.8 + 0.3 * HOURS[i] + 0.04 * HOURS[i] * (TEMPS[i] - 27) + WOBBLE[i] }));

  it('guesses from the reference setting, up to 3 degrees away', () => {
    const c = chooseModel(heat, 25)!;
    expect(c).toMatchObject({ rough: true, shift: -2 });
    const warmer = estimate(c, 8, 27);
    expect(warmer.range).toBeNull();
    expect(warmer.kWh).toBeCloseTo(estimate(chooseModel(heat, 23)!, 8, 25).kWh);
    expect(warmer.kWh).toBeLessThan(estimate(chooseModel(heat, 23)!, 8, 27).kWh);
    expect(estimate(c, 8, null).kWh).toBeLessThan(estimate(chooseModel(heat, 23)!, 8, null).kWh);
    expect(chooseModel(heat, 26)).not.toBeNull();
    expect(chooseModel(heat, 26.5)).toBeNull();
  });

  it('gives no guess without a known heat effect', () => {
    expect(chooseModel(nightsOf(4, () => ({ kWh: 3, hours: 8 })), 25)).toBeNull();
  });

  it('uses the setting itself once it has 3 observations', () => {
    const own = nightsOf(3, () => ({ kWh: 2, hours: 8, setpoint: 25 }));
    expect(chooseModel([...heat, ...own], 25)).toMatchObject({ rough: false, shift: 0, model: { setpoint: 25 } });
  });
});

describe('referenceSetting', () => {
  it('is the most used setting, then the most recent', () => {
    expect(referenceSetting([])).toBeNull();
    const a = (setpoint: number, nightDate: string) => O({ kWh: 1, hours: 1, setpoint, nightDate });
    expect(referenceSetting([a(23, '2026-12-01'), a(23, '2026-12-02'), a(25, '2026-12-03')])).toBe(23);
    expect(referenceSetting([a(23, '2026-12-01'), a(25, '2026-12-03')])).toBe(25);
  });
});
```


- [ ] **Step 2: Run them and see them fail**

Run: `npx vitest run src/domain/model.test.ts`
Expected: FAIL, because `./model` does not exist.

- [ ] **Step 3: Implement**

Create `src/domain/model.ts`:

```ts
import type { Observation } from './observations';
import { mean } from './stats';

export const MIN_OBSERVATIONS = 3;
const START_MIN = 6;
const START_SPREAD_H = 2;
const HEAT_MIN = 10;
const HEAT_SPREAD_C = 2;
const BETTER = 0.95; // a higher level must cut the error by at least 5%
const ROUGH_MAX_C = 3; // how far from the reference setting a rough guess may go
const EPS = 1e-9;

interface Shape {
  start: boolean;
  heat: boolean;
}

interface Coeffs {
  start: number; // kWh per AC start
  perHour: number; // kWh per AC hour at the mean outdoor temperature
  perDegreeHour: number; // extra kWh per AC hour for each °C above that mean
  meanOutdoor: number | null;
}

export interface UsageModel extends Coeffs {
  setpoint: number;
  hasStart: boolean;
  heat: boolean;
  missPerHour: number; // 80% of past nights were predicted within this many kWh per hour
  count: number; // observations used
  nights: number;
  hoursRange: [number, number]; // per start
  outdoorRange: [number, number] | null;
}

export const hoursPerStart = (o: Observation): number => o.hours / Math.max(1, o.starts);
const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
const range = (xs: number[]): [number, number] => [Math.min(...xs), Math.max(...xs)];

/** Least squares by the normal equations; null when the columns don't pin down a unique answer. */
function leastSquares(rows: number[][], y: number[]): number[] | null {
  const k = rows[0].length;
  const a = Array.from({ length: k }, (_, i) => [
    ...Array.from({ length: k }, (_, j) => sum(rows.map((r) => r[i] * r[j]))),
    sum(rows.map((r, n) => r[i] * y[n])),
  ]);
  const diag = a.map((row, i) => row[i]);
  for (let i = 0; i < k; i++) {
    if (!(diag[i] > 0) || a[i][i] / diag[i] < EPS) return null;
    for (let r = 0; r < k; r++) {
      if (r === i) continue;
      const f = a[r][i] / a[i][i];
      for (let c = i; c <= k; c++) a[r][c] -= f * a[i][c];
    }
  }
  return a.map((row, i) => row[k] / row[i]);
}

function solve(shape: Shape, obs: Observation[]): Coeffs | null {
  const meanOutdoor = shape.heat ? mean(obs.map((o) => o.outdoor as number)) : null;
  if (!shape.start && !shape.heat) {
    return { start: 0, perHour: sum(obs.map((o) => o.kWh)) / sum(obs.map((o) => o.hours)), perDegreeHour: 0, meanOutdoor };
  }
  const rows = obs.map((o) => [
    o.hours,
    ...(shape.start ? [o.starts] : []),
    ...(meanOutdoor !== null ? [o.hours * ((o.outdoor as number) - meanOutdoor)] : []),
  ]);
  const x = leastSquares(rows, obs.map((o) => o.kWh));
  if (!x) return null;
  return { perHour: x[0], start: shape.start ? x[1] : 0, perDegreeHour: shape.heat ? x[x.length - 1] : 0, meanOutdoor };
}

/** The same fit, but only if it makes physical sense. */
function fit(shape: Shape, obs: Observation[]): Coeffs | null {
  const c = solve(shape, obs);
  if (!c || c.perHour <= EPS || c.start < -EPS || c.perDegreeHour < -EPS) return null;
  return { ...c, start: Math.max(0, c.start), perDegreeHour: Math.max(0, c.perDegreeHour) };
}

/** Usage in kWh. Without an outdoor temperature the mean is assumed. */
export function predict(c: Coeffs, starts: number, hours: number, outdoor: number | null): number {
  const heat = outdoor !== null && c.meanOutdoor !== null ? c.perDegreeHour * hours * (outdoor - c.meanOutdoor) : 0;
  return Math.max(0, c.start * starts + c.perHour * hours + heat);
}

/** How far off each observation is when predicted from all the others. */
function misses(shape: Shape, obs: Observation[]): number[] | null {
  const out: number[] = [];
  for (const o of obs) {
    const c = solve(shape, obs.filter((x) => x !== o));
    if (!c) return null;
    out.push(Math.abs(o.kWh - predict(c, o.starts, o.hours, o.outdoor)));
  }
  return out;
}

function better(candidate: Shape, current: Shape, obs: Observation[]): boolean {
  if (!fit(candidate, obs)) return false;
  const a = misses(candidate, obs);
  const b = misses(current, obs);
  if (!a || !b) return false;
  return sum(a) < sum(b) * BETTER - EPS; // same observations, so total hours cancel out
}

/** The best model the observations at one setting can support, or null with too few. */
export function buildModel(observations: Observation[], setpoint: number): UsageModel | null {
  let obs = observations.filter((o) => o.setpoint === setpoint);
  if (obs.length < MIN_OBSERVATIONS) return null;
  let shape: Shape = { start: false, heat: false };

  const tryStart = () => {
    const [h0, h1] = range(obs.map(hoursPerStart));
    const enough = obs.length >= START_MIN && h1 - h0 >= START_SPREAD_H - EPS;
    if (enough && better({ ...shape, start: true }, shape, obs)) shape = { ...shape, start: true };
  };
  tryStart();
  const withTemp = obs.filter((o) => o.outdoor !== null);
  if (withTemp.length >= HEAT_MIN) {
    const [t0, t1] = range(withTemp.map((o) => o.outdoor as number));
    if (t1 - t0 >= HEAT_SPREAD_C - EPS && better({ ...shape, heat: true }, shape, withTemp)) {
      shape = { ...shape, heat: true };
      obs = withTemp;
      if (!shape.start) tryStart(); // changing weather can hide the start cost until heat is accounted for
    }
  }

  const c = fit(shape, obs);
  const miss = misses(shape, obs);
  if (!c || !miss) return null;
  const perHour = miss.map((m, i) => m / obs[i].hours).sort((a, b) => a - b);
  return {
    ...c,
    setpoint,
    hasStart: shape.start,
    heat: shape.heat,
    missPerHour: perHour[Math.ceil(0.8 * perHour.length) - 1],
    count: obs.length,
    nights: sum(obs.map((o) => o.nights)),
    hoursRange: range(obs.map(hoursPerStart)),
    outdoorRange: shape.heat ? range(obs.map((o) => o.outdoor as number)) : null,
  };
}

/** The setting with the most observations; ties go to the most recently used. */
export function referenceSetting(observations: Observation[]): number | null {
  const groups = new Map<number, { count: number; last: string }>();
  for (const o of observations) {
    const g = groups.get(o.setpoint) ?? { count: 0, last: '' };
    groups.set(o.setpoint, { count: g.count + 1, last: o.nightDate > g.last ? o.nightDate : g.last });
  }
  const best = [...groups].sort((a, b) => b[1].count - a[1].count || (a[1].last < b[1].last ? 1 : -1))[0];
  return best ? best[0] : null;
}

export interface ModelChoice {
  model: UsageModel;
  shift: number; // °C added to the outdoor temperature; not 0 only for a rough guess
  rough: boolean;
}

/** The model to use for a setting: its own, or a rough guess from the reference setting, treating
 *  1°C on the thermostat like 1°C outdoors. Null when neither is possible. */
export function chooseModel(observations: Observation[], setpoint: number): ModelChoice | null {
  const own = buildModel(observations, setpoint);
  if (own) return { model: own, shift: 0, rough: false };
  const ref = referenceSetting(observations);
  if (ref === null || ref === setpoint || Math.abs(ref - setpoint) > ROUGH_MAX_C + EPS) return null;
  if (observations.filter((o) => o.setpoint === setpoint).length >= MIN_OBSERVATIONS) return null;
  const model = buildModel(observations, ref);
  return model?.heat ? { model, shift: ref - setpoint, rough: true } : null;
}

export interface Estimate {
  kWh: number;
  range: [number, number] | null; // null for a rough guess: its error can't be measured
  warnings: string[];
}

const hoursText = (h: number) => `${Math.round(h * 10) / 10}`;

/** Usage of one AC session of `hours`. */
export function estimate({ model, shift, rough }: ModelChoice, hours: number, outdoor: number | null): Estimate {
  const temp = outdoor ?? model.meanOutdoor;
  const kWh = predict(model, 1, hours, temp === null ? null : temp + shift);
  const warnings: string[] = [];
  const [h0, h1] = model.hoursRange;
  if (hours < h0 - 0.05 || hours > h1 + 0.05) {
    warnings.push(`You've logged ${hoursText(h0)} to ${hoursText(h1)} h at ${model.setpoint}°C, so ${hoursText(hours)} h is a stretch.`);
  }
  if (model.outdoorRange && temp !== null) {
    const [t0, t1] = model.outdoorRange;
    if (temp > t1 + 0.05) warnings.push('Tonight is hotter than any night in your data.');
    if (temp < t0 - 0.05) warnings.push('Tonight is cooler than any night in your data.');
  }
  const spread = model.missPerHour * hours;
  return { kWh, range: rough ? null : [Math.max(0, kWh - spread), kWh + spread], warnings };
}
```


- [ ] **Step 4: Check**

Run: `npx tsc --noEmit` and then `npx vitest run src`
Expected: no type errors, all tests pass.

- [ ] **Step 5: Commit**

```bash
git add -- src/domain/model.test.ts src/domain/model.ts
git commit -m "feat(domain): usage model and estimates"
```

## Task 8: Findings per AC hour

Adds the cost per hour finding and moves the setting and heat findings from kWh per night to kWh per AC hour.

**Files:**
- Modify: `src/App.tsx`
- Modify: `src/domain/findings.test.ts`
- Modify: `src/domain/findings.ts`
- Modify: `src/ui/FindingsView.tsx`

- [ ] **Step 1: Write the failing tests**

Change `src/domain/findings.test.ts`:

```diff
@@ -1,4 +1,5 @@
 import { describe, expect, it } from 'vitest';
-import { computeFindings, costFinding, extremes, heatEffect, setpointByHeat, setpointComparison, trend } from './findings';
+import { computeFindings, costFinding, extremes, heatEffect, hourCost, setpointByHeat, setpointComparison, trend } from './findings';
+import type { Observation } from './observations';
 import type { Period } from './periods';
 import type { Reading } from './types';
@@ -15,43 +16,77 @@ function P(o: { kWh: number; nights?: number; sp?: number | null; out?: number |
 }
 
+let k = 0;
+const O = (o: Partial<Observation> & { kWh: number }): Observation => ({
+  periodId: `o${++k}`, nightDate: '2026-12-03', nights: 1, hours: 10, starts: 1, setpoint: 23, outdoor: null, ...o,
+});
+const times = (count: number, o: Partial<Observation> & { kWh: number }) => Array.from({ length: count }, () => O(o));
+
+describe('hourCost', () => {
+  const free = { pricePerKWh: 0, currency: 'USD' };
+
+  it('is hidden until the usual setting has 3 observations', () => {
+    expect(hourCost(times(2, { kWh: 3 }), free)).toBeNull();
+  });
+
+  it('gives an average per hour at first', () => {
+    const f = hourCost(times(3, { kWh: 4, nights: 2 }), { pricePerKWh: 10, currency: 'USD' })!;
+    expect(f.text).toMatch(/^At 23°C the AC uses about 0\.40 kWh \(.*4\.00.*\) per hour\.$/);
+    expect(f.basis).toBe(6);
+    expect(f.chart).toBeUndefined(); // every night had the same hours
+  });
+
+  it('separates the start from the hours and draws single-start nights only', () => {
+    const obs = [5, 6, 7, 8, 9, 10].map((h) => O({ hours: h, kWh: 1 + 0.3 * h }));
+    const f = hourCost([...obs, O({ hours: 12, starts: 2, kWh: 5.6 })], free)!;
+    expect(f.text).toBe('At 23°C, each extra hour adds about 0.30 kWh. Starting the AC adds about 1.00 kWh.');
+    expect(f.chart).toMatchObject({ kind: 'scatter', xLabel: 'AC hours' });
+    expect(f.chart?.kind === 'scatter' && f.chart.points).toHaveLength(6);
+  });
+});
+
 describe('setpointComparison', () => {
-  it('is hidden until two setpoints each have 3 nights', () => {
-    expect(setpointComparison([P({ kWh: 2, sp: 24 }), P({ kWh: 3, sp: 22 })])).toBeNull();
+  it('is hidden until two settings each have 3 observations', () => {
+    expect(setpointComparison([...times(3, { kWh: 2 }), ...times(2, { kWh: 3, setpoint: 22 })])).toBeNull();
   });
 
-  it('compares the cheapest and most expensive setpoint', () => {
-    const ps = [24, 24, 24].map(() => P({ kWh: 1.5, sp: 24 })).concat([22, 22, 22].map(() => P({ kWh: 2, sp: 22 })));
-    const f = setpointComparison(ps)!;
-    expect(f.text).toBe('Nights at 24°C used 25% less than at 22°C (1.50 vs 2.00 kWh/night).');
+  it('compares kWh per AC hour, so longer nights are not penalised', () => {
+    const f = setpointComparison([...times(3, { kWh: 3, hours: 20, setpoint: 24 }), ...times(3, { kWh: 2, hours: 10, setpoint: 22 })])!;
+    expect(f.text).toBe('At 24°C the AC used 25% less per hour than at 22°C (0.15 vs 0.20 kWh per AC hour).');
     expect(f.basis).toBe(6);
-    expect(f.chart).toEqual({ kind: 'bar', labels: ['22°C', '24°C'], values: [2, 1.5], yLabel: 'kWh / night' });
+    expect(f.chart).toEqual({ kind: 'bar', labels: ['22°C', '24°C'], values: [0.2, 0.15], yLabel: 'kWh / AC hour' });
   });
 
-  it('weights multi-night periods by nights', () => {
-    const ps = [P({ kWh: 3, nights: 3, sp: 24 }), P({ kWh: 6, nights: 3, sp: 22 })];
-    expect(setpointComparison(ps)!.text).toContain('(1.00 vs 2.00 kWh/night)');
+  it('is null when settings use the same or zero energy', () => {
+    expect(setpointComparison([...times(3, { kWh: 2 }), ...times(3, { kWh: 2, setpoint: 25 })])).toBeNull();
+    expect(setpointComparison([...times(3, { kWh: 0 }), ...times(3, { kWh: 0, setpoint: 25 })])).toBeNull();
   });
 });
 
 describe('heatEffect', () => {
-  it('needs 5 nights with outdoor temps', () => {
-    expect(heatEffect([1, 2, 3, 4].map((i) => P({ kWh: i, out: 25 + i })))).toBeNull();
+  it('needs 5 observations with temperatures at the usual setting', () => {
+    const four = [1, 2, 3, 4].map((i) => O({ kWh: i, outdoor: 25 + i }));
+    expect(heatEffect([...four, O({ kWh: 5, outdoor: 30, setpoint: 25 })])).toBeNull();
   });
 
-  it('reports slope and strength', () => {
-    const f = heatEffect([0, 1, 2, 3, 4].map((i) => P({ kWh: 1 + 0.2 * i, out: 26 + i })))!;
-    expect(f.text).toBe('Each +1°C outside adds about 0.20 kWh per night (strong link, R² 1.00).');
+  it('reports slope per AC hour and strength', () => {
+    const f = heatEffect([0, 1, 2, 3, 4].map((i) => O({ kWh: 1 + 0.2 * i, outdoor: 26 + i })))!;
+    expect(f.text).toBe('At 23°C, each +1°C outside adds about 0.020 kWh per AC hour (strong link, R² 1.00).');
     expect(f.chart?.kind).toBe('scatter');
   });
+
+  it('is null when temperatures have no spread', () => {
+    expect(heatEffect([1, 2, 3, 4, 5].map((i) => O({ kWh: i, outdoor: 30 })))).toBeNull();
+  });
 });
 
 describe('setpointByHeat', () => {
-  it('compares setpoints within the same outdoor band', () => {
-    const ps = [P({ kWh: 1, sp: 25, out: 30 }), P({ kWh: 1, sp: 25, out: 30.5 }), P({ kWh: 2, sp: 22, out: 29.6 }), P({ kWh: 2, sp: 22, out: 30.2 })];
-    expect(setpointByHeat(ps)!.text).toBe('Around 30°C outside, 25°C used 50% less than 22°C.');
+  it('compares settings within the same outdoor band', () => {
+    const obs = [...times(2, { kWh: 1, setpoint: 25, outdoor: 30 }), O({ kWh: 2, setpoint: 22, outdoor: 29.6 }), O({ kWh: 2, setpoint: 22, outdoor: 30.2 })];
+    expect(setpointByHeat(obs)!.text).toBe('Around 30°C outside, 25°C used 50% less per hour than 22°C.');
   });
 
-  it('is null when no band has two setpoints with 2+ periods', () => {
-    expect(setpointByHeat([P({ kWh: 1, sp: 25, out: 30 }), P({ kWh: 2, sp: 22, out: 36 })])).toBeNull();
+  it('is null without two settings in a band, or with no difference', () => {
+    expect(setpointByHeat([O({ kWh: 1, setpoint: 25, outdoor: 30 }), O({ kWh: 2, setpoint: 22, outdoor: 36 })])).toBeNull();
+    expect(setpointByHeat([...times(2, { kWh: 2, setpoint: 25, outdoor: 30 }), ...times(2, { kWh: 2, setpoint: 22, outdoor: 30 })])).toBeNull();
   });
 });
@@ -74,7 +109,12 @@ describe('trend', () => {
 describe('extremes', () => {
   it('names best and worst nights', () => {
-    const f = extremes([P({ kWh: 1, sp: 25 }), P({ kWh: 3, sp: 20, out: 31 }), P({ kWh: 2 })])!;
+    const f = extremes([P({ kWh: 1, sp: 25 }), P({ kWh: 3, sp: 20, out: 31 }), P({ kWh: 2 })], [])!;
     expect(f.text).toMatch(/^Best: .*1\.00 kWh, AC 25°C\)\. Worst: .*3\.00 kWh, AC 20°C, 31\.0°C outside\)\.$/);
   });
+
+  it('prefers the setting and temperature of the AC hours', () => {
+    const ps = [P({ kWh: 1, sp: 25, out: 31 }), P({ kWh: 3 }), P({ kWh: 2 })];
+    expect(extremes(ps, [O({ periodId: ps[0].id, kWh: 1, setpoint: 23, outdoor: 27 })])!.text).toContain('1.00 kWh, AC 23°C, 27.0°C outside');
+  });
 });
 
@@ -93,13 +133,9 @@ describe('costFinding', () => {
 describe('computeFindings', () => {
   it('returns only findings that have enough data', () => {
-    expect(computeFindings([], { pricePerKWh: 10, currency: 'USD', today: '2026-12-03' })).toEqual([]);
+    expect(computeFindings([], [], { pricePerKWh: 10, currency: 'USD', today: '2026-12-03' })).toEqual([]);
   });
 });
 
 describe('degenerate inputs', () => {
-  it('heatEffect is null when outdoor temperatures have no spread', () => {
-    expect(heatEffect([1, 2, 3, 4, 5].map((i) => P({ kWh: i, out: 30 })))).toBeNull();
-  });
-
   it('trend skips comparisons against a zero baseline', () => {
     const ps = [
@@ -109,15 +145,3 @@ describe('degenerate inputs', () => {
     expect(trend(ps, '2026-12-03')).toBeNull();
   });
-
-  it('setpointComparison is null when setpoints use the same or zero energy', () => {
-    const same = [24, 24, 24].map(() => P({ kWh: 2, sp: 24 })).concat([22, 22, 22].map(() => P({ kWh: 2, sp: 22 })));
-    expect(setpointComparison(same)).toBeNull();
-    const zero = [24, 24, 24].map(() => P({ kWh: 0, sp: 24 })).concat([22, 22, 22].map(() => P({ kWh: 0, sp: 22 })));
-    expect(setpointComparison(zero)).toBeNull();
-  });
-
-  it('setpointByHeat skips bands with no difference', () => {
-    const ps = [P({ kWh: 2, sp: 25, out: 30 }), P({ kWh: 2, sp: 25, out: 30 }), P({ kWh: 2, sp: 22, out: 30 }), P({ kWh: 2, sp: 22, out: 30 })];
-    expect(setpointByHeat(ps)).toBeNull();
-  });
 });
```


- [ ] **Step 2: Run them and see them fail**

Run: `npx vitest run src/domain/findings.test.ts`
Expected: FAIL, because `hourCost` is not exported and the function signatures differ.

- [ ] **Step 3: Implement**

Change `src/App.tsx`:

```diff
@@ -3,4 +3,5 @@ import { useReadings, useSessions, useSettings } from './data/hooks';
 import { fillMissingTemps } from './data/weatherSync';
 import { needsBackupReminder } from './data/backup';
+import { buildObservations } from './domain/observations';
 import { buildPeriods } from './domain/periods';
 import type { Reading } from './domain/types';
@@ -20,4 +21,5 @@ export default function App() {
   const [addDate, setAddDate] = useState<string | null>(null);
   const periods = useMemo(() => buildPeriods(readings ?? []), [readings]);
+  const { observations, excluded } = useMemo(() => buildObservations(periods, sessions ?? []), [periods, sessions]);
 
   const now = useNow();
@@ -66,5 +68,5 @@ export default function App() {
         <AddReading key={editing?.id ?? addDate ?? 'new'} readings={readings} settings={settings} editing={editing} initialDate={addDate} onDone={() => go('calendar')} />
       )}
-      {tab === 'findings' && <FindingsView periods={periods} settings={settings} />}
+      {tab === 'findings' && <FindingsView periods={periods} observations={observations} excluded={excluded} settings={settings} />}
       {tab === 'settings' && <SettingsView readings={readings} sessions={sessions} settings={settings} />}
       <TabBar tab={tab} onChange={go} />
```

Change `src/domain/findings.ts`:

```diff
@@ -1,3 +1,5 @@
 import type { Period } from './periods';
+import type { Observation } from './observations';
+import { buildModel, MIN_OBSERVATIONS, referenceSetting } from './model';
 import { linearRegression, round } from './stats';
 import { addDays, addMonths, daysInMonth, formatShort, monthOf, parseKey } from './dates';
@@ -27,11 +29,10 @@ const avgPerNight = (ps: Period[]) => sumKWh(ps) / sumNights(ps);
 const pctLess = (lo: number, hi: number) => Math.round((1 - lo / hi) * 100);
 
-function groupBy<K>(ps: Period[], key: (p: Period) => K | null): Map<K, Period[]> {
-  const m = new Map<K, Period[]>();
-  for (const p of ps) {
-    const k = key(p);
-    if (k === null) continue;
-    m.set(k, [...(m.get(k) ?? []), p]);
-  }
+const sumObs = (os: Observation[], key: 'nights' | 'kWh' | 'hours') => os.reduce((a, o) => a + o[key], 0);
+const perAcHour = (os: Observation[]) => sumObs(os, 'kWh') / sumObs(os, 'hours');
+
+function groupBy<K>(os: Observation[], key: (o: Observation) => K): Map<K, Observation[]> {
+  const m = new Map<K, Observation[]>();
+  for (const o of os) m.set(key(o), [...(m.get(key(o)) ?? []), o]);
   return m;
 }
@@ -43,8 +44,31 @@ function lowHigh<T extends { avg: number }>(xs: T[]): [T, T] {
 }
 
-export function setpointComparison(periods: Period[]): Finding | null {
-  const ok = [...groupBy(periods, (p) => p.end.acSetpoint)]
-    .filter(([, ps]) => sumNights(ps) >= 3)
-    .map(([sp, ps]) => ({ sp, avg: avgPerNight(ps), nights: sumNights(ps) }))
+/** What an extra hour costs at the usual setting. */
+export function hourCost(observations: Observation[], o: Pick<FindingOptions, 'pricePerKWh' | 'currency'>): Finding | null {
+  const ref = referenceSetting(observations);
+  const m = ref === null ? null : buildModel(observations, ref);
+  if (!m) return null;
+  const amount = (kWh: number) => `${kWh.toFixed(2)} kWh${o.pricePerKWh > 0 ? ` (${formatMoney(kWh * o.pricePerKWh, o.currency)})` : ''}`;
+  const points = observations
+    .filter((x) => x.setpoint === ref && x.starts === 1 && (!m.heat || x.outdoor !== null))
+    .map((x) => ({ x: round(x.hours, 2), y: x.kWh }));
+  return {
+    id: 'hour-cost',
+    title: 'Cost per hour',
+    text: m.hasStart
+      ? `At ${ref}°C, each extra hour adds about ${amount(m.perHour)}. Starting the AC adds about ${amount(m.start)}.`
+      : `At ${ref}°C the AC uses about ${amount(m.perHour)} per hour.`,
+    basis: m.nights,
+    chart:
+      new Set(points.map((p) => p.x)).size >= 2
+        ? { kind: 'scatter', points, line: { slope: m.perHour, intercept: m.start }, xLabel: 'AC hours', yLabel: 'kWh' }
+        : undefined,
+  };
+}
+
+export function setpointComparison(observations: Observation[]): Finding | null {
+  const ok = [...groupBy(observations, (o) => o.setpoint)]
+    .filter(([, os]) => os.length >= MIN_OBSERVATIONS)
+    .map(([sp, os]) => ({ sp, avg: perAcHour(os), nights: sumObs(os, 'nights') }))
     .sort((a, b) => a.sp - b.sp);
   if (ok.length < 2) return null;
@@ -54,15 +78,16 @@ export function setpointComparison(periods: Period[]): Finding | null {
     id: 'setpoint',
     title: 'AC setting',
-    text: `Nights at ${lo.sp}°C used ${pctLess(lo.avg, hi.avg)}% less than at ${hi.sp}°C (${lo.avg.toFixed(2)} vs ${hi.avg.toFixed(2)} kWh/night).`,
+    text: `At ${lo.sp}°C the AC used ${pctLess(lo.avg, hi.avg)}% less per hour than at ${hi.sp}°C (${lo.avg.toFixed(2)} vs ${hi.avg.toFixed(2)} kWh per AC hour).`,
     basis: ok.reduce((a, g) => a + g.nights, 0),
-    chart: { kind: 'bar', labels: ok.map((g) => `${g.sp}°C`), values: ok.map((g) => round(g.avg)), yLabel: 'kWh / night' },
+    chart: { kind: 'bar', labels: ok.map((g) => `${g.sp}°C`), values: ok.map((g) => round(g.avg)), yLabel: 'kWh / AC hour' },
   };
 }
 
-export function heatEffect(periods: Period[]): Finding | null {
-  const withTemp = periods.filter((p) => p.end.outdoorAvg !== null);
+export function heatEffect(observations: Observation[]): Finding | null {
+  const ref = referenceSetting(observations);
+  const withTemp = observations.filter((o) => o.setpoint === ref && o.outdoor !== null);
   if (withTemp.length < 5) return null;
-  if (new Set(withTemp.map((p) => p.end.outdoorAvg)).size < 2) return null;
-  const points = withTemp.map((p) => ({ x: p.end.outdoorAvg as number, y: p.perNight }));
+  if (new Set(withTemp.map((o) => o.outdoor)).size < 2) return null;
+  const points = withTemp.map((o) => ({ x: o.outdoor as number, y: round(o.kWh / o.hours) }));
   const { slope, intercept, r2 } = linearRegression(points);
   const strength = r2 < 0.2 ? 'weak' : r2 < 0.5 ? 'moderate' : 'strong';
@@ -70,23 +95,23 @@ export function heatEffect(periods: Period[]): Finding | null {
     id: 'heat',
     title: 'Outdoor heat',
-    text: `Each +1°C outside ${slope >= 0 ? 'adds' : 'cuts'} about ${Math.abs(slope).toFixed(2)} kWh per night (${strength} link, R² ${r2.toFixed(2)}).`,
-    basis: sumNights(withTemp),
-    chart: { kind: 'scatter', points, line: { slope, intercept }, xLabel: 'Outdoor avg °C', yLabel: 'kWh / night' },
+    text: `At ${ref}°C, each +1°C outside ${slope >= 0 ? 'adds' : 'cuts'} about ${Math.abs(slope).toFixed(3)} kWh per AC hour (${strength} link, R² ${r2.toFixed(2)}).`,
+    basis: sumObs(withTemp, 'nights'),
+    chart: { kind: 'scatter', points, line: { slope, intercept }, xLabel: 'Outdoor °C while the AC was on', yLabel: 'kWh / AC hour' },
   };
 }
 
-export function setpointByHeat(periods: Period[]): Finding | null {
-  const usable = periods.filter((p) => p.end.outdoorAvg !== null && p.end.acSetpoint !== null);
-  const bands = groupBy(usable, (p) => Math.round((p.end.outdoorAvg as number) / 3) * 3);
+export function setpointByHeat(observations: Observation[]): Finding | null {
+  const usable = observations.filter((o) => o.outdoor !== null);
+  const bands = groupBy(usable, (o) => Math.round((o.outdoor as number) / 3) * 3);
   const sentences: string[] = [];
   let basis = 0;
-  for (const [center, ps] of [...bands].sort((a, b) => a[0] - b[0])) {
-    const ok = [...groupBy(ps, (p) => p.end.acSetpoint)]
+  for (const [center, os] of [...bands].sort((a, b) => a[0] - b[0])) {
+    const ok = [...groupBy(os, (o) => o.setpoint)]
       .filter(([, g]) => g.length >= 2)
-      .map(([sp, g]) => ({ sp, avg: avgPerNight(g), nights: sumNights(g) }));
+      .map(([sp, g]) => ({ sp, avg: perAcHour(g), nights: sumObs(g, 'nights') }));
     if (ok.length < 2) continue;
     const [lo, hi] = lowHigh(ok);
     if (hi.avg <= 0 || hi.avg === lo.avg) continue;
-    sentences.push(`Around ${center}°C outside, ${lo.sp}°C used ${pctLess(lo.avg, hi.avg)}% less than ${hi.sp}°C.`);
+    sentences.push(`Around ${center}°C outside, ${lo.sp}°C used ${pctLess(lo.avg, hi.avg)}% less per hour than ${hi.sp}°C.`);
     basis += ok.reduce((a, g) => a + g.nights, 0);
   }
@@ -120,12 +145,16 @@ export function trend(periods: Period[], today: string): Finding | null {
 }
 
-export function extremes(periods: Period[]): Finding | null {
+/** Uses the setting and temperature of the AC hours when they are known, or those of the whole period. */
+export function extremes(periods: Period[], observations: Observation[]): Finding | null {
   if (periods.length < 3) return null;
   const best = periods.reduce((a, b) => (b.perNight < a.perNight ? b : a));
   const worst = periods.reduce((a, b) => (b.perNight > a.perNight ? b : a));
+  const known = new Map(observations.map((o) => [o.periodId, o]));
   const describe = (p: Period) => {
+    const setpoint = known.get(p.id)?.setpoint ?? p.end.acSetpoint;
+    const outdoor = known.get(p.id)?.outdoor ?? p.end.outdoorAvg;
     const bits = [`${p.perNight.toFixed(2)} kWh`];
-    if (p.end.acSetpoint !== null) bits.push(`AC ${p.end.acSetpoint}°C`);
-    if (p.end.outdoorAvg !== null) bits.push(`${p.end.outdoorAvg.toFixed(1)}°C outside`);
+    if (setpoint !== null) bits.push(`AC ${setpoint}°C`);
+    if (outdoor !== null) bits.push(`${outdoor.toFixed(1)}°C outside`);
     return `${formatShort(p.nightDate)} (${bits.join(', ')})`;
   };
@@ -149,12 +178,13 @@ export function costFinding(periods: Period[], o: FindingOptions): Finding | nul
 }
 
-export function computeFindings(periods: Period[], o: FindingOptions): Finding[] {
+export function computeFindings(periods: Period[], observations: Observation[], o: FindingOptions): Finding[] {
   return [
     costFinding(periods, o),
-    setpointComparison(periods),
-    heatEffect(periods),
-    setpointByHeat(periods),
+    hourCost(observations, o),
+    setpointComparison(observations),
+    heatEffect(observations),
+    setpointByHeat(observations),
     trend(periods, o.today),
-    extremes(periods),
+    extremes(periods, observations),
   ].filter((f): f is Finding => f !== null);
 }
```

Change `src/ui/FindingsView.tsx`:

```diff
@@ -5,4 +5,5 @@ import { dateKey } from '../domain/dates';
 import { computeFindings, type ChartSpec } from '../domain/findings';
 import { formatMoney } from '../domain/money';
+import { describeExclusions, type Exclusion, type Observation } from '../domain/observations';
 import type { Period } from '../domain/periods';
 import type { Settings } from '../domain/types';
@@ -10,11 +11,19 @@ import type { Settings } from '../domain/types';
 ChartJS.register(CategoryScale, LinearScale, BarElement, PointElement, LineElement, Tooltip);
 
-export function FindingsView({ periods, settings }: { periods: Period[]; settings: Settings }) {
+interface Props {
+  periods: Period[];
+  observations: Observation[];
+  excluded: Exclusion[];
+  settings: Settings;
+}
+
+export function FindingsView({ periods, observations, excluded, settings }: Props) {
   const findings = useMemo(
-    () => computeFindings(periods, { pricePerKWh: settings.pricePerKWh, currency: settings.currency, today: dateKey(new Date()) }),
-    [periods, settings.pricePerKWh, settings.currency],
+    () => computeFindings(periods, observations, { pricePerKWh: settings.pricePerKWh, currency: settings.currency, today: dateKey(new Date()) }),
+    [periods, observations, settings.pricePerKWh, settings.currency],
   );
   const nights = periods.reduce((a, p) => a + p.nights, 0);
   const kWh = periods.reduce((a, p) => a + p.kWh, 0);
+  const leftOut = describeExclusions(excluded);
 
   return (
@@ -26,7 +35,8 @@ export function FindingsView({ periods, settings }: { periods: Period[]; setting
         <div className="stat"><small>Total</small><b>{settings.pricePerKWh > 0 ? formatMoney(kWh * settings.pricePerKWh, settings.currency) : `${kWh.toFixed(1)} kWh`}</b></div>
       </div>
+      {leftOut && <p className="muted">{leftOut}. They don't count toward hours, settings and outdoor heat.</p>}
       {findings.length === 0 && (
         <div className="empty">
-          Findings appear as data builds up: at least 3 nights per AC setting to compare settings, and 5 nights with outdoor temperatures for the heat trend.
+          Findings appear as data builds up: 3 readings with AC times for the cost per hour, 3 at each setting to compare settings, and 5 with outdoor temperatures for the heat trend.
           {!settings.location && <><br />Set your location in Settings to get outdoor temperatures.</>}
         </div>
```


- [ ] **Step 4: Check**

Run: `npx tsc --noEmit` and then `npx vitest run src`
Expected: no type errors, all tests pass.

- [ ] **Step 5: Commit**

```bash
git add -- src/App.tsx src/domain/findings.test.ts src/domain/findings.ts src/ui/FindingsView.tsx
git commit -m "feat(findings): compare kWh per AC hour and show the cost of an hour"
```

## Task 9: AC button and session editor

The card at the top of the calendar, plus the editor and list row reused by tasks 10 and 11.

**Files:**
- Modify: `src/App.tsx`
- Modify: `src/styles.css`
- Create: `src/ui/AcCard.tsx`
- Modify: `src/ui/CalendarView.tsx`
- Create: `src/ui/SessionEditor.tsx`
- Create: `src/ui/SessionRow.tsx`

- [ ] **Step 1: Build the screen**

Change `src/App.tsx`:

```diff
@@ -64,5 +64,16 @@ export default function App() {
         </div>
       )}
-      {tab === 'calendar' && <CalendarView readings={readings} periods={periods} settings={settings} onEdit={startEdit} onAdd={startAdd} />}
+      {tab === 'calendar' && (
+        <CalendarView
+          readings={readings}
+          periods={periods}
+          sessions={sessions}
+          observations={observations}
+          settings={settings}
+          now={now}
+          onEdit={startEdit}
+          onAdd={startAdd}
+        />
+      )}
       {tab === 'add' && (
         <AddReading key={editing?.id ?? addDate ?? 'new'} readings={readings} settings={settings} editing={editing} initialDate={addDate} onDone={() => go('calendar')} />
```

Change `src/styles.css`:

```diff
@@ -26,5 +26,5 @@ p { margin: 0 0 8px; }
 .stack > * + * { margin-top: 12px; }
 .row { display: flex; gap: 8px; align-items: center; }
-.row > .grow { flex: 1; }
+.row > .grow, .reading-row > .grow { flex: 1; }
 .btn { appearance: none; display: inline-flex; align-items: center; justify-content: center; gap: 6px; border: 1px solid var(--border); background: var(--surface-2); color: var(--text); border-radius: 12px; padding: 10px 16px; font: 600 1rem var(--font); cursor: pointer; min-height: 44px; text-align: center; }
 .btn.primary { background: var(--accent); color: var(--accent-ink); border-color: transparent; }
@@ -56,4 +56,5 @@ input[type="checkbox"] { width: 22px; height: 22px; min-height: 0; accent-color:
 .tabbar svg { width: 24px; height: 24px; }
 
+.ac-card.on { border-color: var(--accent); border-width: 2px; }
 .cal-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
 .cal-head h1 { margin: 0; text-align: center; flex: 1; }
```

Create `src/ui/AcCard.tsx`:

```tsx
import { useState } from 'react';
import { deleteSession, newId, saveSession } from '../data/db';
import { formatDateTime, formatTime } from '../domain/dates';
import { chooseModel, estimate } from '../domain/model';
import { formatMoney } from '../domain/money';
import type { Observation } from '../domain/observations';
import { FORGOTTEN_HOURS, isForgotten, lastSetpoint, nextClock, runningSession, sessionProblem } from '../domain/sessions';
import type { AcSession, Reading, Settings } from '../domain/types';
import { SessionEditor } from './SessionEditor';

interface Props {
  sessions: AcSession[];
  readings: Reading[];
  observations: Observation[];
  settings: Settings;
  now: number;
}

// Sessions the user said are still on; asked again the next time the app is opened.
const confirmedOn = new Set<string>();

export function AcCard({ sessions, readings, observations, settings, now }: Props) {
  const running = runningSession(sessions, now);
  const [editing, setEditing] = useState(false);
  return (
    <>
      <div className={`card ac-card${running ? ' on' : ''}`}>
        {running ? (
          <On session={running} observations={observations} settings={settings} now={now} onEdit={() => setEditing(true)} />
        ) : (
          <Off sessions={sessions} readings={readings} />
        )}
      </div>
      {editing && running && (
        <SessionEditor
          session={running}
          isNew={false}
          others={sessions}
          onSave={(s) => { void saveSession(s); setEditing(false); }}
          onDelete={() => { void deleteSession(running.id); setEditing(false); }}
          onClose={() => setEditing(false)}
        />
      )}
    </>
  );
}

function Off({ sessions, readings }: { sessions: AcSession[]; readings: Reading[] }) {
  const [setpoint, setSetpoint] = useState(lastSetpoint(sessions, readings)?.toString() ?? '');
  const [offAt, setOffAt] = useState('');
  const [error, setError] = useState('');
  const degrees = Number(setpoint.replace(',', '.'));
  const valid = setpoint.trim() !== '' && Number.isFinite(degrees);

  const turnOn = async () => {
    const now = Date.now();
    const s: AcSession = {
      id: newId(),
      startAt: new Date(now).toISOString(),
      endAt: offAt ? nextClock(offAt, now) : null,
      setpoint: degrees,
      outdoorAvg: null,
    };
    const problem = sessionProblem(s, sessions, now);
    if (problem) setError(problem);
    else await saveSession(s);
  };

  return (
    <div className="stack">
      <div className="row">
        <label className="field grow">
          <span>AC setting (°C)</span>
          <input type="number" inputMode="decimal" step="0.5" min="10" max="35" value={setpoint} onChange={(e) => setSetpoint(e.target.value)} placeholder="e.g. 23" />
        </label>
        <label className="field grow">
          <span>Turns off at (optional)</span>
          <input type="time" value={offAt} onChange={(e) => setOffAt(e.target.value)} />
        </label>
      </div>
      <button className="btn primary block" disabled={!valid} onClick={() => void turnOn()}>AC on</button>
      {error && <p className="flag" role="alert">{error}</p>}
    </div>
  );
}

interface OnProps {
  session: AcSession;
  observations: Observation[];
  settings: Settings;
  now: number;
  onEdit: () => void;
}

function On({ session: s, observations, settings, now, onEdit }: OnProps) {
  const [, refresh] = useState(0);
  const hours = (now - Date.parse(s.startAt)) / 3_600_000;
  const choice = s.setpoint === null ? null : chooseModel(observations, s.setpoint);
  const soFar = choice ? estimate(choice, hours, null).kWh : null;
  // On and off within a minute is a mis-tap, not AC use.
  const turnOff = () => {
    const end = Date.now();
    void (end - Date.parse(s.startAt) < 60_000 ? deleteSession(s.id) : saveSession({ ...s, endAt: new Date(end).toISOString() }));
  };
  const forgotten = isForgotten(s, now) && !confirmedOn.has(s.id);

  return (
    <div className="stack">
      <div>
        <b>On since {hours < FORGOTTEN_HOURS ? formatTime(s.startAt) : formatDateTime(s.startAt)}{s.setpoint !== null && ` · ${s.setpoint}°C`}</b>
        {s.endAt && <div className="muted">Turns off at {formatTime(s.endAt)}</div>}
        {soFar !== null && (
          <div className="muted">
            About {soFar.toFixed(1)} kWh so far{settings.pricePerKWh > 0 && ` (${formatMoney(soFar * settings.pricePerKWh, settings.currency)})`}
          </div>
        )}
      </div>
      {forgotten ? (
        <>
          <p className="flag">Is the AC still on?</p>
          <div className="row">
            <button className="btn grow" onClick={() => { confirmedOn.add(s.id); refresh((x) => x + 1); }}>Still on</button>
            <button className="btn primary grow" onClick={onEdit}>Set off time</button>
          </div>
        </>
      ) : (
        <div className="row">
          <button className="btn grow" onClick={onEdit}>Edit</button>
          <button className="btn primary grow" onClick={turnOff}>AC off</button>
        </div>
      )}
    </div>
  );
}
```

Change `src/ui/CalendarView.tsx`:

```diff
@@ -2,7 +2,9 @@ import { useMemo, useState } from 'react';
 import { addMonths, dateKey, daysInMonth, monthOf, parseKey } from '../domain/dates';
 import { formatMoney } from '../domain/money';
+import type { Observation } from '../domain/observations';
 import { periodsByDate, type Period } from '../domain/periods';
 import { ribbonSegments } from '../domain/ribbons';
-import type { Reading, Settings } from '../domain/types';
+import type { AcSession, Reading, Settings } from '../domain/types';
+import { AcCard } from './AcCard';
 import { DaySheet } from './DaySheet';
 
@@ -10,5 +12,8 @@ interface Props {
   readings: Reading[];
   periods: Period[];
+  sessions: AcSession[];
+  observations: Observation[];
   settings: Settings;
+  now: number;
   onEdit: (r: Reading) => void;
   onAdd: (date: string) => void;
@@ -18,5 +23,5 @@ interface Props {
 const DOW = Array.from({ length: 7 }, (_, i) => new Date(2024, 0, 1 + i).toLocaleDateString(undefined, { weekday: 'narrow' }));
 
-export function CalendarView({ readings, periods, settings, onEdit, onAdd }: Props) {
+export function CalendarView({ readings, periods, sessions, observations, settings, now, onEdit, onAdd }: Props) {
   const today = dateKey(new Date());
   const [month, setMonth] = useState(monthOf(today));
@@ -41,4 +46,5 @@ export function CalendarView({ readings, periods, settings, onEdit, onAdd }: Pro
   return (
     <>
+      <AcCard sessions={sessions} readings={readings} observations={observations} settings={settings} now={now} />
       <div className="cal-head">
         <button className="btn icon" aria-label="Previous month" onClick={() => setMonth(addMonths(month, -1))}>‹</button>
```

Create `src/ui/SessionEditor.tsx`:

```tsx
import { useEffect, useState } from 'react';
import { fromLocalInput, toLocalInput } from '../domain/dates';
import { sessionProblem } from '../domain/sessions';
import type { AcSession } from '../domain/types';

interface Props {
  session: AcSession;
  isNew: boolean; // a new session needs an off time (or "still on") before it can be saved
  others: AcSession[];
  onSave: (s: AcSession) => void;
  onDelete?: () => void;
  onClose: () => void;
}

/** Keeps the exact stored time when the minute shown in the input wasn't changed. */
const unchangedOr = (input: string, original: string | null) =>
  original !== null && input === toLocalInput(original) ? original : fromLocalInput(input);

export function SessionEditor({ session, isNew, others, onSave, onDelete, onClose }: Props) {
  const [start, setStart] = useState(toLocalInput(session.startAt));
  const [end, setEnd] = useState(session.endAt ? toLocalInput(session.endAt) : '');
  const [stillOn, setStillOn] = useState(!isNew && session.endAt === null);
  const [setpoint, setSetpoint] = useState(session.setpoint?.toString() ?? '');

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const degrees = Number(setpoint.replace(',', '.'));
  const complete = start !== '' && (stillOn || end !== '') && setpoint.trim() !== '' && Number.isFinite(degrees);
  const next: AcSession | null = complete
    ? {
        ...session,
        startAt: unchangedOr(start, session.startAt),
        endAt: stillOn ? null : unchangedOr(end, session.endAt),
        setpoint: degrees,
      }
    : null;
  const problem = next && sessionProblem(next, others, Date.now());

  return (
    <div className="sheet-backdrop" onClick={onClose}>
      <div className="sheet stack" role="dialog" aria-modal="true" aria-label="AC time" onClick={(e) => e.stopPropagation()}>
        <h2>{isNew ? 'Add AC time' : 'Edit AC time'}</h2>
        <label className="field">
          <span>Turned on</span>
          <input type="datetime-local" value={start} onChange={(e) => setStart(e.target.value)} />
        </label>
        <label className="field">
          <span>Turned off</span>
          <input type="datetime-local" value={stillOn ? '' : end} disabled={stillOn} onChange={(e) => setEnd(e.target.value)} />
        </label>
        <label className="check">
          <input type="checkbox" checked={stillOn} onChange={(e) => setStillOn(e.target.checked)} />
          <span>Still on</span>
        </label>
        <label className="field">
          <span>AC setting (°C)</span>
          <input type="number" inputMode="decimal" step="0.5" min="10" max="35" value={setpoint} onChange={(e) => setSetpoint(e.target.value)} placeholder="e.g. 23" />
        </label>
        {problem && <p className="flag" role="alert">{problem}</p>}
        <div className="row">
          <button className="btn grow" onClick={onClose}>Cancel</button>
          <button className="btn primary grow" disabled={!next || problem !== null} onClick={() => next && onSave(next)}>Save</button>
        </div>
        {onDelete && <button className="btn danger block" onClick={onDelete}>Delete this AC time</button>}
      </div>
    </div>
  );
}
```

Create `src/ui/SessionRow.tsx`:

```tsx
import { formatDateTime, formatTime } from '../domain/dates';
import type { AcSession } from '../domain/types';

export function SessionRow({ session: s, onEdit }: { session: AcSession; onEdit: () => void }) {
  const hours = s.endAt ? (Date.parse(s.endAt) - Date.parse(s.startAt)) / 3_600_000 : null;
  const detail = [
    hours !== null && `${hours.toFixed(1)} h`,
    s.setpoint !== null ? `${s.setpoint}°C` : 'no setting',
    s.outdoorAvg !== null && `${s.outdoorAvg.toFixed(1)}°C outside`,
  ].filter(Boolean).join(' · ');
  return (
    <div className="reading-row">
      <div className="grow">
        <div>{formatDateTime(s.startAt)} → {s.endAt ? formatTime(s.endAt) : 'still on'}</div>
        <small className="muted">{detail}</small>
      </div>
      <button className="btn" onClick={onEdit}>Edit</button>
    </div>
  );
}
```


- [ ] **Step 2: Check**

Run: `npx tsc --noEmit` and then `npx vitest run src`
Expected: no type errors, all tests pass.

- [ ] **Step 3: Try it in the running app**

On the calendar: **AC on** is disabled until a setting is entered. Turn it on with an off time of 06:30, and the card shows the start time, setting and "Turns off at". **AC off** within a minute removes the session (a mis-tap). **Edit** opens the editor, and Escape closes it.

- [ ] **Step 4: Commit**

```bash
git add -- src/App.tsx src/styles.css src/ui/AcCard.tsx src/ui/CalendarView.tsx src/ui/SessionEditor.tsx src/ui/SessionRow.tsx
git commit -m "feat(ui): AC on/off button and session editor"
```

## Task 10: AC times on the confirm screen

Replaces the prefilled from/until inputs. Session changes are drafts, saved together with the reading.

**Files:**
- Modify: `src/App.tsx`
- Modify: `src/ui/add/AddReading.tsx`
- Modify: `src/ui/add/ConfirmStep.tsx`

- [ ] **Step 1: Build the screen**

Change `src/App.tsx`:

```diff
@@ -77,5 +77,5 @@ export default function App() {
       )}
       {tab === 'add' && (
-        <AddReading key={editing?.id ?? addDate ?? 'new'} readings={readings} settings={settings} editing={editing} initialDate={addDate} onDone={() => go('calendar')} />
+        <AddReading key={editing?.id ?? addDate ?? 'new'} readings={readings} sessions={sessions} settings={settings} editing={editing} initialDate={addDate} onDone={() => go('calendar')} />
       )}
       {tab === 'findings' && <FindingsView periods={periods} observations={observations} excluded={excluded} settings={settings} />}
```

Change `src/ui/add/AddReading.tsx`:

```diff
@@ -2,5 +2,5 @@ import { useEffect, useRef, useState } from 'react';
 import { saveSettings } from '../../data/db';
 import { morningOf } from '../../domain/dates';
-import type { Crop, Reading, Settings } from '../../domain/types';
+import type { AcSession, Crop, Reading, Settings } from '../../domain/types';
 import { loadPhoto, makeGrayAt, rotateCanvas } from '../../ocr/canvas';
 import { readMeterRobust } from '../../ocr/robust';
@@ -11,4 +11,5 @@ import { CropStep } from './CropStep';
 interface Props {
   readings: Reading[];
+  sessions: AcSession[];
   settings: Settings;
   editing: Reading | null;
@@ -37,5 +38,5 @@ async function framedPreview(photo: HTMLCanvasElement, angle: number, crop: Crop
 }
 
-export function AddReading({ readings, settings, editing, initialDate, onDone }: Props) {
+export function AddReading({ readings, sessions, settings, editing, initialDate, onDone }: Props) {
   const [step, setStep] = useState<Step>(editing ? 'confirm' : 'capture');
   const [photo, setPhoto] = useState<HTMLCanvasElement | null>(null);
@@ -139,4 +140,5 @@ export function AddReading({ readings, settings, editing, initialDate, onDone }:
     <ConfirmStep
       readings={readings}
+      sessions={sessions}
       settings={settings}
       editing={editing}
```

Change `src/ui/add/ConfirmStep.tsx`:

```diff
@@ -1,14 +1,17 @@
 import { useMemo, useState } from 'react';
-import { clearTempsAfter, newId, saveReading } from '../../data/db';
-import { fromLocalInput, toLocalInput } from '../../domain/dates';
-import { acHours } from '../../domain/acHours';
+import { clearTempsAfter, newId, saveReadingWithSessions } from '../../data/db';
+import { atTime, formatShort, fromLocalInput, toLocalInput } from '../../domain/dates';
 import { previousReading } from '../../domain/periods';
-import type { Reading, Settings } from '../../domain/types';
+import { lastSetpoint, missingNights, overlapHours, sameAsLastNight, sessionProblem, sessionsBetween } from '../../domain/sessions';
+import type { AcSession, Reading, Settings } from '../../domain/types';
 import { thumbnail } from '../../ocr/canvas';
 import { checkPlausibility, parseMeterText } from '../../ocr/parse';
 import type { ReadResult } from '../../ocr/vote';
+import { SessionEditor } from '../SessionEditor';
+import { SessionRow } from '../SessionRow';
 
 interface Props {
   readings: Reading[];
+  sessions: AcSession[];
   settings: Settings;
   editing: Reading | null;
@@ -21,16 +24,17 @@ interface Props {
 }
 
-export function ConfirmStep({ readings, editing, ocr, photo, cropPreview, takenAt, onDone, onRetake }: Props) {
+export function ConfirmStep({ readings, sessions, editing, ocr, photo, cropPreview, takenAt, onDone, onRetake }: Props) {
   // The previous reading is needed up front to pick the decimal position (X.XXX vs XX.XX).
   const initialPrevKWh = useMemo(() => previousReading(readings, takenAt, editing?.id)?.kWh ?? null, [readings, takenAt, editing]);
   const parsed = useMemo(() => parseMeterText(ocr?.value ?? null, initialPrevKWh), [ocr, initialPrevKWh]);
-  const lastSetpoint = useMemo(() => [...readings].reverse().find((r) => r.acSetpoint !== null)?.acSetpoint ?? null, [readings]);
 
   const [kwh, setKwh] = useState(editing ? String(editing.kWh) : parsed.kWh !== null ? String(parsed.kWh) : '');
   const [when, setWhen] = useState(toLocalInput(editing?.takenAt ?? takenAt));
-  const [setpoint, setSetpoint] = useState(editing ? (editing.acSetpoint?.toString() ?? '') : (lastSetpoint?.toString() ?? ''));
-  const lastTimes = useMemo(() => [...readings].reverse().find((r) => r.acFrom && r.acUntil), [readings]);
-  const [acFrom, setAcFrom] = useState(editing ? (editing.acFrom ?? '') : (lastTimes?.acFrom ?? ''));
-  const [acUntil, setAcUntil] = useState(editing ? (editing.acUntil ?? '') : (lastTimes?.acUntil ?? ''));
+  const [setpoint, setSetpoint] = useState(editing?.acSetpoint?.toString() ?? '');
+  // AC times are edited as a draft and stored together with the reading.
+  const [original] = useState(sessions);
+  const [draft, setDraft] = useState(sessions);
+  const [editor, setEditor] = useState<{ session: AcSession; isNew: boolean } | null>(null);
+  const [sessionError, setSessionError] = useState('');
   const [note, setNote] = useState(editing?.note ?? '');
   const [isReset, setIsReset] = useState(editing?.isReset ?? false);
@@ -44,4 +48,35 @@ export function ConfirmStep({ readings, editing, ocr, photo, cropPreview, takenA
   const lower = flags.includes('lower-than-previous');
 
+  const from = prev ? Date.parse(prev.takenAt) : null;
+  const to = Date.parse(takenAtISO);
+  const inPeriod = from === null ? [] : sessionsBetween(draft, from, to);
+  const missing = prev ? missingNights(prev.takenAt, takenAtISO, draft) : [];
+  const night = missing[missing.length - 1];
+  const copy = night ? sameAsLastNight(draft, night, to, 'copy') : null;
+
+  const putDraft = (s: AcSession) => {
+    setDraft((d) => [...d.filter((x) => x.id !== s.id), s]);
+    setSessionError('');
+    setEditor(null);
+  };
+  const addCopy = () => {
+    if (!copy) return;
+    const s = { ...copy, id: newId() };
+    const problem = sessionProblem(s, draft, Date.now());
+    if (problem) setSessionError(problem);
+    else putDraft(s);
+  };
+  const addBlank = () => {
+    const start = night ? atTime(night, 22) : to;
+    const s: AcSession = {
+      id: newId(),
+      startAt: new Date(Math.min(start, to)).toISOString(),
+      endAt: null,
+      setpoint: lastSetpoint(draft, readings),
+      outdoorAvg: null,
+    };
+    setEditor({ session: s, isNew: true });
+  };
+
   const ocrNotes: string[] = [];
   if (!editing && ocr) {
@@ -60,6 +95,6 @@ export function ConfirmStep({ readings, editing, ocr, photo, cropPreview, takenA
       kWh: value,
       acSetpoint: setpoint.trim() === '' ? null : Number(setpoint.replace(',', '.')),
-      acFrom: acFrom && acUntil ? acFrom : null,
-      acUntil: acFrom && acUntil ? acUntil : null,
+      acFrom: editing?.acFrom,
+      acUntil: editing?.acUntil,
       outdoorAvg: timeChanged ? null : (editing?.outdoorAvg ?? null),
       outdoorMax: timeChanged ? null : (editing?.outdoorMax ?? null),
@@ -68,5 +103,7 @@ export function ConfirmStep({ readings, editing, ocr, photo, cropPreview, takenA
       isReset,
     };
-    await saveReading(r);
+    const changed = draft.filter((s) => !original.includes(s));
+    const removed = original.filter((s) => !draft.some((d) => d.id === s.id)).map((s) => s.id);
+    await saveReadingWithSessions(r, changed, removed);
     if (timeChanged) {
       await clearTempsAfter(takenAtISO, r.id); // new neighbour (covers backdated inserts)
@@ -124,20 +161,27 @@ export function ConfirmStep({ readings, editing, ocr, photo, cropPreview, takenA
         <input type="datetime-local" value={when} onChange={(e) => setWhen(e.target.value)} />
       </label>
-      <label className="field">
-        <span>AC thermostat setting (°C)</span>
-        <input type="number" inputMode="decimal" step="0.5" min="10" max="35" value={setpoint} onChange={(e) => setSetpoint(e.target.value)} placeholder="e.g. 24" />
-      </label>
-      <div className="row">
-        <label className="field grow">
-          <span>AC on from</span>
-          <input type="time" value={acFrom} onChange={(e) => setAcFrom(e.target.value)} />
-        </label>
-        <label className="field grow">
-          <span>until</span>
-          <input type="time" value={acUntil} onChange={(e) => setAcUntil(e.target.value)} />
+      {prev && (
+        <div className="card">
+          <h2>AC times since the last reading</h2>
+          {inPeriod.map((s) => (
+            <SessionRow key={s.id} session={s} onEdit={() => setEditor({ session: s, isNew: false })} />
+          ))}
+          {night && <p className="flag">When did the AC run {missing.length > 1 ? `(${missing.length} nights missing, latest ${formatShort(night)})` : `on ${formatShort(night)}`}?</p>}
+          {!night && inPeriod.length > 0 && (
+            <p className="muted">AC ran <b className="num">{inPeriod.reduce((a, s) => a + overlapHours(s, from as number, to), 0).toFixed(1)} h</b> since the last reading.</p>
+          )}
+          {sessionError && <p className="flag" role="alert">{sessionError}</p>}
+          <div className="row">
+            {copy && <button className="btn grow" onClick={addCopy}>Same as last night</button>}
+            <button className="btn grow" onClick={addBlank}>Add AC time</button>
+          </div>
+        </div>
+      )}
+      {prev && inPeriod.length === 0 && (
+        <label className="field">
+          <span>AC setting if you don't know the times (°C)</span>
+          <input type="number" inputMode="decimal" step="0.5" min="10" max="35" value={setpoint} onChange={(e) => setSetpoint(e.target.value)} placeholder="e.g. 23" />
         </label>
-      </div>
-      {acHours(acFrom, acUntil) !== null && <p className="muted">AC ran <b className="num">{acHours(acFrom, acUntil)!.toFixed(2)} h</b> a night</p>}
-      {(acFrom === '') !== (acUntil === '') && <p className="muted">Fill in both times to record the hours.</p>}
+      )}
       <label className="field">
         <span>Note (optional)</span>
@@ -153,4 +197,14 @@ export function ConfirmStep({ readings, editing, ocr, photo, cropPreview, takenA
         <button className="btn primary grow" disabled={!valid || saving} onClick={save}>{saving ? 'Saving…' : 'Save'}</button>
       </div>
+      {editor && (
+        <SessionEditor
+          session={editor.session}
+          isNew={editor.isNew}
+          others={draft}
+          onSave={putDraft}
+          onDelete={editor.isNew ? undefined : () => { setDraft((d) => d.filter((x) => x.id !== editor.session.id)); setEditor(null); }}
+          onClose={() => setEditor(null)}
+        />
+      )}
     </div>
   );
```


- [ ] **Step 2: Check**

Run: `npx tsc --noEmit` and then `npx vitest run src`
Expected: no type errors, all tests pass.

- [ ] **Step 3: Try it in the running app**

With at least two readings, choose Add, then **Enter manually**. The card asks "When did the AC run on …?" for a missing night. **Same as last night** fills it in and the question disappears. **Add AC time** opens an editor whose Save stays disabled until an off time is set or "Still on" is ticked. Cancelling or switching tabs saves nothing.

- [ ] **Step 4: Commit**

```bash
git add -- src/App.tsx src/ui/add/AddReading.tsx src/ui/add/ConfirmStep.tsx
git commit -m "feat(add): check AC times when adding a reading"
```

## Task 11: AC times in the day sheet

Shows sessions per day with add, edit and delete. Deletes `acHours.ts`, which nothing uses any more.

**Files:**
- Delete: `src/domain/acHours.test.ts`
- Delete: `src/domain/acHours.ts`
- Modify: `src/ui/CalendarView.tsx`
- Modify: `src/ui/DaySheet.tsx`

- [ ] **Step 1: Build the screen**

Delete `src/domain/acHours.test.ts`.

Delete `src/domain/acHours.ts`.

Change `src/ui/CalendarView.tsx`:

```diff
@@ -5,4 +5,5 @@ import type { Observation } from '../domain/observations';
 import { periodsByDate, type Period } from '../domain/periods';
 import { ribbonSegments } from '../domain/ribbons';
+import { periodSetpoint } from '../domain/sessions';
 import type { AcSession, Reading, Settings } from '../domain/types';
 import { AcCard } from './AcCard';
@@ -62,5 +63,5 @@ export function CalendarView({ readings, periods, sessions, observations, settin
           const v = share.get(d);
           const ps = byDate.get(d) ?? [];
-          const sp = ps.find((p) => p.end.acSetpoint !== null)?.end.acSetpoint;
+          const sp = ps.map((p) => periodSetpoint(p, sessions)).find((x) => x !== null);
           const cls = ['cal-cell', d === today && 'today'].filter(Boolean).join(' ');
           const pos = lead + i;
@@ -112,4 +113,6 @@ export function CalendarView({ readings, periods, sessions, observations, settin
           periods={byDate.get(open) ?? []}
           readings={readings.filter((r) => dateKey(new Date(r.takenAt)) === open)}
+          allReadings={readings}
+          sessions={sessions}
           settings={settings}
           onAdd={() => onAdd(open)}
```

Change `src/ui/DaySheet.tsx`:

```diff
@@ -1,9 +1,11 @@
 import { useEffect, useState } from 'react';
-import { deleteReading } from '../data/db';
-import { acHours } from '../domain/acHours';
-import { formatDateTime, parseKey } from '../domain/dates';
+import { deleteReading, deleteSession, newId, saveSession } from '../data/db';
+import { atTime, dateKey, formatDateTime, parseKey } from '../domain/dates';
 import { formatMoney } from '../domain/money';
 import type { Period } from '../domain/periods';
-import type { Reading, Settings } from '../domain/types';
+import { lastSetpoint, missingNights, overlapHours, periodAcHours, periodSetpoint, sortSessions } from '../domain/sessions';
+import type { AcSession, Reading, Settings } from '../domain/types';
+import { SessionEditor } from './SessionEditor';
+import { SessionRow } from './SessionRow';
 import { useObjectUrl } from './useObjectUrl';
 
@@ -11,5 +13,7 @@ interface Props {
   date: string;
   periods: Period[];
-  readings: Reading[];
+  readings: Reading[]; // taken on this date
+  allReadings: Reading[];
+  sessions: AcSession[];
   settings: Settings;
   onClose: () => void;
@@ -18,47 +22,80 @@ interface Props {
 }
 
-export function DaySheet({ date, periods, readings, settings, onClose, onAdd, onEdit }: Props) {
+export function DaySheet({ date, periods, readings, allReadings, sessions, settings, onClose, onAdd, onEdit }: Props) {
+  const [editor, setEditor] = useState<{ session: AcSession; isNew: boolean } | null>(null);
+  const shown = sortSessions(
+    sessions.filter(
+      (s) =>
+        dateKey(new Date(s.startAt)) === date ||
+        periods.some((p) => overlapHours(s, Date.parse(p.start.takenAt), Date.parse(p.end.takenAt)) > 0),
+    ),
+  );
+  const addSession = () => {
+    const startAt = new Date(Math.min(atTime(date, 22), Date.now())).toISOString();
+    setEditor({ session: { id: newId(), startAt, endAt: null, setpoint: lastSetpoint(sessions, allReadings), outdoorAvg: null }, isNew: true });
+  };
   const title = parseKey(date).toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' });
   useEffect(() => {
-    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
+    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && !editor && onClose();
     window.addEventListener('keydown', onKey);
     return () => window.removeEventListener('keydown', onKey);
-  }, [onClose]);
+  }, [onClose, editor]);
 
   return (
-    <div className="sheet-backdrop" onClick={onClose}>
-      <div className="sheet" role="dialog" aria-modal="true" aria-label={title} onClick={(e) => e.stopPropagation()}>
-        <div className="row" style={{ marginBottom: 12 }}>
-          <h2 className="grow" style={{ margin: 0 }}>{title}</h2>
-          <button className="btn icon" onClick={onClose} aria-label="Close">×</button>
-        </div>
-        <button className="btn primary block" style={{ marginBottom: 12 }} onClick={onAdd}>+ Add reading</button>
-        {periods.length === 0 && <p className="muted">No usage period covers this date.</p>}
-        {periods.map((p) => (
-          <PeriodCard key={p.id} p={p} settings={settings} onEdit={onEdit} />
-        ))}
-        {readings.length > 0 && (
+    <>
+      <div className="sheet-backdrop" onClick={onClose}>
+        <div className="sheet" role="dialog" aria-modal="true" aria-label={title} onClick={(e) => e.stopPropagation()}>
+          <div className="row" style={{ marginBottom: 12 }}>
+            <h2 className="grow" style={{ margin: 0 }}>{title}</h2>
+            <button className="btn icon" onClick={onClose} aria-label="Close">×</button>
+          </div>
+          <button className="btn primary block" style={{ marginBottom: 12 }} onClick={onAdd}>+ Add reading</button>
+          {periods.length === 0 && <p className="muted">No usage period covers this date.</p>}
+          {periods.map((p) => (
+            <PeriodCard key={p.id} p={p} sessions={sessions} settings={settings} onEdit={onEdit} />
+          ))}
           <div className="card">
-            <h2>Photos taken this day</h2>
-            {readings.map((r) => (
-              <div key={r.id} className="reading-row">
-                <div className="grow">
-                  <div className="num">{r.kWh.toFixed(3)} kWh</div>
-                  <small className="muted">{formatDateTime(r.takenAt)}</small>
-                </div>
-                <button className="btn" onClick={() => onEdit(r)}>Edit</button>
-                <DeleteButton id={r.id} />
-              </div>
+            <h2>AC times</h2>
+            {shown.map((s) => (
+              <SessionRow key={s.id} session={s} onEdit={() => setEditor({ session: s, isNew: false })} />
             ))}
+            <button className="btn block" onClick={addSession}>Add AC time</button>
           </div>
-        )}
+          {readings.length > 0 && (
+            <div className="card">
+              <h2>Photos taken this day</h2>
+              {readings.map((r) => (
+                <div key={r.id} className="reading-row">
+                  <div className="grow">
+                    <div className="num">{r.kWh.toFixed(3)} kWh</div>
+                    <small className="muted">{formatDateTime(r.takenAt)}</small>
+                  </div>
+                  <button className="btn" onClick={() => onEdit(r)}>Edit</button>
+                  <DeleteButton id={r.id} />
+                </div>
+              ))}
+            </div>
+          )}
+        </div>
       </div>
-    </div>
+      {editor && (
+        <SessionEditor
+          session={editor.session}
+          isNew={editor.isNew}
+          others={sessions}
+          onSave={(s) => { void saveSession(s); setEditor(null); }}
+          onDelete={editor.isNew ? undefined : () => { void deleteSession(editor.session.id); setEditor(null); }}
+          onClose={() => setEditor(null)}
+        />
+      )}
+    </>
   );
 }
 
-function PeriodCard({ p, settings, onEdit }: { p: Period; settings: Settings; onEdit: (r: Reading) => void }) {
+function PeriodCard({ p, sessions, settings, onEdit }: { p: Period; sessions: AcSession[]; settings: Settings; onEdit: (r: Reading) => void }) {
   const thumb = useObjectUrl(p.end.photoThumb);
-  const hours = acHours(p.end.acFrom, p.end.acUntil);
+  const hours = periodAcHours(p, sessions);
+  const setpoint = periodSetpoint(p, sessions);
+  const complete = !p.reset && missingNights(p.start.takenAt, p.end.takenAt, sessions).length === 0;
   return (
     <div className="card">
@@ -76,13 +113,8 @@ function PeriodCard({ p, settings, onEdit }: { p: Period; settings: Settings; on
         <dd>{p.hours.toFixed(1)} h</dd>
         <dt>AC setting</dt>
-        <dd>{p.end.acSetpoint !== null ? `${p.end.acSetpoint}°C` : '—'}</dd>
-        {hours !== null && (
-          <>
-            <dt>AC on</dt>
-            <dd>{p.end.acFrom} → {p.end.acUntil} · {hours.toFixed(2)} h{p.nights > 1 ? '/night' : ''}</dd>
-            <dt>kWh / AC hour</dt>
-            <dd>{(p.perNight / hours).toFixed(3)}</dd>
-          </>
-        )}
+        <dd>{setpoint !== null ? `${setpoint}°C` : '—'}</dd>
+        <dt>AC on</dt>
+        <dd>{hours > 0 ? `${hours.toFixed(1)} h${complete ? '' : ' (some times missing)'}` : 'no times'}</dd>
+        {hours > 0 && complete && (<><dt>kWh / AC hour</dt><dd>{(p.kWh / hours).toFixed(3)}</dd></>)}
         <dt>Outdoor</dt>
         <dd>
```


- [ ] **Step 2: Check**

Run: `npx tsc --noEmit` and then `npx vitest run src`
Expected: no type errors, all tests pass.

- [ ] **Step 3: Try it in the running app**

Tap a day with usage: the sheet shows AC hours, kWh per AC hour and the AC times card. Escape inside the editor closes only the editor. The calendar badge shows the setting of the session.

- [ ] **Step 4: Commit**

```bash
git add -- src/domain/acHours.test.ts src/domain/acHours.ts src/ui/CalendarView.tsx src/ui/DaySheet.tsx
git commit -m "feat(calendar): AC times in the day sheet"
```

## Task 12: Estimate card

The answer to "23°C for N hours", at the top of Findings.

**Files:**
- Modify: `src/App.tsx`
- Modify: `src/styles.css`
- Create: `src/ui/EstimateCard.tsx`
- Modify: `src/ui/FindingsView.tsx`

- [ ] **Step 1: Build the screen**

Change `src/App.tsx`:

```diff
@@ -79,5 +79,5 @@ export default function App() {
         <AddReading key={editing?.id ?? addDate ?? 'new'} readings={readings} sessions={sessions} settings={settings} editing={editing} initialDate={addDate} onDone={() => go('calendar')} />
       )}
-      {tab === 'findings' && <FindingsView periods={periods} observations={observations} excluded={excluded} settings={settings} />}
+      {tab === 'findings' && <FindingsView periods={periods} observations={observations} excluded={excluded} sessions={sessions} settings={settings} now={now} />}
       {tab === 'settings' && <SettingsView readings={readings} sessions={sessions} settings={settings} />}
       <TabBar tab={tab} onChange={go} />
```

Change `src/styles.css`:

```diff
@@ -99,4 +99,6 @@ input[type="checkbox"] { width: 22px; height: 22px; min-height: 0; accent-color:
 .chip { appearance: none; border: 1px solid var(--border); background: var(--surface-2); color: var(--text); border-radius: 999px; padding: 6px 12px; font: 600 0.95rem var(--mono); cursor: pointer; min-height: 36px; }
 .finding .basis { font-size: 0.75rem; color: var(--muted); margin-top: 8px; }
+.stepper { text-align: center; min-width: 0; }
+.estimate { font-size: 1.1rem; }
 .chart { position: relative; height: 210px; }
 .results { list-style: none; padding: 0; margin: 8px 0 0; }
```

Create `src/ui/EstimateCard.tsx`:

```tsx
import { useEffect, useMemo, useState } from 'react';
import { forecastAvg } from '../data/weather';
import { formatTime } from '../domain/dates';
import { chooseModel, estimate, hoursPerStart, MIN_OBSERVATIONS, referenceSetting } from '../domain/model';
import { formatMoney } from '../domain/money';
import type { Observation } from '../domain/observations';
import { lastSetpoint, plannedStart } from '../domain/sessions';
import { mean } from '../domain/stats';
import type { AcSession, Settings } from '../domain/types';

interface Props {
  observations: Observation[];
  sessions: AcSession[];
  settings: Settings;
  now: number;
}

const nightsText = (n: number) => `${n} night${n === 1 ? '' : 's'}`;

function rangeText([lo, hi]: [number, number]): string {
  const [a, b] = [lo.toFixed(1), hi.toFixed(1)];
  return a === b ? 'Usually within 0.1 kWh of that.' : `Usually ${a} to ${b} kWh.`;
}

function medianHours(observations: Observation[], setpoint: number | null): number {
  const hs = observations.filter((o) => o.setpoint === setpoint).map(hoursPerStart).sort((a, b) => a - b);
  return hs.length ? Math.round(hs[Math.floor(hs.length / 2)] * 2) / 2 : 8;
}

export function EstimateCard({ observations, sessions, settings, now }: Props) {
  const reference = referenceSetting(observations);
  const [setpoint, setSetpoint] = useState(reference ?? lastSetpoint(sessions, []) ?? 24);
  const [hours, setHours] = useState(() => Math.max(0.5, medianHours(observations, reference)));
  const [forecast, setForecast] = useState<number | null>(null);

  const choice = useMemo(() => chooseModel(observations, setpoint), [observations, setpoint]);
  const usesHeat = choice?.model.heat ?? false;
  const start = plannedStart(sessions, now);
  const startHour = Math.floor(start / 3_600_000) * 3_600_000; // the forecast is hourly: don't refetch every tick
  const { location } = settings;

  useEffect(() => {
    let current = true;
    setForecast(null);
    if (usesHeat && location) {
      void forecastAvg(location, startHour, hours).then((t) => { if (current) setForecast(t); });
    }
    return () => { current = false; };
  }, [usesHeat, location?.lat, location?.lon, startHour, hours]);

  const recent = observations.filter((o) => o.outdoor !== null).slice(-3).map((o) => o.outdoor as number);
  const outdoor = forecast ?? (recent.length ? mean(recent) : null);
  const result = choice && estimate(choice, hours, usesHeat ? outdoor : null);
  const atSetting = observations.filter((o) => o.setpoint === setpoint);
  const money = (kWh: number) => (settings.pricePerKWh > 0 ? `, ${formatMoney(kWh * settings.pricePerKWh, settings.currency)}` : '');

  return (
    <div className="card stack">
      <h2>What will it use?</h2>
      <div className="row">
        <Stepper label="AC setting" value={setpoint} unit="°C" step={1} min={10} max={35} onChange={setSetpoint} />
        <Stepper label="Hours on" value={hours} unit=" h" step={0.5} min={0.5} max={24} onChange={setHours} />
      </div>
      {choice && result ? (
        <div>
          <p className="estimate">{setpoint}°C for {hours} h: <b>about {result.kWh.toFixed(1)} kWh{money(result.kWh)}</b></p>
          {result.range ? (
            <p className="muted">{rangeText(result.range)} Based on {nightsText(choice.model.nights)}.</p>
          ) : (
            <p className="flag">
              Rough guess: you have {atSetting.length ? nightsText(atSetting.reduce((a, o) => a + o.nights, 0)) : 'no nights'} at {setpoint}°C, so this is based on {choice.model.setpoint}°C.
            </p>
          )}
          {usesHeat && outdoor !== null && (
            <p className="muted">
              Assumes a {formatTime(new Date(start).toISOString())} start and {Math.round(outdoor)}°C outside ({forecast !== null ? 'forecast' : 'recent nights'}).
            </p>
          )}
          {result.warnings.map((w) => <p key={w} className="flag">{w}</p>)}
        </div>
      ) : (
        <p className="muted">{notEnough(setpoint, atSetting.length)}</p>
      )}
    </div>
  );
}

function notEnough(setpoint: number, have: number): string {
  const left = MIN_OBSERVATIONS - have;
  if (left <= 0) return `No usage was measured at ${setpoint}°C, so there is nothing to estimate from.`;
  if (have === 0) return `Not enough data for ${setpoint}°C. Use it for ${MIN_OBSERVATIONS} nights to get an estimate.`;
  return `Not enough data for ${setpoint}°C yet. ${left} more reading${left === 1 ? '' : 's'} with AC times needed.`;
}

interface StepperProps {
  label: string;
  value: number;
  unit: string;
  step: number;
  min: number;
  max: number;
  onChange: (v: number) => void;
}

function Stepper({ label, value, unit, step, min, max, onChange }: StepperProps) {
  return (
    <div className="grow stepper" role="group" aria-label={label}>
      <small className="muted">{label}</small>
      <div className="row">
        <button className="btn icon" aria-label={`Less: ${label}`} disabled={value <= min} onClick={() => onChange(Math.max(min, value - step))}>−</button>
        <b className="num grow" aria-live="polite">{value}{unit}</b>
        <button className="btn icon" aria-label={`More: ${label}`} disabled={value >= max} onClick={() => onChange(Math.min(max, value + step))}>+</button>
      </div>
    </div>
  );
}
```

Change `src/ui/FindingsView.tsx`:

```diff
@@ -7,5 +7,6 @@ import { formatMoney } from '../domain/money';
 import { describeExclusions, type Exclusion, type Observation } from '../domain/observations';
 import type { Period } from '../domain/periods';
-import type { Settings } from '../domain/types';
+import type { AcSession, Settings } from '../domain/types';
+import { EstimateCard } from './EstimateCard';
 
 ChartJS.register(CategoryScale, LinearScale, BarElement, PointElement, LineElement, Tooltip);
@@ -15,8 +16,10 @@ interface Props {
   observations: Observation[];
   excluded: Exclusion[];
+  sessions: AcSession[];
   settings: Settings;
+  now: number;
 }
 
-export function FindingsView({ periods, observations, excluded, settings }: Props) {
+export function FindingsView({ periods, observations, excluded, sessions, settings, now }: Props) {
   const findings = useMemo(
     () => computeFindings(periods, observations, { pricePerKWh: settings.pricePerKWh, currency: settings.currency, today: dateKey(new Date()) }),
@@ -30,4 +33,5 @@ export function FindingsView({ periods, observations, excluded, settings }: Prop
     <div>
       <h1>Findings</h1>
+      <EstimateCard observations={observations} sessions={sessions} settings={settings} now={now} />
       <div className="stats">
         <div className="stat"><small>Nights logged</small><b>{nights}</b></div>
```


- [ ] **Step 2: Check**

Run: `npx tsc --noEmit` and then `npx vitest run src`
Expected: no type errors, all tests pass.

- [ ] **Step 3: Try it in the running app**

With fewer than 3 usable readings, the card says how many are needed. Import a backup with 12 varied nights: it shows kWh, cost, range and number of nights. 2°C away from the usual setting shows "Rough guess", and 4°C away shows "Not enough data". Check that nothing scrolls sideways at 390 px.

- [ ] **Step 4: Commit**

```bash
git add -- src/App.tsx src/styles.css src/ui/EstimateCard.tsx src/ui/FindingsView.tsx
git commit -m "feat(findings): tonight's estimate"
```

## Task 13: Final check

- [x] **Step 1: Run everything**

Run: `npx vitest run` (includes the OCR photo tests, about 15 s) and then `npm run build`
Expected: all tests pass, the build succeeds.

- [x] **Step 2: Check the upgrade with real version 1 data**

In a browser, open the app as built from commit `ada7d18`. Add two readings a day apart, the second with an on/off time. Then open the new build on the same origin.
Expected: both readings are still there, and the day sheet lists one AC time matching the old on/off times.

- [x] **Step 3: Walk through the whole flow at 390 px wide**

1. Turn the AC on with an off time, then edit it and turn it off.
2. Add a reading by hand with "Same as last night".
3. Open the day sheet, and edit and delete an AC time.
4. Check the estimate card with no data, 3 readings and 12 readings.
5. Set the start of a session with no off time to 15 hours ago. The card asks "Is the AC still on?", and **Still on** hides the question.
6. Export a backup, replace all data with it, and confirm the sessions came back. Import it again with **Merge**, and confirm nothing is duplicated.
7. Repeat steps 1 and 4 in dark mode.

Expected: no console errors and no sideways scrolling.

- [x] **Step 4: Compare with the spec**

Read the spec section by section and note anything missing or different. Fix it, or report it to the user.

## Changes after review

The code blocks above are the first version. The review and the browser check led to these later commits, so the repository is the reference:

- `useNow` returns the live time, so the AC card reacts to a tap at once.
- The version 2 upgrade skips readings with an unusable date instead of failing.
- The weather sync checks that a period or session hasn't changed before storing a temperature, and fetches again if it has.
- Merging a version 1 backup keeps AC times that were corrected after the upgrade.
- Periods with under 30 minutes of AC are left out, and hours per start ignore periods without a start.
- A reading keeps the exact time it was taken.
- Session editor: settings from 10 to 35°C, a second tap to delete, focus handling, and messages for failed saves. New files: `src/ui/DeleteButton.tsx`, `useAction.ts`, `useDialogFocus.ts`.
- Final check (Task 13): the version 1 upgrade and the 390 px walkthrough passed in light and dark mode, with no console errors and no sideways scrolling. The spec comparison then led to these changes:
  - A rough guess warns about outdoor temperature using the shifted temperature.
  - The AC card labels a rough "usage so far".
  - Cost-per-hour points are shown at the mean outdoor temperature when the heat term is in use.
  - More domain tests.
  - Spec notes for three deliberate rules.
