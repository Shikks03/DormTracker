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

  it('treats period time as [start, end): a session starting exactly at a photo belongs to the later period', () => {
    const rs = [R('a', at(3, 8), 5), R('b', at(4, 5), 8), R('c', at(5, 8), 11)];
    const { observations } = run(rs, [S(at(3, 22), at(4, 5)), S(at(4, 5), at(4, 7)), S(at(4, 22), at(5, 6))]);
    expect(observations.map((o) => [o.periodId, o.hours, o.starts])).toEqual([['b', 7, 1], ['c', 10, 2]]);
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

  it('leaves out periods with under 30 minutes of AC, such as the tail after a morning photo', () => {
    const rs = [R('a', at(4, 7, 30), 5), R('b', at(4, 21), 5.02)];
    expect(run(rs, [S(at(3, 22), at(4, 7, 33))]).excluded).toEqual([{ periodId: 'b', reason: 'short' }]);
    expect(run(rs, [S(at(4, 13), at(4, 13, 29))]).excluded).toEqual([{ periodId: 'b', reason: 'short' }]);
    expect(run(rs, [S(at(4, 13), at(4, 13, 30))]).observations).toHaveLength(1);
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
