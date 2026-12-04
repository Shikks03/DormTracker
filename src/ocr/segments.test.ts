import { describe, expect, it } from 'vitest';
import { decodeSevenSegment } from './segments';

const SEGS: Record<string, string> = {
  '0': 'abcdef', '1': 'bc', '2': 'abged', '3': 'abgcd', '4': 'fgbc',
  '5': 'afgcd', '6': 'afgedc', '7': 'abc', '8': 'abcdefg', '9': 'abcdfg',
};

/** Draws an LCD-style number (segments separated by small gaps) into an ink mask.
 *  slant > 0 leans the tops of digits to the right, like the real meter. */
function render(text: string, slant = 0) {
  const DW = 50, DH = 90, T = 10, G = 3, PITCH = 80, M = 30;
  const rects: [number, number, number, number][] = [];
  let x = M;
  for (const ch of text) {
    if (ch === '.') {
      rects.push([x - 20, M + DH - 10, 10, 10]);
      continue;
    }
    const s = SEGS[ch];
    const add = (k: string, r: [number, number, number, number]) => { if (s.includes(k)) rects.push(r); };
    const hw = DW - 2 * (T + G);
    const vh = DH / 2 - 2 * G;
    add('a', [x + T + G, M, hw, T]);
    add('g', [x + T + G, M + DH / 2 - T / 2, hw, T]);
    add('d', [x + T + G, M + DH - T, hw, T]);
    add('f', [x, M + G, T, vh]);
    add('e', [x, M + DH / 2 + G, T, vh]);
    add('b', [x + DW - T, M + G, T, vh]);
    add('c', [x + DW - T, M + DH / 2 + G, T, vh]);
    x += PITCH;
  }
  const w = x + M, h = DH + 2 * M, cy = M + DH / 2;
  const ink = new Uint8Array(w * h);
  for (let py = 0; py < h; py++) {
    for (let px = 0; px < w; px++) {
      const xu = px - (cy - py) * slant;
      if (rects.some(([rx, ry, rw, rh]) => xu >= rx && xu < rx + rw && py >= ry && py < ry + rh)) ink[py * w + px] = 1;
    }
  }
  return { ink, w, h };
}

describe('decodeSevenSegment', () => {
  const cases = ['5.688', '0.123', '4.567', '89.01', '7.777', '3.141', '12.30', '1.111', '20.96'];
  for (const text of cases) {
    for (const slant of [0, 0.12, 0.2]) {
      it(`reads ${text} at slant ${slant}`, () => {
        const { ink, w, h } = render(text, slant);
        expect(decodeSevenSegment(ink, w, h).text).toBe(text);
      });
    }
  }

  it('ignores a frame line touching the border', () => {
    const { ink, w, h } = render('5.688', 0.12);
    for (let x = 0; x < w; x++) ink[2 * w + x] = 1;
    expect(decodeSevenSegment(ink, w, h).text).toBe('5.688');
  });

  it('returns empty text for a blank image', () => {
    expect(decodeSevenSegment(new Uint8Array(100 * 50), 100, 50).text).toBe('');
  });
});
