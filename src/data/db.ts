import Dexie, { type Table } from 'dexie';
import { legacySessions } from '../domain/legacySessions';
import { sessionsOverlap } from '../domain/sessions';
import { DEFAULT_SETTINGS, type AcSession, type Reading, type Settings } from '../domain/types';

interface SettingsRow {
  key: string;
  value: Partial<Settings>;
}

export class AppDB extends Dexie {
  readings!: Table<Reading, string>;
  settings!: Table<SettingsRow, string>;
  sessions!: Table<AcSession, string>;

  constructor(name = 'dorm-ac-tracker') {
    super(name);
    this.version(1).stores({ readings: 'id, takenAt', settings: 'key' });
    // v2 moves the on/off times out of readings. The old fields stay on the readings, so nothing is lost.
    this.version(2)
      .stores({ sessions: 'id, startAt' })
      .upgrade(async (tx) => {
        const readings = (await tx.table('readings').toArray()) as Reading[];
        let converted: AcSession[] = [];
        try {
          converted = legacySessions(readings);
        } catch (e) {
          // An error here would undo the upgrade and lock the user out of their readings on every start.
          console.error('Could not convert the old AC times', e);
        }
        await tx.table('sessions').bulkPut(converted);
      });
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

export function listSessions(): Promise<AcSession[]> {
  return db.sessions.orderBy('startAt').toArray();
}

/** Saves a session. A changed on or off time drops its temperature so the weather sync fetches it again. */
export async function saveSession(s: AcSession): Promise<void> {
  const old = await db.sessions.get(s.id);
  const moved = old !== undefined && (old.startAt !== s.startAt || old.endAt !== s.endAt);
  await db.sessions.put(moved ? { ...s, outdoorAvg: null } : s);
  void requestPersistentStorage();
}

export async function deleteSession(id: string): Promise<void> {
  await db.sessions.delete(id);
}

/** Saves a reading together with the session changes made on its confirm screen: all or nothing. */
export async function saveReadingWithSessions(r: Reading, changed: AcSession[], removedIds: string[]): Promise<void> {
  await db.transaction('rw', db.readings, db.sessions, async () => {
    await db.sessions.bulkDelete(removedIds);
    for (const s of changed) await saveSession(s);
    await db.readings.put(r);
  });
  void requestPersistentStorage();
}

export async function replaceAll(readings: Reading[], sessions: AcSession[] = []): Promise<void> {
  await db.transaction('rw', db.readings, db.sessions, async () => {
    await db.readings.clear();
    await db.sessions.clear();
    await db.readings.bulkPut(readings);
    await db.sessions.bulkPut(sessions);
  });
}

/** Adds imported rows, matching by id. A session that overlaps a different existing one is skipped.
 *  Sessions converted from a version 1 file (`converted`) never replace a stored one: that one may have been corrected.
 *  Returns how many overlapping sessions were skipped. */
export async function mergeAll(readings: Reading[], sessions: AcSession[], converted = false): Promise<number> {
  return db.transaction('rw', db.readings, db.sessions, async () => {
    await db.readings.bulkPut(readings);
    const kept = new Map((await db.sessions.toArray()).map((s) => [s.id, s]));
    let skipped = 0;
    for (const s of sessions) {
      if (converted && kept.has(s.id)) continue;
      if ([...kept.values()].some((k) => k.id !== s.id && sessionsOverlap(k, s))) {
        skipped++;
        continue;
      }
      kept.set(s.id, s);
      await db.sessions.put(s);
    }
    return skipped;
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
