import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { readMeter, VOTE_ANGLES } from '../src/ocr/vote';
import type { GrayImage } from '../src/ocr/threshold';
import { sharpGray } from './helpers/sharpGray';

const FIXTURE = fileURLToPath(new URL('./fixtures/meter-5688.jpg', import.meta.url));
// Determined in the 2026-12-04 spike: 16° levels the display; crop frames the kWh row with margin.
const ANGLE = 16;
const CROP = { x: 0.4307, y: 0.3378, w: 0.2755, h: 0.0975 };

describe('real meter photo', () => {
  it('reads 5.688 by majority vote', async () => {
    const images = new Map<number, GrayImage>();
    for (const d of VOTE_ANGLES) images.set(ANGLE + d, await sharpGray(FIXTURE, ANGLE + d, CROP));
    const result = readMeter((a) => images.get(a) as GrayImage, ANGLE);
    expect(result.value).toBe('5.688');
    expect(result.candidates[0].votes).toBeGreaterThanOrEqual(result.total / 2);
    expect(result.uncertain).toBe(false);
  }, 60_000);
});
