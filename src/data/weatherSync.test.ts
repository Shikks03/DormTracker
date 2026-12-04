import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('./weather', () => ({
  fetchPeriodTemps: vi.fn(async () => {
    await new Promise((r) => setTimeout(r, 5));
    return { avg: 25, max: 28 };
  }),
}));

import { db, listReadings, newId, saveReading, saveSettings } from './db';
import { fetchPeriodTemps } from './weather';
import { fillMissingTemps } from './weatherSync';
import type { Reading } from '../domain/types';

const R = (takenAt: string, kWh: number): Reading => ({
  id: newId(), takenAt, kWh, acSetpoint: 24, outdoorAvg: null, outdoorMax: null, photoThumb: null, note: '', isReset: false,
});

beforeEach(async () => {
  await db.readings.clear();
  await db.settings.clear();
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
});
