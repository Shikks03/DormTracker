import type { Period } from './periods';
import { linearRegression, round } from './stats';
import { addDays, addMonths, daysInMonth, formatShort, monthOf, parseKey } from './dates';
import { formatMoney } from './money';

export type ChartSpec =
  | { kind: 'bar'; labels: string[]; values: number[]; yLabel: string }
  | { kind: 'scatter'; points: { x: number; y: number }[]; line: { slope: number; intercept: number }; xLabel: string; yLabel: string };

export interface Finding {
  id: string;
  title: string;
  text: string;
  basis: number; // nights the finding is based on
  chart?: ChartSpec;
}

export interface FindingOptions {
  pricePerKWh: number;
  currency: string;
  today: string; // YYYY-MM-DD
}

const sumNights = (ps: Period[]) => ps.reduce((a, p) => a + p.nights, 0);
const sumKWh = (ps: Period[]) => ps.reduce((a, p) => a + p.kWh, 0);
const avgPerNight = (ps: Period[]) => sumKWh(ps) / sumNights(ps);
const pctLess = (lo: number, hi: number) => Math.round((1 - lo / hi) * 100);

function groupBy<K>(ps: Period[], key: (p: Period) => K | null): Map<K, Period[]> {
  const m = new Map<K, Period[]>();
  for (const p of ps) {
    const k = key(p);
    if (k === null) continue;
    m.set(k, [...(m.get(k) ?? []), p]);
  }
  return m;
}

function lowHigh<T extends { avg: number }>(xs: T[]): [T, T] {
  const lo = xs.reduce((a, b) => (b.avg < a.avg ? b : a));
  const hi = xs.reduce((a, b) => (b.avg > a.avg ? b : a));
  return [lo, hi];
}

export function setpointComparison(periods: Period[]): Finding | null {
  const ok = [...groupBy(periods, (p) => p.end.acSetpoint)]
    .filter(([, ps]) => sumNights(ps) >= 3)
    .map(([sp, ps]) => ({ sp, avg: avgPerNight(ps), nights: sumNights(ps) }))
    .sort((a, b) => a.sp - b.sp);
  if (ok.length < 2) return null;
  const [lo, hi] = lowHigh(ok);
  if (hi.avg <= 0 || hi.avg === lo.avg) return null;
  return {
    id: 'setpoint',
    title: 'AC setting',
    text: `Nights at ${lo.sp}°C used ${pctLess(lo.avg, hi.avg)}% less than at ${hi.sp}°C (${lo.avg.toFixed(2)} vs ${hi.avg.toFixed(2)} kWh/night).`,
    basis: ok.reduce((a, g) => a + g.nights, 0),
    chart: { kind: 'bar', labels: ok.map((g) => `${g.sp}°C`), values: ok.map((g) => round(g.avg)), yLabel: 'kWh / night' },
  };
}

export function heatEffect(periods: Period[]): Finding | null {
  const withTemp = periods.filter((p) => p.end.outdoorAvg !== null);
  if (withTemp.length < 5) return null;
  if (new Set(withTemp.map((p) => p.end.outdoorAvg)).size < 2) return null;
  const points = withTemp.map((p) => ({ x: p.end.outdoorAvg as number, y: p.perNight }));
  const { slope, intercept, r2 } = linearRegression(points);
  const strength = r2 < 0.2 ? 'weak' : r2 < 0.5 ? 'moderate' : 'strong';
  return {
    id: 'heat',
    title: 'Outdoor heat',
    text: `Each +1°C outside ${slope >= 0 ? 'adds' : 'cuts'} about ${Math.abs(slope).toFixed(2)} kWh per night (${strength} link, R² ${r2.toFixed(2)}).`,
    basis: sumNights(withTemp),
    chart: { kind: 'scatter', points, line: { slope, intercept }, xLabel: 'Outdoor avg °C', yLabel: 'kWh / night' },
  };
}

export function setpointByHeat(periods: Period[]): Finding | null {
  const usable = periods.filter((p) => p.end.outdoorAvg !== null && p.end.acSetpoint !== null);
  const bands = groupBy(usable, (p) => Math.round((p.end.outdoorAvg as number) / 3) * 3);
  const sentences: string[] = [];
  let basis = 0;
  for (const [center, ps] of [...bands].sort((a, b) => a[0] - b[0])) {
    const ok = [...groupBy(ps, (p) => p.end.acSetpoint)]
      .filter(([, g]) => g.length >= 2)
      .map(([sp, g]) => ({ sp, avg: avgPerNight(g), nights: sumNights(g) }));
    if (ok.length < 2) continue;
    const [lo, hi] = lowHigh(ok);
    if (hi.avg <= 0 || hi.avg === lo.avg) continue;
    sentences.push(`Around ${center}°C outside, ${lo.sp}°C used ${pctLess(lo.avg, hi.avg)}% less than ${hi.sp}°C.`);
    basis += ok.reduce((a, g) => a + g.nights, 0);
  }
  return sentences.length ? { id: 'setpoint-heat', title: 'Setting at similar outdoor heat', text: sentences.join(' '), basis } : null;
}

export function trend(periods: Period[], today: string): Finding | null {
  const sentences: string[] = [];
  let basis = 0;
  const compare = (label: string, prevLabel: string, cur: Period[], prev: Period[]) => {
    if (sumNights(cur) < 3 || sumNights(prev) < 3) return;
    const a = avgPerNight(cur);
    const b = avgPerNight(prev);
    if (b <= 0) return;
    const change = Math.round((a / b - 1) * 100);
    const rel = change === 0 ? 'the same as' : `${Math.abs(change)}% ${change > 0 ? 'more' : 'less'} than`;
    sentences.push(`${label} averaged ${a.toFixed(2)} kWh/night, ${rel} ${prevLabel}.`);
    basis += sumNights(cur) + sumNights(prev);
  };
  const between = (from: string, to: string) => periods.filter((p) => p.nightDate >= from && p.nightDate <= to);
  compare('This week', 'last week', between(addDays(today, -6), today), between(addDays(today, -13), addDays(today, -7)));
  const month = monthOf(today);
  const prevMonth = addMonths(month, -1);
  compare(
    'This month',
    'last month',
    periods.filter((p) => monthOf(p.nightDate) === month),
    periods.filter((p) => monthOf(p.nightDate) === prevMonth),
  );
  return sentences.length ? { id: 'trend', title: 'Trend', text: sentences.join(' '), basis } : null;
}

export function extremes(periods: Period[]): Finding | null {
  if (periods.length < 3) return null;
  const best = periods.reduce((a, b) => (b.perNight < a.perNight ? b : a));
  const worst = periods.reduce((a, b) => (b.perNight > a.perNight ? b : a));
  const describe = (p: Period) => {
    const bits = [`${p.perNight.toFixed(2)} kWh`];
    if (p.end.acSetpoint !== null) bits.push(`AC ${p.end.acSetpoint}°C`);
    if (p.end.outdoorAvg !== null) bits.push(`${p.end.outdoorAvg.toFixed(1)}°C outside`);
    return `${formatShort(p.nightDate)} (${bits.join(', ')})`;
  };
  return { id: 'extremes', title: 'Best & worst nights', text: `Best: ${describe(best)}. Worst: ${describe(worst)}.`, basis: sumNights(periods) };
}

export function costFinding(periods: Period[], o: FindingOptions): Finding | null {
  if (!(o.pricePerKWh > 0)) return null;
  const month = monthOf(o.today);
  const ps = periods.filter((p) => monthOf(p.nightDate) === month);
  if (!ps.length) return null;
  const kWh = sumKWh(ps);
  const projected = avgPerNight(ps) * daysInMonth(month) * o.pricePerKWh;
  const monthName = parseKey(`${month}-01`).toLocaleDateString(undefined, { month: 'long' });
  return {
    id: 'cost',
    title: 'Cost',
    text: `Month to date: ${formatMoney(kWh * o.pricePerKWh, o.currency)} for ${kWh.toFixed(2)} kWh. At this pace, about ${formatMoney(projected, o.currency)} for all of ${monthName}.`,
    basis: sumNights(ps),
  };
}

export function computeFindings(periods: Period[], o: FindingOptions): Finding[] {
  return [
    costFinding(periods, o),
    setpointComparison(periods),
    heatEffect(periods),
    setpointByHeat(periods),
    trend(periods, o.today),
    extremes(periods),
  ].filter((f): f is Finding => f !== null);
}
