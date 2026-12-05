import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import type { Crop } from '../src/domain/types';
import { readMeterRobust } from '../src/ocr/robust';
import { makeSharpGrayAt } from './helpers/sharpGray';

const F5688 = fileURLToPath(new URL('./fixtures/meter-5688.jpg', import.meta.url));
const F1095 = fileURLToPath(new URL('./fixtures/meter-1095.jpg', import.meta.url));

const BASE: Crop = { x: 0.4307, y: 0.3378, w: 0.2755, h: 0.0975 };
const scale = (k: number, kh = k, dx = 0): Crop => {
  const cx = BASE.x + BASE.w / 2 + dx * BASE.w;
  const cy = BASE.y + BASE.h / 2;
  return { x: cx - (BASE.w * k) / 2, y: cy - (BASE.h * kh) / 2, w: BASE.w * k, h: BASE.h * kh };
};

// 1095 boxes are normalized to the photo rotated by the case's angle (same as the app). At 195 the
// brief's boxes frame the kWh row; at 180 the row is slanted ~15 degrees so the box must be wider and
// taller to contain the leading "1" (verified by extracting the crops to PNG).
const LOOSE_195: Crop = { x: 0.33, y: 0.37, w: 0.27, h: 0.12 };
const TIGHT_195: Crop = { x: 0.355, y: 0.395, w: 0.2, h: 0.075 };
const LOOSE_180: Crop = { x: 0.28, y: 0.36, w: 0.28, h: 0.14 };
const TIGHT_180: Crop = { x: 0.29, y: 0.375, w: 0.25, h: 0.115 };

type Row = { name: string; value: string | null; votes: string; uncertain: boolean; ms: number; calls: number };
const table: Row[] = [];
const sources = new Map<string, ReturnType<typeof makeSharpGrayAt>>();
function source(file: string, base: number) {
  const key = `${file}@${base}`;
  if (!sources.has(key)) {
    const angles: number[] = [];
    for (let d = -26; d <= 26; d++) angles.push(base + d);
    sources.set(key, makeSharpGrayAt(file, angles));
  }
  return sources.get(key)!;
}

async function run(name: string, file: string, angle: number, crop: Crop) {
  const grayAt = await source(file, angle);
  let calls = 0;
  const t0 = performance.now();
  const r = readMeterRobust((a, c) => {
    calls++;
    return grayAt(a, c);
  }, angle, crop);
  const ms = Math.round(performance.now() - t0);
  table.push({ name, value: r.value, votes: r.candidates.map((c) => `${c.text}:${c.votes}`).join(' ') + `/${r.total}`, uncertain: r.uncertain, ms, calls });
  expect(calls).toBeLessThanOrEqual(60);
  expect(ms).toBeLessThan(4000);
  return r;
}

afterAll(() => console.table(table));

describe('meter-5688 (true 5.688)', () => {
  const cases: [string, number, Crop][] = [
    ['fixture crop @16', 16, BASE],
    ['margin 1.6x @16', 16, scale(1.6)],
    ['margin 2x @16', 16, scale(2)],
    ['1.6x taller @16', 16, scale(1, 1.6)],
    ['shift +15% x @16', 16, scale(1, 1, 0.15)],
    ['shift -15% x @16', 16, scale(1, 1, -0.15)],
    ['fixture crop @4', 4, BASE],
    ['fixture crop @28', 28, BASE],
  ];
  for (const [name, angle, crop] of cases) {
    it(name, async () => {
      const r = await run(`5688 ${name}`, F5688, angle, crop);
      expect(r.value).toBe('5.688');
      expect(r.uncertain).toBe(false);
    }, 60_000);
  }
});

describe('meter-1095 (true 10.95)', () => {
  const cases: [string, number, Crop][] = [
    ['loose @180', 180, LOOSE_180],
    ['tight @180', 180, TIGHT_180],
    ['loose @195', 195, LOOSE_195],
    ['tight @195', 195, TIGHT_195],
  ];
  for (const [name, angle, crop] of cases) {
    it(name, async () => {
      const r = await run(`1095 ${name}`, F1095, angle, crop);
      expect(r.value).toBe('10.95');
    }, 60_000);
  }
});
