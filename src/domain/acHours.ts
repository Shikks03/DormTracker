const HHMM = /^([01]\d|2[0-3]):([0-5]\d)$/;

const minutes = (t: string): number | null => {
  const m = HHMM.exec(t);
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
};

/** Hours the AC ran from `from` until `until` (HH:MM, nightly clock times; crossing midnight is fine).
 *  Equal times mean 24 h. Null when either time is missing or malformed. */
export function acHours(from: string | null | undefined, until: string | null | undefined): number | null {
  if (!from || !until) return null;
  const a = minutes(from);
  const b = minutes(until);
  if (a === null || b === null) return null;
  const diff = (b - a + 1440) % 1440;
  return (diff === 0 ? 1440 : diff) / 60;
}
