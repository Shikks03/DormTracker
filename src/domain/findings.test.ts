import { describe, expect, it } from 'vitest';
import { computeFindings, costFinding, extremes, heatEffect, hourCost, setpointByHeat, setpointComparison, trend } from './findings';
import type { Observation } from './observations';
import type { Period } from './periods';
import type { Reading } from './types';

let n = 0;
function P(o: { kWh: number; nights?: number; sp?: number | null; out?: number | null; date?: string }): Period {
  const nights = o.nights ?? 1;
  const end: Reading = {
    id: `r${++n}`, takenAt: '2026-12-04T00:00:00.000Z', kWh: 0, acSetpoint: o.sp ?? null, outdoorAvg: o.out ?? null,
    outdoorMax: o.out ?? null, photoThumb: null, note: '', isReset: false,
  };
  const date = o.date ?? '2026-12-03';
  return { id: end.id, start: end, end, kWh: o.kWh, hours: 24 * nights, nights, perNight: o.kWh / nights, nightDate: date, dates: [date], reset: false };
}

let k = 0;
const O = (o: Partial<Observation> & { kWh: number }): Observation => ({
  periodId: `o${++k}`, nightDate: '2026-12-03', nights: 1, hours: 10, starts: 1, setpoint: 23, outdoor: null, ...o,
});
const times = (count: number, o: Partial<Observation> & { kWh: number }) => Array.from({ length: count }, () => O(o));

describe('hourCost', () => {
  const free = { pricePerKWh: 0, currency: 'USD' };

  it('is hidden until the usual setting has 3 observations', () => {
    expect(hourCost(times(2, { kWh: 3 }), free)).toBeNull();
  });

  it('gives an average per hour at first', () => {
    const f = hourCost(times(3, { kWh: 4, nights: 2 }), { pricePerKWh: 10, currency: 'USD' })!;
    expect(f.text).toMatch(/^At 23°C the AC uses about 0\.40 kWh \(.*4\.00.*\) per hour\.$/);
    expect(f.basis).toBe(6);
    expect(f.chart).toBeUndefined(); // every night had the same hours
  });

  it('separates the start from the hours and draws single-start nights only', () => {
    const obs = [5, 6, 7, 8, 9, 10].map((h) => O({ hours: h, kWh: 1 + 0.3 * h }));
    const f = hourCost([...obs, O({ hours: 12, starts: 2, kWh: 5.6 })], free)!;
    expect(f.text).toBe('At 23°C, each extra hour adds about 0.30 kWh. Starting the AC adds about 1.00 kWh.');
    expect(f.chart).toMatchObject({ kind: 'scatter', xLabel: 'AC hours' });
    expect(f.chart?.kind === 'scatter' && f.chart.points).toHaveLength(6);
  });
});

describe('hourCost with a heat effect', () => {
  const HOURS = [5, 9, 6, 8, 7, 10, 5.5, 8.5, 6.5, 9.5, 7.5, 6];
  const TEMPS = [26, 28, 29, 25.5, 27, 26.5, 28.5, 25, 27.5, 29.5, 26, 28];
  const WOBBLE = [0.03, -0.04, 0.02, -0.01, 0.04, -0.03, 0.01, -0.02, 0.03, -0.03, 0.02, -0.02];
  const obs = HOURS.map((h, i) => O({ hours: h, outdoor: TEMPS[i], kWh: 0.8 + 0.3 * h + 0.04 * h * (TEMPS[i] - 27) + WOBBLE[i] }));

  it('plots the nights at the mean outdoor temperature, so the line fits them', () => {
    const f = hourCost(obs, { pricePerKWh: 0, currency: 'USD' })!;
    const chart = f.chart!;
    if (chart.kind !== 'scatter') throw new Error('expected a scatter chart');
    expect(chart.note).toMatch(/average outdoor temperature/);
    expect(chart.points).toHaveLength(12);
    for (const p of chart.points) expect(Math.abs(p.y - (chart.line.intercept + chart.line.slope * p.x))).toBeLessThan(0.1);
    // Without the adjustment the hot, long nights would sit well above the line.
    const raw = obs.map((o) => Math.abs(o.kWh - (chart.line.intercept + chart.line.slope * o.hours)));
    expect(Math.max(...raw)).toBeGreaterThan(0.2);
  });

  it('has no note without a heat effect', () => {
    const plain = [5, 6, 7, 8, 9, 10].map((h) => O({ hours: h, kWh: 1 + 0.3 * h }));
    const chart = hourCost(plain, { pricePerKWh: 0, currency: 'USD' })!.chart!;
    expect(chart.kind === 'scatter' && chart.note).toBeUndefined();
  });
});

describe('setpointComparison', () => {
  it('is hidden until two settings each have 3 observations', () => {
    expect(setpointComparison([...times(3, { kWh: 2 }), ...times(2, { kWh: 3, setpoint: 22 })])).toBeNull();
  });

  it('compares kWh per AC hour, so longer nights are not penalised', () => {
    const f = setpointComparison([...times(3, { kWh: 3, hours: 20, setpoint: 24 }), ...times(3, { kWh: 2, hours: 10, setpoint: 22 })])!;
    expect(f.text).toBe('At 24°C the AC used 25% less per hour than at 22°C (0.15 vs 0.20 kWh per AC hour).');
    expect(f.basis).toBe(6);
    expect(f.chart).toEqual({ kind: 'bar', labels: ['22°C', '24°C'], values: [0.2, 0.15], yLabel: 'kWh / AC hour' });
  });

  it('is null when settings use the same or zero energy', () => {
    expect(setpointComparison([...times(3, { kWh: 2 }), ...times(3, { kWh: 2, setpoint: 25 })])).toBeNull();
    expect(setpointComparison([...times(3, { kWh: 0 }), ...times(3, { kWh: 0, setpoint: 25 })])).toBeNull();
  });
});

describe('heatEffect', () => {
  it('needs 5 observations with temperatures at the usual setting', () => {
    const four = [1, 2, 3, 4].map((i) => O({ kWh: i, outdoor: 25 + i }));
    expect(heatEffect([...four, O({ kWh: 5, outdoor: 30, setpoint: 25 })])).toBeNull();
  });

  it('reports slope per AC hour and strength', () => {
    const f = heatEffect([0, 1, 2, 3, 4].map((i) => O({ kWh: 1 + 0.2 * i, outdoor: 26 + i })))!;
    expect(f.text).toBe('At 23°C, each +1°C outside adds about 0.020 kWh per AC hour (strong link, R² 1.00).');
    expect(f.chart?.kind).toBe('scatter');
  });

  it('is null when temperatures have no spread', () => {
    expect(heatEffect([1, 2, 3, 4, 5].map((i) => O({ kWh: i, outdoor: 30 })))).toBeNull();
  });
});

describe('setpointByHeat', () => {
  it('compares settings within the same outdoor band', () => {
    const obs = [...times(2, { kWh: 1, setpoint: 25, outdoor: 30 }), O({ kWh: 2, setpoint: 22, outdoor: 29.6 }), O({ kWh: 2, setpoint: 22, outdoor: 30.2 })];
    expect(setpointByHeat(obs)!.text).toBe('Around 30°C outside, 25°C used 50% less per hour than 22°C.');
  });

  it('is null without two settings in a band, or with no difference', () => {
    expect(setpointByHeat([O({ kWh: 1, setpoint: 25, outdoor: 30 }), O({ kWh: 2, setpoint: 22, outdoor: 36 })])).toBeNull();
    expect(setpointByHeat([...times(2, { kWh: 2, setpoint: 25, outdoor: 30 }), ...times(2, { kWh: 2, setpoint: 22, outdoor: 30 })])).toBeNull();
  });
});

describe('trend', () => {
  it('compares this week to last week', () => {
    const ps = [
      ...['2026-12-01', '2026-12-02', '2026-12-03'].map((d) => P({ kWh: 1, date: d })),
      ...['2026-11-24', '2026-11-25', '2026-11-26'].map((d) => P({ kWh: 2, date: d })),
    ];
    const f = trend(ps, '2026-12-03')!;
    expect(f.text).toContain('This week averaged 1.00 kWh/night, 50% less than last week.');
  });

  it('is null without enough nights', () => {
    expect(trend([P({ kWh: 1, date: '2026-12-03' })], '2026-12-03')).toBeNull();
  });
});

describe('extremes', () => {
  it('names best and worst nights', () => {
    const f = extremes([P({ kWh: 1, sp: 25 }), P({ kWh: 3, sp: 20, out: 31 }), P({ kWh: 2 })], [])!;
    expect(f.text).toMatch(/^Best: .*1\.00 kWh, AC 25°C\)\. Worst: .*3\.00 kWh, AC 20°C, 31\.0°C outside\)\.$/);
  });

  it('prefers the setting and temperature of the AC hours', () => {
    const ps = [P({ kWh: 1, sp: 25, out: 31 }), P({ kWh: 3 }), P({ kWh: 2 })];
    expect(extremes(ps, [O({ periodId: ps[0].id, kWh: 1, setpoint: 23, outdoor: 27 })])!.text).toContain('1.00 kWh, AC 23°C, 27.0°C outside');
  });
});

describe('costFinding', () => {
  it('is null without a price', () => {
    expect(costFinding([P({ kWh: 1 })], { pricePerKWh: 0, currency: 'USD', today: '2026-12-03' })).toBeNull();
  });

  it('projects month-end cost from the per-night average', () => {
    const f = costFinding([P({ kWh: 2, date: '2026-12-01' }), P({ kWh: 2, date: '2026-12-02' })], { pricePerKWh: 10, currency: 'USD', today: '2026-12-03' })!;
    expect(f.text).toContain('40.00'); // month to date: 4 kWh × 10
    expect(f.text).toContain('620.00'); // 2 kWh/night × 31 days × 10
  });
});

describe('computeFindings', () => {
  it('returns only findings that have enough data', () => {
    expect(computeFindings([], [], { pricePerKWh: 10, currency: 'USD', today: '2026-12-03' })).toEqual([]);
  });
});

describe('degenerate inputs', () => {
  it('trend skips comparisons against a zero baseline', () => {
    const ps = [
      ...['2026-12-01', '2026-12-02', '2026-12-03'].map((d) => P({ kWh: 1, date: d })),
      ...['2026-11-24', '2026-11-25', '2026-11-26'].map((d) => P({ kWh: 0, date: d })),
    ];
    expect(trend(ps, '2026-12-03')).toBeNull();
  });
});
