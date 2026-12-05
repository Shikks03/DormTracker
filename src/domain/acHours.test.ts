import { describe, expect, it } from 'vitest';
import { acHours } from './acHours';

describe('acHours', () => {
  it('counts across midnight', () => {
    expect(acHours('22:30', '06:45')).toBe(8.25);
    expect(acHours('23:00', '07:00')).toBe(8);
  });
  it('counts within the same day', () => {
    expect(acHours('13:00', '15:30')).toBe(2.5);
  });
  it('treats equal times as a full day', () => {
    expect(acHours('07:30', '07:30')).toBe(24);
  });
  it('is null when a time is missing or malformed', () => {
    expect(acHours(null, '06:00')).toBeNull();
    expect(acHours('22:00', undefined)).toBeNull();
    expect(acHours('', '06:00')).toBeNull();
    expect(acHours('25:00', '06:00')).toBeNull();
  });
});
