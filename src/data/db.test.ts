import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import Dexie from 'dexie';
import {
  AppDB, clearTempsAfter, db, deleteReading, deleteSession, getSettings, listReadings, listSessions, mergeAll, newId,
  replaceAll, saveReading, saveReadingWithSessions, saveSession, saveSettings,
} from './db';
import { DEFAULT_SETTINGS, type AcSession, type Reading } from '../domain/types';

const R = (takenAt: string, kWh: number): Reading => ({
  id: newId(), takenAt, kWh, acSetpoint: 24, outdoorAvg: null, outdoorMax: null, photoThumb: null, note: '', isReset: false,
});

beforeEach(async () => {
  await db.readings.clear();
  await db.settings.clear();
  await db.sessions.clear();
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
    await replaceAll([R('2026-11-01T00:00:00.000Z', 1)]);
    expect((await listReadings()).map((r) => r.kWh)).toEqual([1]);
  });
});

const S = (id: string, startAt: string, endAt: string | null, outdoorAvg: number | null = null): AcSession => ({
  id, startAt, endAt, setpoint: 23, outdoorAvg,
});

describe('replaceAll with sessions', () => {
  it('replaces readings and sessions in one go', async () => {
    await saveReading(R('2026-12-03T00:00:00.000Z', 5));
    await saveSession(S('old', '2026-12-01T14:00:00.000Z', '2026-12-01T22:00:00.000Z'));
    await replaceAll([R('2026-11-01T00:00:00.000Z', 1)], [S('new', '2026-11-01T14:00:00.000Z', '2026-11-01T22:00:00.000Z')]);
    expect((await listReadings()).map((r) => r.kWh)).toEqual([1]);
    expect((await listSessions()).map((s) => s.id)).toEqual(['new']);
  });
});

describe('sessions', () => {
  it('saves, lists by start and deletes', async () => {
    await saveSession(S('b', '2026-12-03T14:00:00.000Z', null));
    await saveSession(S('a', '2026-12-02T14:00:00.000Z', '2026-12-02T22:00:00.000Z'));
    expect((await listSessions()).map((s) => s.id)).toEqual(['a', 'b']);
    await deleteSession('a');
    expect((await listSessions()).map((s) => s.id)).toEqual(['b']);
  });

  it('clears the temperature only when a time changes', async () => {
    const s = S('a', '2026-12-02T14:00:00.000Z', '2026-12-02T22:00:00.000Z', 27);
    await saveSession(s);
    await saveSession({ ...s, setpoint: 25 });
    expect((await listSessions())[0]).toMatchObject({ setpoint: 25, outdoorAvg: 27 });
    await saveSession({ ...s, endAt: '2026-12-02T21:00:00.000Z' });
    expect((await listSessions())[0].outdoorAvg).toBeNull();
  });

  it('saves a reading and its session changes together', async () => {
    await saveSession(S('old', '2026-12-01T14:00:00.000Z', '2026-12-01T22:00:00.000Z'));
    await saveReadingWithSessions(R('2026-12-03T00:00:00.000Z', 5), [S('new', '2026-12-02T14:00:00.000Z', '2026-12-02T22:00:00.000Z')], ['old']);
    expect(await listReadings()).toHaveLength(1);
    expect((await listSessions()).map((s) => s.id)).toEqual(['new']);
  });

  it('merge skips sessions that overlap a different one and replaces equal ids', async () => {
    await saveSession(S('a', '2026-12-02T14:00:00.000Z', '2026-12-02T22:00:00.000Z'));
    const skipped = await mergeAll([], [
      { ...S('a', '2026-12-02T14:00:00.000Z', '2026-12-02T22:00:00.000Z'), setpoint: 25 },
      S('clash', '2026-12-02T20:00:00.000Z', '2026-12-02T23:00:00.000Z'),
      S('c', '2026-12-03T14:00:00.000Z', '2026-12-03T22:00:00.000Z'),
    ]);
    expect(skipped).toBe(1);
    expect((await listSessions()).map((s) => [s.id, s.setpoint])).toEqual([['a', 25], ['c', 23]]);
  });
});

describe('merging a version 1 backup', () => {
  it('adds converted sessions but keeps the ones already corrected here', async () => {
    const S = (id: string, startAt: string, endAt: string): AcSession => ({ id, startAt, endAt, setpoint: 23, outdoorAvg: null });
    const corrected = { ...S('legacy-b-2026-12-02', '2026-12-02T15:30:00.000Z', '2026-12-02T21:00:00.000Z'), setpoint: 24, outdoorAvg: 27 };
    await saveSession(corrected);
    const skipped = await mergeAll([], [
      S('legacy-b-2026-12-02', '2026-12-02T14:00:00.000Z', '2026-12-02T22:00:00.000Z'),
      S('legacy-c-2026-12-03', '2026-12-03T14:00:00.000Z', '2026-12-03T22:00:00.000Z'),
    ], true);
    expect(skipped).toBe(0);
    const stored = await listSessions();
    expect(stored.map((s) => s.id)).toEqual(['legacy-b-2026-12-02', 'legacy-c-2026-12-03']);
    expect(stored[0]).toEqual(corrected);
  });
});

describe('upgrade from version 1', () => {
  it('keeps readings and turns their on/off times into sessions', async () => {
    const name = 'upgrade-test';
    const at = (d: number, h: number) => new Date(2026, 11, d, h).toISOString();
    const v1 = new Dexie(name);
    v1.version(1).stores({ readings: 'id, takenAt', settings: 'key' });
    const rows = [
      { ...R(at(3, 8), 5), id: 'a' },
      { ...R(at(4, 8), 7), id: 'b', acFrom: '22:00', acUntil: '06:00' },
    ];
    await v1.table('readings').bulkPut(rows);
    v1.close();

    const v2 = new AppDB(name);
    expect(await v2.readings.toArray()).toEqual(rows);
    expect(await v2.sessions.toArray()).toEqual([
      { id: 'legacy-b-2026-12-03', startAt: at(3, 22), endAt: at(4, 6), setpoint: 24, outdoorAvg: null },
    ]);
    v2.close();
    await Dexie.delete(name);
  });
});

describe('upgrade with damaged rows', () => {
  it('still opens, keeps every reading and converts the good ones', async () => {
    const name = 'upgrade-damaged';
    const at = (d: number, h: number) => new Date(2026, 11, d, h).toISOString();
    const v1 = new Dexie(name);
    v1.version(1).stores({ readings: 'id, takenAt', settings: 'key' });
    const times = { acFrom: '22:00', acUntil: '06:00' };
    const { acSetpoint: _, ...noSetting } = { ...R(at(5, 8), 9), id: 'c', ...times };
    await v1.table('readings').bulkPut([
      { ...R(at(3, 8), 5), id: 'a' },
      { ...R(at(4, 8), 7), id: 'b', ...times },
      noSetting,
      { ...R('garbage', 11), id: 'd', ...times },
    ]);
    v1.close();

    const v2 = new AppDB(name);
    expect(await v2.readings.count()).toBe(4);
    expect((await v2.sessions.toArray()).map((s) => [s.id, s.setpoint])).toEqual([
      ['legacy-b-2026-12-03', 24],
      ['legacy-c-2026-12-04', null],
    ]);
    v2.close();
    await Dexie.delete(name);
  });
});

describe('stale outdoor temps', () => {
  const T = (takenAt: string, kWh: number): Reading => ({ ...R(takenAt, kWh), outdoorAvg: 30, outdoorMax: 35 });
  const seed = async () => {
    const a = T('2026-12-01T00:00:00.000Z', 1);
    const b = T('2026-12-02T00:00:00.000Z', 2);
    const c = T('2026-12-03T00:00:00.000Z', 3);
    await replaceAll([a, b, c]);
    return { a, b, c };
  };

  it('deleting a reading clears the following reading temps only', async () => {
    const { a, b, c } = await seed();
    await deleteReading(b.id);
    const rs = await listReadings();
    expect(rs.find((r) => r.id === c.id)).toMatchObject({ outdoorAvg: null, outdoorMax: null });
    expect(rs.find((r) => r.id === a.id)).toMatchObject({ outdoorAvg: 30, outdoorMax: 35 });
  });

  it('clearTempsAfter clears only the next reading after a time', async () => {
    const { a, b, c } = await seed();
    await clearTempsAfter('2026-12-01T12:00:00.000Z');
    const rs = await listReadings();
    expect(rs.find((r) => r.id === a.id)?.outdoorAvg).toBe(30);
    expect(rs.find((r) => r.id === b.id)?.outdoorAvg).toBeNull();
    expect(rs.find((r) => r.id === c.id)?.outdoorAvg).toBe(30);
  });

  it('is a no-op after the last reading', async () => {
    await seed();
    await clearTempsAfter('2026-12-04T00:00:00.000Z');
    expect((await listReadings()).every((r) => r.outdoorAvg === 30)).toBe(true);
  });

  it('skips excludeId', async () => {
    const { b, c } = await seed();
    await clearTempsAfter('2026-12-01T12:00:00.000Z', b.id);
    const rs = await listReadings();
    expect(rs.find((r) => r.id === b.id)?.outdoorAvg).toBe(30);
    expect(rs.find((r) => r.id === c.id)?.outdoorAvg).toBeNull();
  });
});
