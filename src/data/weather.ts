import type { GeoLocation } from '../domain/types';
import { dateKey } from '../domain/dates';

export interface TempSummary {
  avg: number;
  max: number;
}

type Fetch = typeof fetch;
const DAY_MS = 86_400_000;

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

export async function fetchPeriodTemps(
  loc: GeoLocation,
  startISO: string,
  endISO: string,
  fetchFn: Fetch = fetch,
  now = new Date(),
): Promise<TempSummary | null> {
  const res = await fetchFn(buildWeatherUrl(loc, startISO, endISO, now));
  if (!res.ok) throw new Error(`Open-Meteo ${res.status}`);
  const body = (await res.json()) as { hourly?: { time: string[]; temperature_2m: (number | null)[] } };
  if (!body.hourly) return null;
  return summarizeHourly(body.hourly.time, body.hourly.temperature_2m, startISO, endISO);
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
