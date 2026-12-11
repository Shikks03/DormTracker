import { legacySessions } from '../domain/legacySessions';
import type { AcSession, Reading, Settings } from '../domain/types';

export const BACKUP_APP = 'dorm-ac-tracker';

type SerializedReading = Omit<Reading, 'photoThumb'> & { photoThumb: string | null };

export interface BackupFile {
  app: typeof BACKUP_APP;
  version: 1 | 2;
  exportedAt: string;
  settings: Settings;
  readings: SerializedReading[];
  sessions?: AcSession[]; // version 2 only; version 1 kept on/off times on the readings
}

function bytesToBase64(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

export async function blobToDataUrl(b: Blob): Promise<string> {
  return `data:${b.type || 'application/octet-stream'};base64,${bytesToBase64(new Uint8Array(await b.arrayBuffer()))}`;
}

export function dataUrlToBlob(url: string): Blob {
  const m = /^data:([^;,]*);base64,(.*)$/.exec(url);
  if (!m) throw new Error('Invalid data URL');
  const bin = atob(m[2]);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type: m[1] });
}

export async function toBackup(readings: Reading[], sessions: AcSession[], settings: Settings, now = new Date()): Promise<BackupFile> {
  return {
    app: BACKUP_APP,
    version: 2,
    exportedAt: now.toISOString(),
    settings,
    sessions,
    readings: await Promise.all(
      readings.map(async (r) => ({ ...r, photoThumb: r.photoThumb ? await blobToDataUrl(r.photoThumb) : null })),
    ),
  };
}

export function parseBackup(json: string): BackupFile {
  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch {
    throw new Error('Not a JSON file');
  }
  const f = raw as Partial<BackupFile> | null;
  if (!f || f.app !== BACKUP_APP) throw new Error('Not an AC Meter Log backup');
  if (f.version !== 1 && f.version !== 2) throw new Error(`Unsupported backup version ${String(f.version)}`);
  if (!Array.isArray(f.readings)) throw new Error('Backup has no readings list');
  f.readings.forEach((r, i) => {
    if (typeof r?.id !== 'string' || typeof r.kWh !== 'number' || Number.isNaN(Date.parse(r.takenAt))) {
      throw new Error(`Reading #${i + 1} is invalid`);
    }
  });
  if (f.version === 2) {
    if (!Array.isArray(f.sessions)) throw new Error('Backup has no AC sessions list');
    f.sessions.forEach((s, i) => {
      const start = Date.parse(s?.startAt);
      const ok = typeof s?.id === 'string' && !Number.isNaN(start) && (s.endAt === null || Date.parse(s.endAt) > start);
      if (!ok) throw new Error(`AC session #${i + 1} is invalid`);
    });
  }
  return f as BackupFile;
}

export function fromBackup(f: BackupFile): { readings: Reading[]; sessions: AcSession[] } {
  const readings = f.readings.map((r): Reading => ({
    acSetpoint: null,
    outdoorAvg: null,
    outdoorMax: null,
    note: '',
    isReset: false,
    ...(r as Pick<Reading, 'id' | 'takenAt' | 'kWh'>),
    photoThumb: r.photoThumb ? dataUrlToBlob(r.photoThumb) : null,
  }));
  const sessions =
    f.version === 1
      ? legacySessions(readings)
      : (f.sessions ?? []).map((s): AcSession => ({
          id: s.id,
          startAt: s.startAt,
          endAt: s.endAt,
          setpoint: s.setpoint ?? null,
          outdoorAvg: s.outdoorAvg ?? null,
        }));
  return { readings, sessions };
}

export function needsBackupReminder(readingCount: number, lastBackupAt: string | null, now = new Date()): boolean {
  if (readingCount < 3) return false;
  if (!lastBackupAt) return true;
  return now.getTime() - Date.parse(lastBackupAt) > 14 * 86_400_000;
}
