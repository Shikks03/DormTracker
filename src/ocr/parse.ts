export type PlausibilityFlag = 'lower-than-previous' | 'too-large-jump';

export interface ParsedText {
  kWh: number | null;
  decimalInserted: boolean;
}

const MAX_KWH_PER_DAY = 30;

export function parseMeterText(text: string | null): ParsedText {
  const t = (text ?? '').trim();
  if (/^\d{1,5}\.\d{1,3}$/.test(t)) return { kWh: Number(t), decimalInserted: false };
  if (/^\d{4}$/.test(t)) return { kWh: Number(`${t[0]}.${t.slice(1)}`), decimalInserted: true };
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
