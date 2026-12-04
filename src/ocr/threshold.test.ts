import { describe, expect, it } from 'vitest';
import { adaptiveThreshold } from './threshold';
import { components } from './components';

describe('adaptiveThreshold', () => {
  it('finds dark marks on a strong left-to-right brightness gradient', () => {
    const w = 120;
    const h = 40;
    const data = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) data[y * w + x] = 230 - x;
    for (const x0 of [10, 90]) for (let y = 15; y < 25; y++) for (let x = x0; x < x0 + 10; x++) data[y * w + x] -= 40;
    const ink = adaptiveThreshold({ data, width: w, height: h }, 0.6, 12);
    // A global threshold can't get both: the bright-side mark (175) is brighter than the dark-side background (135).
    expect(ink[20 * w + 15]).toBe(1); // mark on bright side
    expect(ink[20 * w + 95]).toBe(1); // mark on dark side
    expect(ink[5 * w + 15]).toBe(0);
    expect(ink[5 * w + 95]).toBe(0);
  });
});

describe('components', () => {
  it('labels separate 4-connected blobs with bounding boxes', () => {
    const w = 10;
    const h = 5;
    const ink = new Uint8Array(w * h);
    for (const [x, y] of [[1, 1], [2, 1], [1, 2], [7, 3], [8, 3]]) ink[y * w + x] = 1;
    const cs = components(ink, w, h);
    expect(cs).toHaveLength(2);
    expect(cs[0]).toMatchObject({ x0: 1, y0: 1, x1: 2, y1: 2, w: 2, h: 2, area: 3 });
    expect(cs[1]).toMatchObject({ x0: 7, y0: 3, x1: 8, y1: 3, area: 2 });
  });
});
