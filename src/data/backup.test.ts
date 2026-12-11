import { describe, expect, it } from 'vitest';
import { fromBackup, needsBackupReminder, parseBackup, toBackup } from './backup';
import { DEFAULT_SETTINGS, type AcSession, type Reading } from '../domain/types';

const reading: Reading = {
  id: 'a', takenAt: '2026-12-04T00:01:00.000Z', kWh: 5.688, acSetpoint: 24, outdoorAvg: 27.5, outdoorMax: 30,
  photoThumb: new Blob([new Uint8Array([1, 2, 3])], { type: 'image/jpeg' }), note: 'hi', isReset: false,
};

const session: AcSession = { id: 's', startAt: '2026-12-03T14:00:00.000Z', endAt: '2026-12-03T22:00:00.000Z', setpoint: 23, outdoorAvg: 27 };

describe('backup', () => {
  it('round-trips readings including the photo blob', async () => {
    const file = await toBackup([reading], [session], DEFAULT_SETTINGS, new Date('2026-12-04T10:00:00Z'));
    const parsed = parseBackup(JSON.stringify(file));
    const { readings: [r], sessions } = fromBackup(parsed);
    expect(sessions).toEqual([session]);
    expect(r).toMatchObject({ id: 'a', kWh: 5.688, acSetpoint: 24, note: 'hi' });
    expect(r.photoThumb?.type).toBe('image/jpeg');
    expect(new Uint8Array(await (r.photoThumb as Blob).arrayBuffer())).toEqual(new Uint8Array([1, 2, 3]));
    expect(parsed.exportedAt).toBe('2026-12-04T10:00:00.000Z');
  });

  it('rejects files that are not backups', () => {
    expect(() => parseBackup('nope')).toThrow('Not a JSON file');
    expect(() => parseBackup('{"app":"other"}')).toThrow('Not an AC Meter Log backup');
    expect(() => parseBackup('{"app":"dorm-ac-tracker","version":3,"readings":[]}')).toThrow('Unsupported backup version 3');
    expect(() => parseBackup('{"app":"dorm-ac-tracker","version":1,"readings":[{"id":1}]}')).toThrow('Reading #1 is invalid');
    expect(() => parseBackup('{"app":"dorm-ac-tracker","version":2,"readings":[]}')).toThrow('no AC sessions list');
    const bad = { app: 'dorm-ac-tracker', version: 2, readings: [], sessions: [{ ...session, endAt: session.startAt }] };
    expect(() => parseBackup(JSON.stringify(bad))).toThrow('AC session #1 is invalid');
  });

  it('turns on/off times in a version 1 file into sessions, but never in version 2', () => {
    const at = (d: number, h: number) => new Date(2026, 11, d, h).toISOString();
    const rows = [
      { id: 'a', takenAt: at(3, 8), kWh: 5, photoThumb: null },
      { id: 'b', takenAt: at(4, 8), kWh: 7, acSetpoint: 23, acFrom: '22:00', acUntil: '06:00', photoThumb: null },
    ];
    const file = { app: 'dorm-ac-tracker', exportedAt: at(4, 9), settings: DEFAULT_SETTINGS, readings: rows };
    const v1 = fromBackup(parseBackup(JSON.stringify({ ...file, version: 1 })));
    expect(v1.readings).toHaveLength(2);
    expect(v1.sessions).toEqual([{ id: 'legacy-b-2026-12-03', startAt: at(3, 22), endAt: at(4, 6), setpoint: 23, outdoorAvg: null }]);
    expect(fromBackup(parseBackup(JSON.stringify({ ...file, version: 2, sessions: [] }))).sessions).toEqual([]);
  });

  it('reminds after 14 days once there are 3+ readings', () => {
    const now = new Date('2026-12-20T00:00:00Z');
    expect(needsBackupReminder(2, null, now)).toBe(false);
    expect(needsBackupReminder(3, null, now)).toBe(true);
    expect(needsBackupReminder(3, '2026-12-10T00:00:00Z', now)).toBe(false);
    expect(needsBackupReminder(3, '2026-12-01T00:00:00Z', now)).toBe(true);
  });
});
