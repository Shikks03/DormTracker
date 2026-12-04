import { describe, expect, it } from 'vitest';
import { linearRegression, mean, round } from './stats';
import { formatMoney } from './money';

describe('stats', () => {
  it('rounds to 3 decimals by default', () => {
    expect(round(0.68800000001)).toBe(0.688);
    expect(round(1.23456, 2)).toBe(1.23);
  });

  it('computes mean', () => {
    expect(mean([1, 2, 3])).toBe(2);
    expect(mean([])).toBeNaN();
  });

  it('fits a perfect line', () => {
    const r = linearRegression([{ x: 1, y: 3 }, { x: 2, y: 5 }, { x: 3, y: 7 }]);
    expect(r.slope).toBeCloseTo(2);
    expect(r.intercept).toBeCloseTo(1);
    expect(r.r2).toBeCloseTo(1);
  });

  it('returns zero slope and r2 for constant x', () => {
    const r = linearRegression([{ x: 1, y: 3 }, { x: 1, y: 5 }]);
    expect(r.slope).toBe(0);
    expect(r.r2).toBe(0);
  });
});

describe('money', () => {
  it('formats a valid currency', () => {
    expect(formatMoney(12.5, 'USD')).toContain('12.50');
  });

  it('falls back for an invalid currency code', () => {
    expect(formatMoney(12.5, 'NOPE')).toBe('12.50 NOPE');
  });
});
