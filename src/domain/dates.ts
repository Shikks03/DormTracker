const pad = (n: number) => String(n).padStart(2, '0');

export const NIGHT_ANCHOR_HOUR = 3;

export function dateKey(d: Date): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function parseKey(key: string): Date {
  const [y, m, d] = key.split('-').map(Number);
  return new Date(y, m - 1, d);
}

export function addDays(key: string, n: number): string {
  const d = parseKey(key);
  d.setDate(d.getDate() + n);
  return dateKey(d);
}

/** Local timestamp (ms) of a clock time on a date key. */
export function atTime(key: string, hours: number, minutes = 0): number {
  const d = parseKey(key);
  d.setHours(hours, minutes, 0, 0);
  return d.getTime();
}

export function monthOf(key: string): string {
  return key.slice(0, 7);
}

export function daysInMonth(month: string): number {
  const [y, m] = month.split('-').map(Number);
  return new Date(y, m, 0).getDate();
}

export function addMonths(month: string, n: number): string {
  const [y, m] = month.split('-').map(Number);
  const d = new Date(y, m - 1 + n, 1);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
}

/** Night D runs from the evening of D to the morning of D+1; its anchor is 03:00 on D+1.
 *  Returns the night keys whose anchor lies in (start, end]. */
export function nightsBetween(startISO: string, endISO: string): string[] {
  const s = new Date(startISO);
  const e = new Date(endISO);
  const anchor = new Date(s.getFullYear(), s.getMonth(), s.getDate(), NIGHT_ANCHOR_HOUR);
  if (anchor <= s) anchor.setDate(anchor.getDate() + 1);
  const out: string[] = [];
  while (anchor <= e) {
    out.push(addDays(dateKey(anchor), -1));
    anchor.setDate(anchor.getDate() + 1);
  }
  return out;
}

export function toLocalInput(iso: string): string {
  const d = new Date(iso);
  return `${dateKey(d)}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function fromLocalInput(value: string): string {
  return new Date(value).toISOString();
}

/** The time shown in an input, or the exact original when the minute shown wasn't changed. */
export function fromLocalInputOr(value: string, original: string | null): string {
  return original !== null && value === toLocalInput(original) ? original : fromLocalInput(value);
}

export function formatShort(key: string): string {
  return parseKey(key).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

export function formatDateTime(iso: string): string {
  return new Date(iso).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}

export function formatTime(iso: string): string {
  return new Date(iso).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
}

/** ISO timestamp for 07:30 local on a date key: a morning reading closes the previous night. */
export function morningOf(key: string): string {
  const d = parseKey(key);
  d.setHours(7, 30, 0, 0);
  return d.toISOString();
}
