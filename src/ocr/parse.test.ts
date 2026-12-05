import { describe, expect, it } from 'vitest';
import { checkPlausibility, parseMeterText } from './parse';

describe('parseMeterText', () => {
  it('parses a normal reading', () => {
    expect(parseMeterText('5.688')).toEqual({ kWh: 5.688, decimalInserted: false });
    expect(parseMeterText('123.45')).toEqual({ kWh: 123.45, decimalInserted: false });
  });

  it('inserts the decimal after the first digit for 4 bare digits', () => {
    expect(parseMeterText('5688')).toEqual({ kWh: 5.688, decimalInserted: true });
  });

  it('rejects unreadable text', () => {
    for (const t of [null, '', '?.68?', '5.6.8', '12345678']) expect(parseMeterText(t).kWh).toBeNull();
  });
});

describe('parseMeterText with a previous reading', () => {
  it('picks XX.XX when the previous reading says so', () => {
    expect(parseMeterText('1095', 5.688)).toEqual({ kWh: 10.95, decimalInserted: true });
  });

  it('keeps X.XXX without a previous reading', () => {
    expect(parseMeterText('1095')).toEqual({ kWh: 1.095, decimalInserted: true });
    expect(parseMeterText('1095', null)).toEqual({ kWh: 1.095, decimalInserted: true });
  });

  it('prefers the smallest candidate at or above the previous reading', () => {
    expect(parseMeterText('5712', 5.688)).toEqual({ kWh: 5.712, decimalInserted: true });
  });

  it('can pick XXX.X for large previous readings', () => {
    expect(parseMeterText('1002', 99.5)).toEqual({ kWh: 100.2, decimalInserted: true });
  });

  it('picks the closest candidate when none reaches the previous reading', () => {
    expect(parseMeterText('1234', 5000)).toEqual({ kWh: 123.4, decimalInserted: true });
  });
});

describe('checkPlausibility', () => {
  const prev = { kWh: 5, takenAt: '2026-12-03T00:00:00.000Z' };
  const next = '2026-12-04T00:00:00.000Z';

  it('accepts a normal increase', () => {
    expect(checkPlausibility(5.688, prev, next)).toEqual([]);
  });

  it('flags a value lower than the previous reading', () => {
    expect(checkPlausibility(4.9, prev, next)).toEqual(['lower-than-previous']);
  });

  it('flags a jump above 30 kWh per elapsed day', () => {
    expect(checkPlausibility(40, prev, next)).toEqual(['too-large-jump']);
    expect(checkPlausibility(40, prev, '2026-12-05T00:00:00.000Z')).toEqual([]);
  });

  it('has nothing to compare for the first reading', () => {
    expect(checkPlausibility(5, null, next)).toEqual([]);
  });
});
