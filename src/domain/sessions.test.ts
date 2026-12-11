import { describe, expect, it } from 'vitest';
import { buildPeriods } from './periods';
import {
  isForgotten, lastSetpoint, missingNights, nextClock, overlapHours, parseSetpoint, periodAcHours, periodSetpoint, plannedStart,
  runningSession, sameAsLastNight, sessionProblem, sessionsBetween, setpointProblem,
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
  it('accepts only believable settings', () => {
    expect(['23', ' 22,5 ', '10', '35'].map(parseSetpoint)).toEqual([23, 22.5, 10, 35]);
    expect(['', ' ', '2', '230', 'cool', '35.5'].map(parseSetpoint)).toEqual([null, null, null, null, null, null]);
    expect(['', '2', '23', '230'].map((t) => setpointProblem(t) !== null)).toEqual([false, false, false, true]);
  });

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
