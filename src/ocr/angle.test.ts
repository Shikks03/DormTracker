import { describe, expect, it } from 'vitest';
import { normalizeAngle, rotateQuarter, splitAngle } from './angle';

describe('normalizeAngle', () => {
  it('maps into (-180, 180]', () => {
    expect(normalizeAngle(0)).toBe(0);
    expect(normalizeAngle(180)).toBe(180);
    expect(normalizeAngle(-180)).toBe(180);
    expect(normalizeAngle(195)).toBe(-165);
    expect(normalizeAngle(-195)).toBe(165);
    expect(normalizeAngle(360)).toBe(0);
    expect(normalizeAngle(540)).toBe(180);
    expect(normalizeAngle(-90)).toBe(-90);
  });
});

describe('splitAngle', () => {
  it('splits small angles into quarter 0 plus tilt', () => {
    expect(splitAngle(16)).toEqual({ quarter: 0, tilt: 16 });
    expect(splitAngle(0)).toEqual({ quarter: 0, tilt: 0 });
  });
  it('splits angles past 180', () => {
    expect(splitAngle(195)).toEqual({ quarter: 180, tilt: 15 });
  });
  it('splits negative angles', () => {
    expect(splitAngle(-100)).toEqual({ quarter: -90, tilt: -10 });
  });
  it('handles the edges at 45, 180 and -180', () => {
    const a = splitAngle(45);
    expect(Math.abs(a.tilt)).toBe(45);
    expect(normalizeAngle(a.quarter + a.tilt)).toBe(45);
    const b = splitAngle(-45);
    expect(Math.abs(b.tilt)).toBe(45);
    expect(normalizeAngle(b.quarter + b.tilt)).toBe(-45);
    expect(splitAngle(180)).toEqual({ quarter: 180, tilt: 0 });
    expect(splitAngle(-180)).toEqual({ quarter: 180, tilt: 0 });
  });
  it('always recombines to the same angle with tilt in [-45, 45]', () => {
    for (let a = -179.5; a <= 180; a += 0.5) {
      const { quarter, tilt } = splitAngle(a);
      expect(Math.abs(tilt)).toBeLessThanOrEqual(45);
      expect(Math.abs(quarter % 90)).toBe(0);
      expect(normalizeAngle(quarter + tilt)).toBeCloseTo(a, 9);
    }
  });
});

describe('rotateQuarter', () => {
  it('adds 90 per step and wraps', () => {
    expect(rotateQuarter(0, 1)).toBe(90);
    expect(rotateQuarter(0, -1)).toBe(-90);
    expect(rotateQuarter(90, 1)).toBe(180);
    expect(rotateQuarter(180, 1)).toBe(-90);
    expect(rotateQuarter(-90, -1)).toBe(180);
    expect(rotateQuarter(16, 1)).toBe(106);
  });
});
