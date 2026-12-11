import { db, getSettings, listReadings, listSessions } from './db';
import { fetchPeriodTemps, wholeHours } from './weather';

async function fillOnce(): Promise<number> {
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
  for (const s of await listSessions()) {
    if (s.outdoorAvg !== null || s.endAt === null || Date.parse(s.endAt) > Date.now()) continue;
    try {
      const [from, to] = wholeHours(Date.parse(s.startAt), Date.parse(s.endAt));
      const t = await fetchPeriodTemps(settings.location, from, to);
      if (!t) continue;
      // Skip the write if the times were edited while the request was running.
      filled += await db.sessions
        .where('id')
        .equals(s.id)
        .and((x) => x.startAt === s.startAt && x.endAt === s.endAt)
        .modify({ outdoorAvg: t.avg });
    } catch {
      // offline or API error: retry on next call
    }
  }
  return filled;
}

let inFlight: Promise<number> | null = null;
let rerun = false;

/** Fills outdoor temps for readings that close a period and for ended AC sessions that don't have them yet.
 *  Failures are swallowed; the next call retries. Returns how many rows were filled.
 *  Concurrent calls are coalesced into the running sync with at most one follow-up pass. */
export function fillMissingTemps(): Promise<number> {
  if (inFlight) {
    rerun = true;
    return inFlight;
  }
  inFlight = (async () => {
    let total = 0;
    do {
      rerun = false;
      total += await fillOnce();
    } while (rerun);
    return total;
  })().finally(() => {
    inFlight = null;
  });
  return inFlight;
}
