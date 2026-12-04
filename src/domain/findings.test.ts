import { describe, expect, it } from 'vitest';
import { computeFindings, costFinding, extremes, heatEffect, setpointByHeat, setpointComparison, trend } from './findings';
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

describe('setpointComparison', () => {
  it('is hidden until two setpoints each have 3 nights', () => {
    expect(setpointComparison([P({ kWh: 2, sp: 24 }), P({ kWh: 3, sp: 22 })])).toBeNull();
  });

  it('compares the cheapest and most expensive setpoint', () => {
    const ps = [24, 24, 24].map(() => P({ kWh: 1.5, sp: 24 })).concat([22, 22, 22].map(() => P({ kWh: 2, sp: 22 })));
    const f = setpointComparison(ps)!;
    expect(f.text).toBe('Nights at 24°C used 25% less than at 22°C (1.50 vs 2.00 kWh/night).');
    expect(f.basis).toBe(6);
    expect(f.chart).toEqual({ kind: 'bar', labels: ['22°C', '24°C'], values: [2, 1.5], yLabel: 'kWh / night' });
  });

  it('weights multi-night periods by nights', () => {
    const ps = [P({ kWh: 3, nights: 3, sp: 24 }), P({ kWh: 6, nights: 3, sp: 22 })];
    expect(setpointComparison(ps)!.text).toContain('(1.00 vs 2.00 kWh/night)');
  });
});

describe('heatEffect', () => {
  it('needs 5 nights with outdoor temps', () => {
    expect(heatEffect([1, 2, 3, 4].map((i) => P({ kWh: i, out: 25 + i })))).toBeNull();
  });

  it('reports slope and strength', () => {
    const f = heatEffect([0, 1, 2, 3, 4].map((i) => P({ kWh: 1 + 0.2 * i, out: 26 + i })))!;
    expect(f.text).toBe('Each +1°C outside adds about 0.20 kWh per night (strong link, R² 1.00).');
    expect(f.chart?.kind).toBe('scatter');
  });
});

describe('setpointByHeat', () => {
  it('compares setpoints within the same outdoor band', () => {
    const ps = [P({ kWh: 1, sp: 25, out: 30 }), P({ kWh: 1, sp: 25, out: 30.5 }), P({ kWh: 2, sp: 22, out: 29.6 }), P({ kWh: 2, sp: 22, out: 30.2 })];
    expect(setpointByHeat(ps)!.text).toBe('Around 30°C outside, 25°C used 50% less than 22°C.');
  });

  it('is null when no band has two setpoints with 2+ periods', () => {
    expect(setpointByHeat([P({ kWh: 1, sp: 25, out: 30 }), P({ kWh: 2, sp: 22, out: 36 })])).toBeNull();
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
    const f = extremes([P({ kWh: 1, sp: 25 }), P({ kWh: 3, sp: 20, out: 31 }), P({ kWh: 2 })])!;
    expect(f.text).toMatch(/^Best: .*1\.00 kWh, AC 25°C\)\. Worst: .*3\.00 kWh, AC 20°C, 31\.0°C outside\)\.$/);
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
    expect(computeFindings([], { pricePerKWh: 10, currency: 'USD', today: '2026-12-03' })).toEqual([]);
  });
});

describe('degenerate inputs', () => {
  it('heatEffect is null when outdoor temperatures have no spread', () => {
    expect(heatEffect([1, 2, 3, 4, 5].map((i) => P({ kWh: i, out: 30 })))).toBeNull();
  });

  it('trend skips comparisons against a zero baseline', () => {
    const ps = [
      ...['2026-12-01', '2026-12-02', '2026-12-03'].map((d) => P({ kWh: 1, date: d })),
      ...['2026-11-24', '2026-11-25', '2026-11-26'].map((d) => P({ kWh: 0, date: d })),
    ];
    expect(trend(ps, '2026-12-03')).toBeNull();
  });

  it('setpointComparison is null when setpoints use the same or zero energy', () => {
    const same = [24, 24, 24].map(() => P({ kWh: 2, sp: 24 })).concat([22, 22, 22].map(() => P({ kWh: 2, sp: 22 })));
    expect(setpointComparison(same)).toBeNull();
    const zero = [24, 24, 24].map(() => P({ kWh: 0, sp: 24 })).concat([22, 22, 22].map(() => P({ kWh: 0, sp: 22 })));
    expect(setpointComparison(zero)).toBeNull();
  });

  it('setpointByHeat skips bands with no difference', () => {
    const ps = [P({ kWh: 2, sp: 25, out: 30 }), P({ kWh: 2, sp: 25, out: 30 }), P({ kWh: 2, sp: 22, out: 30 }), P({ kWh: 2, sp: 22, out: 30 })];
    expect(setpointByHeat(ps)).toBeNull();
  });
});
