import { describe, expect, it } from 'vitest';
import { fromBackup, needsBackupReminder, parseBackup, toBackup } from './backup';
import { DEFAULT_SETTINGS, type Reading } from '../domain/types';

const reading: Reading = {
  id: 'a', takenAt: '2026-12-04T00:01:00.000Z', kWh: 5.688, acSetpoint: 24, outdoorAvg: 27.5, outdoorMax: 30,
  photoThumb: new Blob([new Uint8Array([1, 2, 3])], { type: 'image/jpeg' }), note: 'hi', isReset: false,
};

describe('backup', () => {
  it('round-trips readings including the photo blob', async () => {
    const file = await toBackup([reading], DEFAULT_SETTINGS, new Date('2026-12-04T10:00:00Z'));
    const parsed = parseBackup(JSON.stringify(file));
    const [r] = fromBackup(parsed);
    expect(r).toMatchObject({ id: 'a', kWh: 5.688, acSetpoint: 24, note: 'hi' });
    expect(r.photoThumb?.type).toBe('image/jpeg');
    expect(new Uint8Array(await (r.photoThumb as Blob).arrayBuffer())).toEqual(new Uint8Array([1, 2, 3]));
    expect(parsed.exportedAt).toBe('2026-12-04T10:00:00.000Z');
  });

  it('rejects files that are not backups', () => {
    expect(() => parseBackup('nope')).toThrow('Not a JSON file');
    expect(() => parseBackup('{"app":"other"}')).toThrow('Not an AC Meter Log backup');
    expect(() => parseBackup('{"app":"dorm-ac-tracker","version":2,"readings":[]}')).toThrow('Unsupported backup version 2');
    expect(() => parseBackup('{"app":"dorm-ac-tracker","version":1,"readings":[{"id":1}]}')).toThrow('Reading #1 is invalid');
  });

  it('reminds after 14 days once there are 3+ readings', () => {
    const now = new Date('2026-12-20T00:00:00Z');
    expect(needsBackupReminder(2, null, now)).toBe(false);
    expect(needsBackupReminder(3, null, now)).toBe(true);
    expect(needsBackupReminder(3, '2026-12-10T00:00:00Z', now)).toBe(false);
    expect(needsBackupReminder(3, '2026-12-01T00:00:00Z', now)).toBe(true);
  });
});
