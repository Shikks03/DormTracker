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
});
