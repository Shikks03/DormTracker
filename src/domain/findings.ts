import type { Period } from './periods';
import type { Observation } from './observations';
import { buildModel, MIN_OBSERVATIONS, referenceSetting } from './model';
import { linearRegression, round } from './stats';
import { addDays, addMonths, daysInMonth, formatShort, monthOf, parseKey } from './dates';
import { formatMoney } from './money';

export type ChartSpec =
  | { kind: 'bar'; labels: string[]; values: number[]; yLabel: string }
  | { kind: 'scatter'; points: { x: number; y: number }[]; line: { slope: number; intercept: number }; xLabel: string; yLabel: string; note?: string };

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

const sumObs = (os: Observation[], key: 'nights' | 'kWh' | 'hours') => os.reduce((a, o) => a + o[key], 0);
const perAcHour = (os: Observation[]) => sumObs(os, 'kWh') / sumObs(os, 'hours');

function groupBy<K>(os: Observation[], key: (o: Observation) => K): Map<K, Observation[]> {
  const m = new Map<K, Observation[]>();
  for (const o of os) m.set(key(o), [...(m.get(key(o)) ?? []), o]);
  return m;
}

function lowHigh<T extends { avg: number }>(xs: T[]): [T, T] {
  const lo = xs.reduce((a, b) => (b.avg < a.avg ? b : a));
  const hi = xs.reduce((a, b) => (b.avg > a.avg ? b : a));
  return [lo, hi];
}

/** What an extra hour costs at the usual setting. */
export function hourCost(observations: Observation[], o: Pick<FindingOptions, 'pricePerKWh' | 'currency'>): Finding | null {
  const ref = referenceSetting(observations);
  const m = ref === null ? null : buildModel(observations, ref);
  if (!m) return null;
  const amount = (kWh: number) => `${kWh.toFixed(2)} kWh${o.pricePerKWh > 0 ? ` (${formatMoney(kWh * o.pricePerKWh, o.currency)})` : ''}`;
  const points = observations
    .filter((x) => x.setpoint === ref && x.starts === 1 && (!m.heat || x.outdoor !== null))
    // With a heat effect the line is the level at the mean outdoor temperature, so move each night there too.
    .map((x) => ({ x: round(x.hours, 2), y: m.heat ? x.kWh - m.perDegreeHour * x.hours * ((x.outdoor as number) - (m.meanOutdoor as number)) : x.kWh }));
  return {
    id: 'hour-cost',
    title: 'Cost per hour',
    text: m.hasStart
      ? `At ${ref}°C, each extra hour adds about ${amount(m.perHour)}. Starting the AC adds about ${amount(m.start)}.`
      : `At ${ref}°C the AC uses about ${amount(m.perHour)} per hour.`,
    basis: m.nights,
    chart:
      new Set(points.map((p) => p.x)).size >= 2
        ? { kind: 'scatter', points, line: { slope: m.perHour, intercept: m.start }, xLabel: 'AC hours', yLabel: 'kWh', ...(m.heat && { note: `Each night is shown as if it had been ${Math.round(m.meanOutdoor as number)}°C outside, the average outdoor temperature in your data.` }) }
        : undefined,
  };
}

export function setpointComparison(observations: Observation[]): Finding | null {
  const ok = [...groupBy(observations, (o) => o.setpoint)]
    .filter(([, os]) => os.length >= MIN_OBSERVATIONS)
    .map(([sp, os]) => ({ sp, avg: perAcHour(os), nights: sumObs(os, 'nights') }))
    .sort((a, b) => a.sp - b.sp);
  if (ok.length < 2) return null;
  const [lo, hi] = lowHigh(ok);
  if (hi.avg <= 0 || hi.avg === lo.avg) return null;
  return {
    id: 'setpoint',
    title: 'AC setting',
    text: `At ${lo.sp}°C the AC used ${pctLess(lo.avg, hi.avg)}% less per hour than at ${hi.sp}°C (${lo.avg.toFixed(2)} vs ${hi.avg.toFixed(2)} kWh per AC hour).`,
    basis: ok.reduce((a, g) => a + g.nights, 0),
    chart: { kind: 'bar', labels: ok.map((g) => `${g.sp}°C`), values: ok.map((g) => round(g.avg)), yLabel: 'kWh / AC hour' },
  };
}

export function heatEffect(observations: Observation[]): Finding | null {
  const ref = referenceSetting(observations);
  const withTemp = observations.filter((o) => o.setpoint === ref && o.outdoor !== null);
  if (withTemp.length < 5) return null;
  if (new Set(withTemp.map((o) => o.outdoor)).size < 2) return null;
  const points = withTemp.map((o) => ({ x: o.outdoor as number, y: round(o.kWh / o.hours) }));
  const { slope, intercept, r2 } = linearRegression(points);
  const strength = r2 < 0.2 ? 'weak' : r2 < 0.5 ? 'moderate' : 'strong';
  return {
    id: 'heat',
    title: 'Outdoor heat',
    text: `At ${ref}°C, each +1°C outside ${slope >= 0 ? 'adds' : 'cuts'} about ${Math.abs(slope).toFixed(3)} kWh per AC hour (${strength} link, R² ${r2.toFixed(2)}).`,
    basis: sumObs(withTemp, 'nights'),
    chart: { kind: 'scatter', points, line: { slope, intercept }, xLabel: 'Outdoor °C while the AC was on', yLabel: 'kWh / AC hour' },
  };
}

export function setpointByHeat(observations: Observation[]): Finding | null {
  const usable = observations.filter((o) => o.outdoor !== null);
  const bands = groupBy(usable, (o) => Math.round((o.outdoor as number) / 3) * 3);
  const sentences: string[] = [];
  let basis = 0;
  for (const [center, os] of [...bands].sort((a, b) => a[0] - b[0])) {
    const ok = [...groupBy(os, (o) => o.setpoint)]
      .filter(([, g]) => g.length >= 2)
      .map(([sp, g]) => ({ sp, avg: perAcHour(g), nights: sumObs(g, 'nights') }));
    if (ok.length < 2) continue;
    const [lo, hi] = lowHigh(ok);
    if (hi.avg <= 0 || hi.avg === lo.avg) continue;
    sentences.push(`Around ${center}°C outside, ${lo.sp}°C used ${pctLess(lo.avg, hi.avg)}% less per hour than ${hi.sp}°C.`);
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

/** Uses the setting and temperature of the AC hours when they are known, or those of the whole period. */
export function extremes(periods: Period[], observations: Observation[]): Finding | null {
  if (periods.length < 3) return null;
  const best = periods.reduce((a, b) => (b.perNight < a.perNight ? b : a));
  const worst = periods.reduce((a, b) => (b.perNight > a.perNight ? b : a));
  const known = new Map(observations.map((o) => [o.periodId, o]));
  const describe = (p: Period) => {
    const setpoint = known.get(p.id)?.setpoint ?? p.end.acSetpoint;
    const outdoor = known.get(p.id)?.outdoor ?? p.end.outdoorAvg;
    const bits = [`${p.perNight.toFixed(2)} kWh`];
    if (setpoint !== null) bits.push(`AC ${setpoint}°C`);
    if (outdoor !== null) bits.push(`${outdoor.toFixed(1)}°C outside`);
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

export function computeFindings(periods: Period[], observations: Observation[], o: FindingOptions): Finding[] {
  return [
    costFinding(periods, o),
    hourCost(observations, o),
    setpointComparison(observations),
    heatEffect(observations),
    setpointByHeat(observations),
    trend(periods, o.today),
    extremes(periods, observations),
  ].filter((f): f is Finding => f !== null);
}
