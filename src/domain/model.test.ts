import { describe, expect, it } from 'vitest';
import { buildModel, chooseModel, estimate, referenceSetting, usualHours } from './model';
import type { Observation } from './observations';

let n = 0;
const O = (o: Partial<Observation> & { kWh: number; hours: number }): Observation => ({
  periodId: `p${++n}`, nightDate: `2026-12-${String((n % 28) + 1).padStart(2, '0')}`, nights: 1, starts: 1, setpoint: 23, outdoor: null, ...o,
});
// Small fixed wobble, so fits are never exact and the levels have to earn their place.
const WOBBLE = [0.03, -0.04, 0.02, -0.01, 0.04, -0.03, 0.01, -0.02, 0.03, -0.03, 0.02, -0.02];
const HOURS = [5, 9, 6, 8, 7, 10, 5.5, 8.5, 6.5, 9.5, 7.5, 6];
const TEMPS = [26, 28, 29, 25.5, 27, 26.5, 28.5, 25, 27.5, 29.5, 26, 28];
const nightsOf = (count: number, f: (i: number) => Partial<Observation> & { kWh: number; hours: number }) =>
  Array.from({ length: count }, (_, i) => O(f(i)));

describe('hours per start', () => {
  it('ignores periods where the AC was already on', () => {
    const nights = nightsOf(6, (i) => ({ kWh: 3 + WOBBLE[i], hours: 8 }));
    const tail = O({ kWh: 0.8, hours: 2, starts: 0 });
    expect(buildModel([...nights, tail], 23)!.hoursRange).toEqual([8, 8]);
    expect(buildModel([tail, tail, tail], 23)!.hoursRange).toEqual([2, 2]);
    expect(usualHours([...nights, tail, tail, tail, tail, tail, tail, tail], 23)).toBe(8);
  });

  it('gives the median to the nearest half hour', () => {
    expect(usualHours([O({ kWh: 1, hours: 5 }), O({ kWh: 1, hours: 10 })], 23)).toBe(7.5);
    expect(usualHours([O({ kWh: 1, hours: 5 }), O({ kWh: 1, hours: 6.2 }), O({ kWh: 1, hours: 10 })], 23)).toBe(6);
    expect(usualHours([O({ kWh: 1, hours: 30 })], 23)).toBe(24);
    expect(usualHours([], null)).toBe(8);
  });
});

describe('average level', () => {
  it('needs 3 observations at the setting', () => {
    const two = nightsOf(2, () => ({ kWh: 3, hours: 8 }));
    expect(buildModel(two, 23)).toBeNull();
    expect(buildModel([...two, O({ kWh: 3, hours: 8, setpoint: 25 })], 23)).toBeNull();
  });

  it('is total kWh over total hours', () => {
    const m = buildModel([O({ kWh: 2, hours: 5 }), O({ kWh: 4, hours: 10 }), O({ kWh: 6, hours: 15, nights: 2, starts: 2 })], 23)!;
    expect(m).toMatchObject({ hasStart: false, heat: false, count: 3, nights: 4 });
    expect(m.perHour).toBeCloseTo(0.4);
  });

  it('is null when nothing was used', () => {
    expect(buildModel(nightsOf(4, () => ({ kWh: 0, hours: 8 })), 23)).toBeNull();
  });
});

describe('start + hours level', () => {
  const make = (count: number, hours = HOURS) => nightsOf(count, (i) => ({ hours: hours[i], kWh: 0.8 + 0.3 * hours[i] + WOBBLE[i] }));

  it('recovers a known start cost and hourly cost', () => {
    const m = buildModel(make(12), 23)!;
    expect(m.hasStart).toBe(true);
    expect(Math.abs(m.start - 0.8)).toBeLessThan(0.15);
    expect(Math.abs(m.perHour - 0.3)).toBeLessThan(0.02);
  });

  it('needs 6 observations', () => {
    expect(buildModel(make(5), 23)!.hasStart).toBe(false);
    expect(buildModel(make(6), 23)!.hasStart).toBe(true);
  });

  it('needs hours that vary by 2', () => {
    const narrow = (w: number) => make(6, [6, 6 + w, 6 + w / 2, 6, 6 + w, 6 + w / 2]);
    expect(buildModel(narrow(1.9), 23)!.hasStart).toBe(false);
    expect(buildModel(narrow(2), 23)!.hasStart).toBe(true);
  });

  it('is not used for a negative start cost', () => {
    const obs = nightsOf(12, (i) => ({ hours: HOURS[i], kWh: -0.8 + 0.5 * HOURS[i] + WOBBLE[i] }));
    expect(buildModel(obs, 23)!.hasStart).toBe(false);
  });

  it('is not used when only noise separates the nights', () => {
    const noise = [0.5, -0.4, -0.5, 0.4, 0.3, -0.5, -0.3, 0.5, 0.4, -0.2, -0.4, 0.2];
    const m = buildModel(nightsOf(12, (i) => ({ hours: HOURS[i], kWh: 0.4 * HOURS[i] + noise[i], outdoor: TEMPS[i] })), 23)!;
    expect(m).toMatchObject({ hasStart: false, heat: false });
  });
});

describe('heat level', () => {
  const make = (count: number, temps: (number | null)[] = TEMPS) =>
    nightsOf(count, (i) => ({
      hours: HOURS[i], outdoor: temps[i], kWh: 0.8 + 0.3 * HOURS[i] + 0.04 * HOURS[i] * ((temps[i] ?? 27) - 27) + WOBBLE[i],
    }));

  it('recovers a known heat effect, and a start cost the weather was hiding', () => {
    const m = buildModel(make(12), 23)!;
    expect(m).toMatchObject({ hasStart: true, heat: true });
    expect(Math.abs(m.perDegreeHour - 0.04)).toBeLessThan(0.005);
    expect(Math.abs(estimate({ model: m, shift: 0, rough: false }, 8, 29).kWh - 3.84)).toBeLessThan(0.1);
  });

  it('needs 10 observations with temperatures', () => {
    expect(buildModel(make(9), 23)!.heat).toBe(false);
    expect(buildModel(make(10), 23)!.heat).toBe(true);
    const m = buildModel(make(12, [null, null, null, ...TEMPS.slice(3)]), 23)!;
    expect(m.heat).toBe(false);
  });

  it('needs temperatures that vary by 2 degrees', () => {
    const scaled = (w: number) => TEMPS.map((t) => 27 + ((t - 25) / 4.5) * w);
    const strong = (temps: number[]) =>
      nightsOf(12, (i) => ({ hours: HOURS[i], outdoor: temps[i], kWh: 0.8 + 0.3 * HOURS[i] + 0.2 * HOURS[i] * (temps[i] - 28) }));
    expect(buildModel(strong(scaled(1.9)), 23)!.heat).toBe(false);
    expect(buildModel(strong(scaled(2)), 23)!.heat).toBe(true);
  });
});

describe('estimate', () => {
  it('gives a range from how far off past nights were', () => {
    const m = buildModel([O({ kWh: 2, hours: 8 }), O({ kWh: 3, hours: 8 }), O({ kWh: 4, hours: 8 })], 23)!;
    const e = estimate({ model: m, shift: 0, rough: false }, 8, null);
    expect(e.kWh).toBeCloseTo(3);
    // Predicted from the other two, the outer nights are 1.5 kWh off.
    expect(e.range![0]).toBeCloseTo(1.5);
    expect(e.range![1]).toBeCloseTo(4.5);
    expect(e.warnings).toEqual([]);
  });

  it('never goes below zero', () => {
    const m = buildModel([O({ kWh: 0.1, hours: 8 }), O({ kWh: 0.1, hours: 8 }), O({ kWh: 6, hours: 8 })], 23)!;
    expect(estimate({ model: m, shift: 0, rough: false }, 8, null).range![0]).toBe(0);
  });

  it('warns outside the logged hours and temperatures', () => {
    const obs = nightsOf(12, (i) => ({ hours: HOURS[i], outdoor: TEMPS[i], kWh: 0.8 + 0.3 * HOURS[i] + 0.04 * HOURS[i] * (TEMPS[i] - 27) + WOBBLE[i] }));
    const c = chooseModel(obs, 23)!;
    expect(estimate(c, 8, 27).warnings).toEqual([]);
    expect(estimate(c, 12, 27).warnings).toEqual(["You've logged 5 to 10 h at 23°C, so 12 h is a stretch."]);
    expect(estimate(c, 8, 33).warnings).toEqual(['Tonight is hotter than any night in your data.']);
    expect(estimate(c, 8, 20).warnings).toEqual(['Tonight is cooler than any night in your data.']);
  });
});

describe('range', () => {
  it('is the 80th percentile of the misses per hour, by nearest rank', () => {
    // Equal hours, so each night is predicted by the mean of the other four: misses 3.75, 2.5, 1.25, 0 and 7.5 kWh.
    const m = buildModel([1, 2, 3, 4, 10].map((kWh) => O({ kWh, hours: 8 })), 23)!;
    expect(m.missPerHour).toBeCloseTo(3.75 / 8, 10); // the 4th of 5 (ceil(0.8 * 5) = 4), not the largest
  });
});

describe('settings with little data', () => {
  const heat = nightsOf(12, (i) => ({ hours: HOURS[i], outdoor: TEMPS[i], kWh: 0.8 + 0.3 * HOURS[i] + 0.04 * HOURS[i] * (TEMPS[i] - 27) + WOBBLE[i] }));

  it('guesses from the reference setting, up to 3 degrees away', () => {
    const c = chooseModel(heat, 25)!;
    expect(c).toMatchObject({ rough: true, shift: -2 });
    const warmer = estimate(c, 8, 27);
    expect(warmer.range).toBeNull();
    expect(warmer.kWh).toBeCloseTo(estimate(chooseModel(heat, 23)!, 8, 25).kWh);
    expect(warmer.kWh).toBeLessThan(estimate(chooseModel(heat, 23)!, 8, 27).kWh);
    expect(estimate(c, 8, null).kWh).toBeLessThan(estimate(chooseModel(heat, 23)!, 8, null).kWh);
    expect(chooseModel(heat, 26)).not.toBeNull();
    expect(chooseModel(heat, 26.5)).toBeNull();
  });

  it('checks a rough guess against the shifted temperature', () => {
    const cooler = chooseModel(heat, 25)!; // shift -2, so 26 outdoors is treated like 24
    expect(estimate(cooler, 8, 26).warnings).toEqual(['Tonight is cooler than any night in your data.']);
    expect(estimate(cooler, 8, 30).warnings).toEqual([]); // 30 is above the range, but 28 is not
    const hotter = chooseModel(heat, 21)!; // shift +2, so 28 outdoors is treated like 30
    expect(estimate(hotter, 8, 28).warnings).toEqual(['Tonight is hotter than any night in your data.']);
  });

  it('gives no guess when the setting has 3 observations but no usable model', () => {
    const own = nightsOf(3, () => ({ kWh: 0, hours: 8, setpoint: 25 }));
    expect(buildModel([...heat, ...own], 25)).toBeNull();
    expect(chooseModel([...heat, ...own], 25)).toBeNull();
  });

  it('gives no guess without a known heat effect', () => {
    expect(chooseModel(nightsOf(4, () => ({ kWh: 3, hours: 8 })), 25)).toBeNull();
  });

  it('uses the setting itself once it has 3 observations', () => {
    const own = nightsOf(3, () => ({ kWh: 2, hours: 8, setpoint: 25 }));
    expect(chooseModel([...heat, ...own], 25)).toMatchObject({ rough: false, shift: 0, model: { setpoint: 25 } });
  });
});

describe('referenceSetting', () => {
  it('is the most used setting, then the most recent', () => {
    expect(referenceSetting([])).toBeNull();
    const a = (setpoint: number, nightDate: string) => O({ kWh: 1, hours: 1, setpoint, nightDate });
    expect(referenceSetting([a(23, '2026-12-01'), a(23, '2026-12-02'), a(25, '2026-12-03')])).toBe(23);
    expect(referenceSetting([a(23, '2026-12-01'), a(25, '2026-12-03')])).toBe(25);
  });
});
