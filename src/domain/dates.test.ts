import { describe, expect, it } from 'vitest';
import { addDays, addMonths, dateKey, daysInMonth, fromLocalInput, fromLocalInputOr, nightsBetween, toLocalInput } from './dates';

const at = (y: number, m: number, d: number, h = 0, min = 0) => new Date(y, m - 1, d, h, min).toISOString();

describe('dates', () => {
  it('formats local date keys', () => {
    expect(dateKey(new Date(2026, 0, 5))).toBe('2026-01-05');
  });

  it('adds days across month and year ends', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28');
  });

  it('counts days in month and adds months', () => {
    expect(daysInMonth('2026-02')).toBe(28);
    expect(daysInMonth('2028-02')).toBe(29);
    expect(addMonths('2026-01', -1)).toBe('2025-12');
  });

  it('morning-to-morning covers the previous night', () => {
    expect(nightsBetween(at(2026, 12, 3, 8), at(2026, 12, 4, 8, 1))).toEqual(['2026-12-03']);
  });

  it('evening-to-evening covers the night of the first evening', () => {
    expect(nightsBetween(at(2026, 12, 3, 21), at(2026, 12, 4, 21))).toEqual(['2026-12-03']);
  });

  it('skipped days cover several nights', () => {
    expect(nightsBetween(at(2026, 12, 1, 8), at(2026, 12, 4, 8))).toEqual(['2026-12-01', '2026-12-02', '2026-12-03']);
  });

  it('same-day readings cover no night', () => {
    expect(nightsBetween(at(2026, 12, 3, 8), at(2026, 12, 3, 20))).toEqual([]);
  });

  it('includes an anchor exactly at the end time', () => {
    expect(nightsBetween(at(2026, 12, 3, 20), at(2026, 12, 4, 3))).toEqual(['2026-12-03']);
  });

  it('round-trips datetime-local values', () => {
    const iso = at(2026, 12, 4, 8, 1);
    expect(toLocalInput(iso)).toBe('2026-12-04T08:01');
    expect(fromLocalInput('2026-12-04T08:01')).toBe(iso);
  });
  it('keeps the seconds of a time that was not changed', () => {
    const exact = new Date(2026, 11, 4, 8, 1, 42, 7).toISOString();
    expect(fromLocalInputOr('2026-12-04T08:01', exact)).toBe(exact);
    expect(fromLocalInputOr('2026-12-04T08:02', exact)).toBe(at(2026, 12, 4, 8, 2));
    expect(fromLocalInputOr('2026-12-04T08:01', null)).toBe(at(2026, 12, 4, 8, 1));
  });
});
