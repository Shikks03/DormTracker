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
