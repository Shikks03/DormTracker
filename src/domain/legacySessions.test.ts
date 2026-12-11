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
