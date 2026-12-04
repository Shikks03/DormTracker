import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { db, deleteReading, getSettings, listReadings, newId, replaceAllReadings, saveReading, saveSettings } from './db';
import { DEFAULT_SETTINGS, type Reading } from '../domain/types';

const R = (takenAt: string, kWh: number): Reading => ({
  id: newId(), takenAt, kWh, acSetpoint: 24, outdoorAvg: null, outdoorMax: null, photoThumb: null, note: '', isReset: false,
});

beforeEach(async () => {
  await db.readings.clear();
  await db.settings.clear();
});

describe('settings', () => {
  it('returns defaults when nothing is stored', async () => {
    expect(await getSettings()).toEqual(DEFAULT_SETTINGS);
  });

  it('merges saved patches over defaults', async () => {
    await saveSettings({ pricePerKWh: 12.5, currency: 'PHP' });
    await saveSettings({ ocr: { angle: 16, crop: { x: 0.4, y: 0.3, w: 0.3, h: 0.1 } } });
    const s = await getSettings();
    expect(s.pricePerKWh).toBe(12.5);
    expect(s.currency).toBe('PHP');
    expect(s.ocr.angle).toBe(16);
    expect(s.location).toBeNull();
  });
});

describe('readings', () => {
  it('saves, lists by time and deletes', async () => {
    const b = R('2026-12-04T00:00:00.000Z', 6);
    const a = R('2026-12-03T00:00:00.000Z', 5);
    await saveReading(b);
    await saveReading(a);
    expect((await listReadings()).map((r) => r.kWh)).toEqual([5, 6]);
    await deleteReading(a.id);
    expect(await listReadings()).toHaveLength(1);
  });

  it('replaces all readings atomically', async () => {
    await saveReading(R('2026-12-03T00:00:00.000Z', 5));
    await replaceAllReadings([R('2026-11-01T00:00:00.000Z', 1)]);
    expect((await listReadings()).map((r) => r.kWh)).toEqual([1]);
  });
});
