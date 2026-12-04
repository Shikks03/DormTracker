import { describe, expect, it } from 'vitest';
import { buildPeriods, periodsByDate, previousReading } from './periods';
import type { Reading } from './types';

const at = (y: number, m: number, d: number, h = 0, min = 0) => new Date(y, m - 1, d, h, min).toISOString();
const R = (id: string, takenAt: string, kWh: number, extra: Partial<Reading> = {}): Reading => ({
  id, takenAt, kWh, acSetpoint: null, outdoorAvg: null, outdoorMax: null, photoThumb: null, note: '', isReset: false, ...extra,
});

describe('buildPeriods', () => {
  it('returns nothing for zero or one reading', () => {
    expect(buildPeriods([])).toEqual([]);
    expect(buildPeriods([R('a', at(2026, 12, 3, 8), 5)])).toEqual([]);
  });

  it('computes the delta between consecutive readings', () => {
    const [p] = buildPeriods([R('a', at(2026, 12, 3, 8), 5), R('b', at(2026, 12, 4, 8), 5.688)]);
    expect(p.id).toBe('b');
    expect(p.kWh).toBe(0.688);
    expect(p.hours).toBe(24);
    expect(p.nights).toBe(1);
    expect(p.perNight).toBe(0.688);
    expect(p.dates).toEqual(['2026-12-03']);
    expect(p.nightDate).toBe('2026-12-03');
    expect(p.reset).toBe(false);
  });

  it('sorts unsorted input by time', () => {
    const ps = buildPeriods([R('c', at(2026, 12, 5, 8), 7), R('a', at(2026, 12, 3, 8), 5), R('b', at(2026, 12, 4, 8), 6)]);
    expect(ps.map((p) => p.id)).toEqual(['b', 'c']);
  });

  it('treats a drop as a meter reset', () => {
    const [p] = buildPeriods([R('a', at(2026, 12, 3, 8), 5.688), R('b', at(2026, 12, 4, 8), 1.2)]);
    expect(p.kWh).toBe(1.2);
    expect(p.reset).toBe(true);
  });

  it('honours an explicit reset flag', () => {
    const [p] = buildPeriods([R('a', at(2026, 12, 3, 8), 5), R('b', at(2026, 12, 4, 8), 6, { isReset: true })]);
    expect(p.kWh).toBe(6);
    expect(p.reset).toBe(true);
  });

  it('spreads skipped days over several nights', () => {
    const [p] = buildPeriods([R('a', at(2026, 12, 1, 8), 5), R('b', at(2026, 12, 4, 8), 8)]);
    expect(p.nights).toBe(3);
    expect(p.perNight).toBe(1);
    expect(p.dates).toEqual(['2026-12-01', '2026-12-02', '2026-12-03']);
    expect(p.nightDate).toBe('2026-12-03');
  });

  it('attributes same-day daytime use to that date', () => {
    const [p] = buildPeriods([R('a', at(2026, 12, 3, 8), 5), R('b', at(2026, 12, 3, 20), 5.5)]);
    expect(p.dates).toEqual(['2026-12-03']);
    expect(p.nights).toBe(1);
  });
});

describe('periodsByDate', () => {
  it('maps each covered date to its periods, allowing several per date', () => {
    const ps = buildPeriods([
      R('a', at(2026, 12, 3, 8), 5),
      R('b', at(2026, 12, 3, 20), 5.5),
      R('c', at(2026, 12, 4, 8), 6),
    ]);
    const m = periodsByDate(ps);
    expect(m.get('2026-12-03')?.map((p) => p.id)).toEqual(['b', 'c']);
  });
});

describe('previousReading', () => {
  it('finds the latest reading before a time, skipping an excluded id', () => {
    const rs = [R('a', at(2026, 12, 3, 8), 5), R('b', at(2026, 12, 4, 8), 6), R('c', at(2026, 12, 5, 8), 7)];
    expect(previousReading(rs, at(2026, 12, 4, 20))?.id).toBe('b');
    expect(previousReading(rs, at(2026, 12, 4, 20), 'b')?.id).toBe('a');
    expect(previousReading(rs, at(2026, 12, 1, 8))).toBeNull();
  });
});
