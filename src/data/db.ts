import Dexie, { type Table } from 'dexie';
import { DEFAULT_SETTINGS, type Reading, type Settings } from '../domain/types';

interface SettingsRow {
  key: string;
  value: Partial<Settings>;
}

export class AppDB extends Dexie {
  readings!: Table<Reading, string>;
  settings!: Table<SettingsRow, string>;

  constructor(name = 'dorm-ac-tracker') {
    super(name);
    this.version(1).stores({ readings: 'id, takenAt', settings: 'key' });
  }
}

export const db = new AppDB();

export const newId = (): string => crypto.randomUUID();

export function mergeSettings(v: Partial<Settings> | undefined): Settings {
  return {
    ...DEFAULT_SETTINGS,
    ...v,
    ocr: { ...DEFAULT_SETTINGS.ocr, ...v?.ocr, crop: { ...DEFAULT_SETTINGS.ocr.crop, ...v?.ocr?.crop } },
  };
}

export async function getSettings(): Promise<Settings> {
  return mergeSettings((await db.settings.get('app'))?.value);
}

export async function saveSettings(patch: Partial<Settings>): Promise<void> {
  const current = await getSettings();
  await db.settings.put({ key: 'app', value: { ...current, ...patch } });
}

export function listReadings(): Promise<Reading[]> {
  return db.readings.orderBy('takenAt').toArray();
}

export async function saveReading(r: Reading): Promise<void> {
  await db.readings.put(r);
  void requestPersistentStorage();
}

export async function clearTempsAfter(takenAt: string, excludeId?: string): Promise<void> {
  const t = Date.parse(takenAt);
  const all = await db.readings.toArray();
  const next = all
    .filter((x) => x.id !== excludeId && Date.parse(x.takenAt) > t)
    .sort((a, b) => Date.parse(a.takenAt) - Date.parse(b.takenAt))[0];
  if (next && (next.outdoorAvg !== null || next.outdoorMax !== null)) {
    await db.readings.update(next.id, { outdoorAvg: null, outdoorMax: null });
  }
}

export async function deleteReading(id: string): Promise<void> {
  const r = await db.readings.get(id);
  await db.readings.delete(id);
  if (r) await clearTempsAfter(r.takenAt, id);
}

export async function putReadings(rs: Reading[]): Promise<void> {
  await db.readings.bulkPut(rs);
}

export async function replaceAllReadings(rs: Reading[]): Promise<void> {
  await db.transaction('rw', db.readings, async () => {
    await db.readings.clear();
    await db.readings.bulkPut(rs);
  });
}

export async function requestPersistentStorage(): Promise<boolean> {
  try {
    if (typeof navigator !== 'undefined' && navigator.storage?.persist) return await navigator.storage.persist();
  } catch {
    // not supported: data still saved, just evictable
  }
  return false;
}
