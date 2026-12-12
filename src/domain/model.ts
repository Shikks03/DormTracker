import type { Observation } from './observations';
import { mean } from './stats';

export const MIN_OBSERVATIONS = 3;
const START_MIN = 6;
const START_SPREAD_H = 2;
const HEAT_MIN = 10;
const HEAT_SPREAD_C = 2;
const BETTER = 0.95; // a higher level must cut the error by at least 5%
const ROUGH_MAX_C = 3; // how far from the reference setting a rough guess may go
const EPS = 1e-9;

interface Shape {
  start: boolean;
  heat: boolean;
}

interface Coeffs {
  start: number; // kWh per AC start
  perHour: number; // kWh per AC hour at the mean outdoor temperature
  perDegreeHour: number; // extra kWh per AC hour for each °C above that mean
  meanOutdoor: number | null;
}

export interface UsageModel extends Coeffs {
  setpoint: number;
  hasStart: boolean;
  heat: boolean;
  missPerHour: number; // 80% of past nights were predicted within this many kWh per hour
  count: number; // observations used
  nights: number;
  hoursRange: [number, number]; // per start
  outdoorRange: [number, number] | null;
}

const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
const range = (xs: number[]): [number, number] => [Math.min(...xs), Math.max(...xs)];

/** Hours per start. Periods where the AC was already on say nothing about how long a session lasts,
 *  so they only count when there is nothing else. */
function hoursPerStart(obs: Observation[]): number[] {
  const started = obs.filter((o) => o.starts > 0);
  return (started.length ? started : obs).map((o) => o.hours / Math.max(1, o.starts));
}

/** Median hours per start at a setting, to the nearest half hour; 8 without any data. */
export function usualHours(observations: Observation[], setpoint: number | null): number {
  const hs = hoursPerStart(observations.filter((o) => o.setpoint === setpoint)).sort((a, b) => a - b);
  if (!hs.length) return 8;
  const median = (hs[Math.floor((hs.length - 1) / 2)] + hs[Math.floor(hs.length / 2)]) / 2;
  return Math.min(24, Math.max(0.5, Math.round(median * 2) / 2));
}

/** Least squares by the normal equations; null when the columns don't pin down a unique answer. */
function leastSquares(rows: number[][], y: number[]): number[] | null {
  const k = rows[0].length;
  const a = Array.from({ length: k }, (_, i) => [
    ...Array.from({ length: k }, (_, j) => sum(rows.map((r) => r[i] * r[j]))),
    sum(rows.map((r, n) => r[i] * y[n])),
  ]);
  const diag = a.map((row, i) => row[i]);
  for (let i = 0; i < k; i++) {
    if (!(diag[i] > 0) || a[i][i] / diag[i] < EPS) return null;
    for (let r = 0; r < k; r++) {
      if (r === i) continue;
      const f = a[r][i] / a[i][i];
      for (let c = i; c <= k; c++) a[r][c] -= f * a[i][c];
    }
  }
  return a.map((row, i) => row[k] / row[i]);
}

function solve(shape: Shape, obs: Observation[]): Coeffs | null {
  const meanOutdoor = shape.heat ? mean(obs.map((o) => o.outdoor as number)) : null;
  if (!shape.start && !shape.heat) {
    return { start: 0, perHour: sum(obs.map((o) => o.kWh)) / sum(obs.map((o) => o.hours)), perDegreeHour: 0, meanOutdoor };
  }
  const rows = obs.map((o) => [
    o.hours,
    ...(shape.start ? [o.starts] : []),
    ...(meanOutdoor !== null ? [o.hours * ((o.outdoor as number) - meanOutdoor)] : []),
  ]);
  const x = leastSquares(rows, obs.map((o) => o.kWh));
  if (!x) return null;
  return { perHour: x[0], start: shape.start ? x[1] : 0, perDegreeHour: shape.heat ? x[x.length - 1] : 0, meanOutdoor };
}

/** The same fit, but only if it makes physical sense. */
function fit(shape: Shape, obs: Observation[]): Coeffs | null {
  const c = solve(shape, obs);
  if (!c || c.perHour <= EPS || c.start < -EPS || c.perDegreeHour < -EPS) return null;
  return { ...c, start: Math.max(0, c.start), perDegreeHour: Math.max(0, c.perDegreeHour) };
}

/** Usage in kWh. Without an outdoor temperature the mean is assumed. */
export function predict(c: Coeffs, starts: number, hours: number, outdoor: number | null): number {
  const heat = outdoor !== null && c.meanOutdoor !== null ? c.perDegreeHour * hours * (outdoor - c.meanOutdoor) : 0;
  return Math.max(0, c.start * starts + c.perHour * hours + heat);
}

/** How far off each observation is when predicted from all the others. */
function misses(shape: Shape, obs: Observation[]): number[] | null {
  const out: number[] = [];
  for (const o of obs) {
    const c = solve(shape, obs.filter((x) => x !== o));
    if (!c) return null;
    out.push(Math.abs(o.kWh - predict(c, o.starts, o.hours, o.outdoor)));
  }
  return out;
}

function better(candidate: Shape, current: Shape, obs: Observation[]): boolean {
  if (!fit(candidate, obs)) return false;
  const a = misses(candidate, obs);
  const b = misses(current, obs);
  if (!a || !b) return false;
  return sum(a) < sum(b) * BETTER - EPS; // same observations, so total hours cancel out
}

/** The best model the observations at one setting can support, or null with too few. */
export function buildModel(observations: Observation[], setpoint: number): UsageModel | null {
  let obs = observations.filter((o) => o.setpoint === setpoint);
  if (obs.length < MIN_OBSERVATIONS) return null;
  let shape: Shape = { start: false, heat: false };

  const tryStart = () => {
    const [h0, h1] = range(hoursPerStart(obs));
    const enough = obs.length >= START_MIN && h1 - h0 >= START_SPREAD_H - EPS;
    if (enough && better({ ...shape, start: true }, shape, obs)) shape = { ...shape, start: true };
  };
  tryStart();
  const withTemp = obs.filter((o) => o.outdoor !== null);
  if (withTemp.length >= HEAT_MIN) {
    const [t0, t1] = range(withTemp.map((o) => o.outdoor as number));
    if (t1 - t0 >= HEAT_SPREAD_C - EPS && better({ ...shape, heat: true }, shape, withTemp)) {
      shape = { ...shape, heat: true };
      obs = withTemp;
      if (!shape.start) tryStart(); // changing weather can hide the start cost until heat is accounted for
    }
  }

  const c = fit(shape, obs);
  const miss = misses(shape, obs);
  if (!c || !miss) return null;
  const perHour = miss.map((m, i) => m / obs[i].hours).sort((a, b) => a - b);
  return {
    ...c,
    setpoint,
    hasStart: shape.start,
    heat: shape.heat,
    missPerHour: perHour[Math.ceil(0.8 * perHour.length) - 1],
    count: obs.length,
    nights: sum(obs.map((o) => o.nights)),
    hoursRange: range(hoursPerStart(obs)),
    outdoorRange: shape.heat ? range(obs.map((o) => o.outdoor as number)) : null,
  };
}

/** The setting with the most observations; ties go to the most recently used. */
export function referenceSetting(observations: Observation[]): number | null {
  const groups = new Map<number, { count: number; last: string }>();
  for (const o of observations) {
    const g = groups.get(o.setpoint) ?? { count: 0, last: '' };
    groups.set(o.setpoint, { count: g.count + 1, last: o.nightDate > g.last ? o.nightDate : g.last });
  }
  const best = [...groups].sort((a, b) => b[1].count - a[1].count || (a[1].last < b[1].last ? 1 : -1))[0];
  return best ? best[0] : null;
}

export interface ModelChoice {
  model: UsageModel;
  shift: number; // °C added to the outdoor temperature; not 0 only for a rough guess
  rough: boolean;
}

/** The model to use for a setting: its own, or a rough guess from the reference setting, treating
 *  1°C on the thermostat like 1°C outdoors. Null when neither is possible. */
export function chooseModel(observations: Observation[], setpoint: number): ModelChoice | null {
  const own = buildModel(observations, setpoint);
  if (own) return { model: own, shift: 0, rough: false };
  const ref = referenceSetting(observations);
  if (ref === null || ref === setpoint || Math.abs(ref - setpoint) > ROUGH_MAX_C + EPS) return null;
  if (observations.filter((o) => o.setpoint === setpoint).length >= MIN_OBSERVATIONS) return null;
  const model = buildModel(observations, ref);
  return model?.heat ? { model, shift: ref - setpoint, rough: true } : null;
}

export interface Estimate {
  kWh: number;
  range: [number, number] | null; // null for a rough guess: its error can't be measured
  warnings: string[];
}

const hoursText = (h: number) => `${Math.round(h * 10) / 10}`;

/** Usage of one AC session of `hours`. */
export function estimate({ model, shift, rough }: ModelChoice, hours: number, outdoor: number | null): Estimate {
  const temp = outdoor ?? model.meanOutdoor;
  const effective = temp === null ? null : temp + shift; // what the model sees: a rough guess shifts the temperature
  const kWh = predict(model, 1, hours, effective);
  const warnings: string[] = [];
  const [h0, h1] = model.hoursRange;
  if (hours < h0 - 0.05 || hours > h1 + 0.05) {
    warnings.push(`You've logged ${hoursText(h0)} to ${hoursText(h1)} h at ${model.setpoint}°C, so ${hoursText(hours)} h is a stretch.`);
  }
  if (model.outdoorRange && effective !== null) {
    const [t0, t1] = model.outdoorRange;
    if (effective > t1 + 0.05) warnings.push('Tonight is hotter than any night in your data.');
    if (effective < t0 - 0.05) warnings.push('Tonight is cooler than any night in your data.');
  }
  const spread = model.missPerHour * hours;
  return { kWh, range: rough ? null : [Math.max(0, kWh - spread), kWh + spread], warnings };
}
