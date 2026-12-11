import type { GeoLocation } from '../domain/types';
import { dateKey } from '../domain/dates';

export interface TempSummary {
  avg: number;
  max: number;
}

interface Hourly {
  times: string[];
  temps: (number | null)[];
}

type Fetch = typeof fetch;
const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;

/** times are Open-Meteo local times ("YYYY-MM-DDTHH:mm", timezone=auto); they are parsed as
 *  device-local, which assumes the phone is in the dorm's timezone. */
export function summarizeHourly(times: string[], temps: (number | null)[], startISO: string, endISO: string): TempSummary | null {
  const s = Date.parse(startISO);
  const e = Date.parse(endISO);
  const vals: number[] = [];
  times.forEach((t, i) => {
    const ms = new Date(t).getTime();
    const v = temps[i];
    if (ms >= s && ms <= e && v !== null && v !== undefined) vals.push(v);
  });
  if (!vals.length) return null;
  return { avg: Math.round((vals.reduce((a, b) => a + b, 0) / vals.length) * 10) / 10, max: Math.max(...vals) };
}

export function buildWeatherUrl(loc: GeoLocation, startISO: string, endISO: string, now = new Date()): string {
  const recent = now.getTime() - Date.parse(startISO) <= 85 * DAY_MS;
  const base = recent ? 'https://api.open-meteo.com/v1/forecast' : 'https://archive-api.open-meteo.com/v1/archive';
  const params = new URLSearchParams({
    latitude: loc.lat.toFixed(4),
    longitude: loc.lon.toFixed(4),
    hourly: 'temperature_2m',
    timezone: 'auto',
    start_date: dateKey(new Date(startISO)),
    end_date: dateKey(new Date(endISO)),
  });
  return `${base}?${params}`;
}

async function fetchHourly(url: string, fetchFn: Fetch): Promise<Hourly | null> {
  const res = await fetchFn(url);
  if (!res.ok) throw new Error(`Open-Meteo ${res.status}`);
  const body = (await res.json()) as { hourly?: { time: string[]; temperature_2m: (number | null)[] } };
  return body.hourly ? { times: body.hourly.time, temps: body.hourly.temperature_2m } : null;
}

export async function fetchPeriodTemps(
  loc: GeoLocation,
  startISO: string,
  endISO: string,
  fetchFn: Fetch = fetch,
  now = new Date(),
): Promise<TempSummary | null> {
  const h = await fetchHourly(buildWeatherUrl(loc, startISO, endISO, now), fetchFn);
  return h && summarizeHourly(h.times, h.temps, startISO, endISO);
}

/** Widens a time range to whole hours, so even a 40-minute nap contains hourly values. */
export function wholeHours(startMs: number, endMs: number): [string, string] {
  const from = new Date(startMs);
  from.setMinutes(0, 0, 0);
  const to = new Date(endMs);
  if (to.getMinutes() || to.getSeconds() || to.getMilliseconds()) to.setHours(to.getHours() + 1, 0, 0, 0);
  return [from.toISOString(), to.toISOString()];
}

let forecast: { key: string; at: number; hourly: Hourly } | null = null;

/** Average forecast temperature from `startMs` for `hours`. The forecast is kept for one hour.
 *  Null when offline, on errors, or beyond the forecast. */
export async function forecastAvg(loc: GeoLocation, startMs: number, hours: number, fetchFn: Fetch = fetch, now = Date.now()): Promise<number | null> {
  const key = `${loc.lat.toFixed(4)},${loc.lon.toFixed(4)}`;
  try {
    if (!forecast || forecast.key !== key || now - forecast.at >= HOUR_MS) {
      const params = new URLSearchParams({
        latitude: loc.lat.toFixed(4),
        longitude: loc.lon.toFixed(4),
        hourly: 'temperature_2m',
        timezone: 'auto',
        forecast_days: '3',
      });
      const hourly = await fetchHourly(`https://api.open-meteo.com/v1/forecast?${params}`, fetchFn);
      if (!hourly) return null;
      forecast = { key, at: now, hourly };
    }
  } catch {
    return null; // the caller falls back to recent nights
  }
  const [from, to] = wholeHours(startMs, startMs + hours * HOUR_MS);
  return summarizeHourly(forecast.hourly.times, forecast.hourly.temps, from, to)?.avg ?? null;
}

export async function geocode(name: string, fetchFn: Fetch = fetch): Promise<GeoLocation[]> {
  const params = new URLSearchParams({ name, count: '5', format: 'json' });
  const res = await fetchFn(`https://geocoding-api.open-meteo.com/v1/search?${params}`);
  if (!res.ok) throw new Error(`Geocoding ${res.status}`);
  const body = (await res.json()) as {
    results?: { latitude: number; longitude: number; name: string; admin1?: string; country?: string }[];
  };
  return (body.results ?? []).map((r) => ({
    lat: r.latitude,
    lon: r.longitude,
    label: [r.name, r.admin1, r.country].filter(Boolean).join(', '),
  }));
}
