import { db, getSettings, listReadings } from './db';
import { fetchPeriodTemps } from './weather';

/** Fills outdoor temps for readings that close a period and don't have them yet.
 *  Failures are swallowed; the next call retries. Returns how many readings were filled. */
export async function fillMissingTemps(): Promise<number> {
  const settings = await getSettings();
  if (!settings.location) return 0;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return 0;
  const readings = await listReadings();
  let filled = 0;
  for (let i = 1; i < readings.length; i++) {
    const r = readings[i];
    if (r.outdoorAvg !== null) continue;
    try {
      const t = await fetchPeriodTemps(settings.location, readings[i - 1].takenAt, r.takenAt);
      if (t) {
        await db.readings.update(r.id, { outdoorAvg: t.avg, outdoorMax: t.max });
        filled++;
      }
    } catch {
      // offline or API error: retry on next call
    }
  }
  return filled;
}
