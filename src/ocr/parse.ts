export type PlausibilityFlag = 'lower-than-previous' | 'too-large-jump';

export interface ParsedText {
  kWh: number | null;
  decimalInserted: boolean;
}

const MAX_KWH_PER_DAY = 30;

// The meter shows X.XXX below 10 kWh, XX.XX from 10 and XXX.X from 100. With a missed dot, use the
// previous reading to choose: smallest candidate >= prev, else the closest one.
function pickDecimalPosition(digits: string, prevKWh?: number | null): number {
  const candidates = [1, 2, 3].map((i) => Number(`${digits.slice(0, i)}.${digits.slice(i)}`));
  if (prevKWh == null) return candidates[0];
  const atOrAbove = candidates.filter((c) => c >= prevKWh);
  if (atOrAbove.length) return atOrAbove[0];
  return candidates.reduce((best, c) => (Math.abs(c - prevKWh) < Math.abs(best - prevKWh) ? c : best));
}

export function parseMeterText(text: string | null, prevKWh?: number | null): ParsedText {
  const t = (text ?? '').trim();
  if (/^\d{1,5}\.\d{1,3}$/.test(t)) return { kWh: Number(t), decimalInserted: false };
  if (/^\d{4}$/.test(t)) return { kWh: pickDecimalPosition(t, prevKWh), decimalInserted: true };
  return { kWh: null, decimalInserted: false };
}

export function checkPlausibility(
  kWh: number,
  prev: { kWh: number; takenAt: string } | null,
  takenAt: string,
): PlausibilityFlag[] {
  if (!prev) return [];
  if (kWh < prev.kWh) return ['lower-than-previous'];
  const days = Math.max(1, (Date.parse(takenAt) - Date.parse(prev.takenAt)) / 86_400_000);
  return kWh - prev.kWh > MAX_KWH_PER_DAY * days ? ['too-large-jump'] : [];
}
