import { describe, expect, it } from 'vitest';
import { morningOf } from './dates';
import { buildPeriods } from './periods';
import { ribbonSegments } from './ribbons';
import type { Reading } from './types';

const at = (y: number, m: number, d: number, h = 8, min = 0) => new Date(y, m - 1, d, h, min).toISOString();
const R = (id: string, takenAt: string, kWh: number): Reading => ({
  id, takenAt, kWh, acSetpoint: null, outdoorAvg: null, outdoorMax: null, photoThumb: null, note: '', isReset: false,
});
// December 2026 starts on a Tuesday, so lead = 1: the 1st is grid cell 1, the 7th is cell 7 (row 1, col 0).
const MONTH = '2026-12';
const segs = (rs: Reading[], month = MONTH) => ribbonSegments(buildPeriods(rs), month);

describe('ribbonSegments', () => {
  it('draws one night from the evening half of day A to the morning half of day B', () => {
    const [s, ...rest] = segs([R('a', at(2026, 12, 8), 10), R('b', at(2026, 12, 9), 12)]);
    expect(rest).toEqual([]);
    expect(s).toMatchObject({ id: 'b', row: 1, capStart: true, capEnd: true, nights: 1, endDate: '2026-12-09', kWh: 2 });
    expect(s.x0).toBeCloseTo(1.6); // Tue 8 is col 1
    expect(s.x1).toBeCloseTo(2.4); // Wed 9 is col 2
  });

  it('spans a multi-night reading as one ribbon', () => {
    const [s, ...rest] = segs([R('a', at(2026, 12, 8), 10), R('b', at(2026, 12, 11), 16)]);
    expect(rest).toEqual([]);
    expect(s).toMatchObject({ nights: 3, perNight: 2, endDate: '2026-12-11' });
    expect(s.x0).toBeCloseTo(1.6); // evening of Tue 8
    expect(s.x1).toBeCloseTo(4.4); // morning of Fri 11
  });

  it('draws a reading closed on the same date inside that one cell', () => {
    const [s] = segs([R('a', at(2026, 12, 9, 8), 10), R('b', at(2026, 12, 9, 20), 11)]);
    expect(s.row).toBe(1);
    expect(s.x0).toBeCloseTo(2.1);
    expect(s.x1).toBeCloseTo(2.9);
  });

  it('splits a ribbon that crosses a week boundary', () => {
    const [a, b] = segs([R('a', at(2026, 12, 13), 10), R('b', at(2026, 12, 14), 12)]); // Sun 13 -> Mon 14
    expect(a).toMatchObject({ row: 1, capStart: true, capEnd: false });
    expect(a.x0).toBeCloseTo(6.6);
    expect(a.x1).toBeCloseTo(7);
    expect(b).toMatchObject({ row: 2, capStart: false, capEnd: true });
    expect(b.x0).toBeCloseTo(0);
    expect(b.x1).toBeCloseTo(0.4);
  });

  it('clips a ribbon that runs past the end of the month', () => {
    const out = segs([R('a', at(2026, 12, 30), 10), R('b', at(2027, 1, 2), 16)]);
    expect(out.every((s) => s.row <= 4)).toBe(true);
    expect(out[out.length - 1].capEnd).toBe(false);
  });

  it('shows the tail of a ribbon that started in the previous month', () => {
    const out = segs([R('a', at(2026, 11, 29), 10), R('b', at(2026, 12, 2), 16)]);
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ row: 0, capStart: false, capEnd: true });
    expect(out[0].x0).toBeCloseTo(1); // clipped to the first real day cell (Dec 1 is col 1)
  });

  it('scales height by kWh per night across visible periods', () => {
    const out = segs([R('a', at(2026, 12, 3), 10), R('b', at(2026, 12, 4), 11), R('c', at(2026, 12, 5), 14)]);
    expect(out.map((s) => s.t)).toEqual([0, 1]);
    expect(segs([R('a', at(2026, 12, 3), 10), R('b', at(2026, 12, 4), 11)])[0].t).toBe(0.5);
  });

  it('returns nothing without periods in view', () => {
    expect(segs([])).toEqual([]);
    expect(segs([R('a', at(2026, 10, 3), 10), R('b', at(2026, 10, 4), 11)])).toEqual([]);
  });
});

describe('morningOf', () => {
  it('is 07:30 local on the date', () => {
    const d = new Date(morningOf('2026-12-08'));
    expect([d.getFullYear(), d.getMonth(), d.getDate(), d.getHours(), d.getMinutes()]).toEqual([2026, 11, 8, 7, 30]);
  });
});
