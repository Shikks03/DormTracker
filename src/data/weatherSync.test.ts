import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('./weather', async (original) => ({
  ...(await original<typeof import('./weather')>()),
  fetchPeriodTemps: vi.fn(async () => {
    await new Promise((r) => setTimeout(r, 5));
    return { avg: 25, max: 28 };
  }),
}));

import { db, listReadings, listSessions, newId, saveReading, saveSession, saveSettings } from './db';
import { fetchPeriodTemps } from './weather';
import { fillMissingTemps } from './weatherSync';
import type { Reading } from '../domain/types';

const R = (takenAt: string, kWh: number): Reading => ({
  id: newId(), takenAt, kWh, acSetpoint: 24, outdoorAvg: null, outdoorMax: null, photoThumb: null, note: '', isReset: false,
});

beforeEach(async () => {
  await db.readings.clear();
  await db.settings.clear();
  await db.sessions.clear();
  vi.mocked(fetchPeriodTemps).mockClear();
});

describe('fillMissingTemps', () => {
  it('coalesces concurrent calls into one sync', async () => {
    await saveSettings({ location: { lat: 14.6, lon: 121, label: 'Test' } });
    for (let i = 0; i < 4; i++) await saveReading(R(`2026-12-0${i + 1}T00:00:00.000Z`, 5 + i));
    await Promise.all([fillMissingTemps(), fillMissingTemps()]);
    expect(fetchPeriodTemps).toHaveBeenCalledTimes(3);
    const rs = await listReadings();
    expect(rs.slice(1).every((r) => r.outdoorAvg === 25)).toBe(true);
  });

  it('fills ended sessions and leaves running ones alone', async () => {
    await saveSettings({ location: { lat: 14.6, lon: 121, label: 'Test' } });
    const hour = 3_600_000;
    const iso = (t: number) => new Date(t).toISOString();
    const base = { setpoint: 23, outdoorAvg: null };
    await saveSession({ id: 'nap', startAt: iso(Date.now() - 9 * hour), endAt: iso(Date.now() - 8.5 * hour), ...base });
    await saveSession({ id: 'planned', startAt: iso(Date.now() - 2 * hour), endAt: iso(Date.now() + hour), ...base });
    await fillMissingTemps();
    expect((await listSessions()).map((s) => [s.id, s.outdoorAvg])).toEqual([['nap', 25], ['planned', null]]);
    const [, from, to] = vi.mocked(fetchPeriodTemps).mock.calls[0];
    expect(Date.parse(to) - Date.parse(from)).toBeGreaterThanOrEqual(hour);
  });

  it('fetches again when times are edited during a request', async () => {
    await saveSettings({ location: { lat: 14.6, lon: 121, label: 'Test' } });
    const s = { id: 's', startAt: '2026-12-01T14:00:00.000Z', endAt: '2026-12-01T22:00:00.000Z', setpoint: 23, outdoorAvg: null };
    await saveSession(s);
    const first = R('2026-12-01T00:00:00.000Z', 5);
    const second = R('2026-12-02T00:00:00.000Z', 8);
    await saveReading(first);
    await saveReading(second);

    // Reading: its time moves while its first request runs. Session: the same, one request later.
    const fetched = vi.mocked(fetchPeriodTemps);
    const old = { avg: 40, max: 41 };
    fetched.mockImplementationOnce(async () => {
      await saveReading({ ...second, takenAt: '2026-12-02T06:00:00.000Z' });
      return old;
    });
    fetched.mockImplementationOnce(async () => {
      await saveSession({ ...s, endAt: '2026-12-01T20:00:00.000Z' });
      return old;
    });
    await fillMissingTemps();
    expect((await listReadings()).map((r) => r.outdoorAvg)).toEqual([null, 25]);
    expect((await listSessions()).map((x) => x.outdoorAvg)).toEqual([25]);
  });

  it('stops after one pass when two readings share a timestamp', async () => {
    await saveSettings({ location: { lat: 14.6, lon: 121, label: 'Test' } });
    for (const kWh of [5, 6, 7]) await saveReading(R('2026-12-01T00:00:00.000Z', kWh));
    await fillMissingTemps();
    expect(fetchPeriodTemps).toHaveBeenCalledTimes(2);
  });

  it('does not use a temperature fetched for a different previous reading', async () => {
    await saveSettings({ location: { lat: 14.6, lon: 121, label: 'Test' } });
    await saveReading(R('2026-12-01T00:00:00.000Z', 5));
    await saveReading(R('2026-12-05T00:00:00.000Z', 9));
    vi.mocked(fetchPeriodTemps).mockImplementationOnce(async () => {
      await saveReading(R('2026-12-03T00:00:00.000Z', 7)); // backdated insert
      return { avg: 40, max: 41 };
    });
    await fillMissingTemps();
    expect((await listReadings()).map((r) => r.outdoorAvg)).toEqual([null, 25, 25]);
  });
});
