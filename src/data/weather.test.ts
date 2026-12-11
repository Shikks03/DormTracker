import { describe, expect, it } from 'vitest';
import { buildWeatherUrl, fetchPeriodTemps, forecastAvg, geocode, summarizeHourly, wholeHours } from './weather';

const loc = { lat: 14.5995, lon: 120.9842, label: 'Test City' };
const local = (y: number, m: number, d: number, h: number) => new Date(y, m - 1, d, h).toISOString();

describe('summarizeHourly', () => {
  it('averages and maxes hours inside the period', () => {
    const times = ['2026-12-03T20:00', '2026-12-03T21:00', '2026-12-03T22:00', '2026-12-03T23:00'];
    const temps = [30, 28, 26, null];
    expect(summarizeHourly(times, temps, local(2026, 12, 3, 21), local(2026, 12, 3, 23))).toEqual({ avg: 27, max: 28 });
  });

  it('returns null when no hours fall inside', () => {
    expect(summarizeHourly(['2026-12-01T00:00'], [20], local(2026, 12, 3, 21), local(2026, 12, 3, 23))).toBeNull();
  });
});

describe('buildWeatherUrl', () => {
  it('uses the forecast endpoint for recent periods', () => {
    const url = buildWeatherUrl(loc, local(2026, 12, 3, 8), local(2026, 12, 4, 8), new Date(2026, 11, 4, 9));
    expect(url).toContain('https://api.open-meteo.com/v1/forecast?');
    expect(url).toContain('start_date=2026-12-03');
    expect(url).toContain('end_date=2026-12-04');
    expect(url).toContain('hourly=temperature_2m');
    expect(url).toContain('timezone=auto');
  });

  it('uses the archive endpoint for old periods', () => {
    const url = buildWeatherUrl(loc, local(2026, 6, 1, 8), local(2026, 6, 2, 8), new Date(2026, 11, 4));
    expect(url).toContain('https://archive-api.open-meteo.com/v1/archive?');
  });
});

describe('wholeHours', () => {
  it('rounds the start down and the end up', () => {
    const t = (h: number, m: number) => new Date(2026, 11, 3, h, m).getTime();
    expect(wholeHours(t(13, 10), t(13, 50))).toEqual([local(2026, 12, 3, 13), local(2026, 12, 3, 14)]);
    expect(wholeHours(t(13, 0), t(15, 0))).toEqual([local(2026, 12, 3, 13), local(2026, 12, 3, 15)]);
    expect(wholeHours(t(22, 0), t(23, 30))[1]).toBe(local(2026, 12, 4, 0));
  });
});

describe('forecastAvg', () => {
  const body = { hourly: { time: ['2026-12-03T22:00', '2026-12-03T23:00', '2026-12-04T00:00'], temperature_2m: [28, 27, 26] } };
  const start = new Date(2026, 11, 3, 22).getTime();
  const counting = (ok = true) => {
    const calls: string[] = [];
    const fn = (async (url: string) => {
      calls.push(url);
      return { ok, status: ok ? 200 : 500, json: async () => body };
    }) as unknown as typeof fetch;
    return { fn, calls };
  };

  it('averages the planned hours and reuses the forecast for an hour', async () => {
    const { fn, calls } = counting();
    const here = { lat: 1, lon: 1, label: '' };
    expect(await forecastAvg(here, start, 2, fn, start)).toBe(27);
    expect(await forecastAvg(here, start, 1, fn, start + 1000)).toBe(27.5);
    expect(calls).toHaveLength(1);
    expect(calls[0]).toContain('forecast_days=3');
    await forecastAvg(here, start, 1, fn, start + 3_600_000);
    expect(calls).toHaveLength(2);
  });

  it('is null on errors and beyond the forecast', async () => {
    const here = { lat: 2, lon: 2, label: '' };
    expect(await forecastAvg(here, start, 2, counting(false).fn, start)).toBeNull();
    expect(await forecastAvg(here, start + 10 * 86_400_000, 2, counting().fn, start)).toBeNull();
  });
});

describe('fetchers', () => {
  const fakeFetch = (body: unknown, ok = true) =>
    (async () => ({ ok, status: ok ? 200 : 500, json: async () => body })) as unknown as typeof fetch;

  it('fetches and summarizes period temps', async () => {
    const body = { hourly: { time: ['2026-12-03T22:00', '2026-12-04T02:00'], temperature_2m: [29, 27] } };
    const t = await fetchPeriodTemps(loc, local(2026, 12, 3, 21), local(2026, 12, 4, 8), fakeFetch(body), new Date(2026, 11, 4, 9));
    expect(t).toEqual({ avg: 28, max: 29 });
  });

  it('throws on HTTP errors', async () => {
    await expect(fetchPeriodTemps(loc, local(2026, 12, 3, 21), local(2026, 12, 4, 8), fakeFetch({}, false))).rejects.toThrow('Open-Meteo 500');
  });

  it('maps geocoding results to labelled locations', async () => {
    const body = { results: [{ latitude: 1, longitude: 2, name: 'Town', admin1: 'Region', country: 'Country' }] };
    expect(await geocode('Town', fakeFetch(body))).toEqual([{ lat: 1, lon: 2, label: 'Town, Region, Country' }]);
  });
});
