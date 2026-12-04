import { components, type Component } from './components';

// Segment order a b c d e f g → digit. Includes common variants (6/9 without tail, 7 with f).
const SEGMAP: Record<string, string> = {
  '1111110': '0', '0110000': '1', '1101101': '2', '1111001': '3', '0110011': '4',
  '1011011': '5', '1011111': '6', '1110000': '7', '1111111': '8', '1111011': '9',
  '0011111': '6', '1110011': '9', '1110010': '7',
};

// Sampling zones [u0, v0, u1, v1] as fractions of the digit box, for a b c d e f g.
const ZONES: [number, number, number, number][] = [
  [0.3, 0.0, 0.7, 0.14],
  [0.78, 0.18, 1.0, 0.4],
  [0.78, 0.6, 1.0, 0.82],
  [0.3, 0.86, 0.7, 1.0],
  [0.0, 0.6, 0.22, 0.82],
  [0.0, 0.18, 0.22, 0.4],
  [0.3, 0.43, 0.7, 0.57],
];

export interface DecodeResult {
  text: string; // digits, '.', and '?' for unrecognized digits
  slantDeg: number;
}

interface Group {
  x0: number;
  x1: number;
  y0: number;
  y1: number;
  parts: Component[];
}

export function decodeSevenSegment(inkIn: Uint8Array, w: number, h: number): DecodeResult {
  const ink = Uint8Array.from(inkIn);

  // 1. Drop blobs touching the border (frame, cut-off neighbours), specks and long lines.
  for (const c of components(ink, w, h)) {
    const border = c.x0 === 0 || c.y0 === 0 || c.x1 === w - 1 || c.y1 === h - 1;
    const speck = c.area < w * h * 0.0005;
    const line = c.w > 6 * c.h || c.h > 6 * c.w || c.w > w * 0.6;
    if (border || speck || line) for (const p of c.pixels) ink[p] = 0;
  }

  // 2. Digit band: longest run of rows containing ink, allowing gaps up to 6% of height.
  const rows = new Array<number>(h).fill(0);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) rows[y] += ink[y * w + x];
  let band: [number, number] = [0, -1];
  let start = -1;
  let gap = 0;
  for (let y = 0; y <= h; y++) {
    const on = y < h && rows[y] > 0;
    if (on) {
      if (start < 0) start = y;
      gap = 0;
    } else if (start >= 0) {
      gap++;
      if (gap > h * 0.06 || y === h) {
        const end = y - gap;
        if (end - start > band[1] - band[0]) band = [start, end];
        start = -1;
        gap = 0;
      }
    }
  }
  const [top, bottom] = band;
  const H = bottom - top + 1;
  if (H < 10) return { text: '', slantDeg: 0 };

  // 3. Italic slant: median x-on-y regression slope of tall segments in the band.
  const slopes: number[] = [];
  for (const c of components(ink, w, h)) {
    if (c.y0 < top - 1 || c.y1 > bottom + 1 || !(c.h > 1.8 * c.w && c.h > H * 0.2)) continue;
    let sx = 0, sy = 0, syy = 0, sxy = 0;
    const n = c.pixels.length;
    for (const p of c.pixels) {
      const x = p % w;
      const y = (p / w) | 0;
      sx += x; sy += y; syy += y * y; sxy += x * y;
    }
    const den = n * syy - sy * sy;
    if (den > 0) slopes.push((n * sxy - sx * sy) / den);
  }
  slopes.sort((a, b) => a - b);
  const t = slopes.length ? -slopes[slopes.length >> 1] : 0;

  // 4. Shear upright around the band's middle row.
  const pad = Math.ceil(Math.abs(t) * h) + 1;
  const W = w + 2 * pad;
  const I = new Uint8Array(W * h);
  const mid = (top + bottom) / 2;
  for (let y = 0; y < h; y++) {
    const off = Math.round((y - mid) * t);
    for (let x = 0; x < w; x++) if (ink[y * w + x]) I[y * W + x + pad + off] = 1;
  }

  // 5. Split decimal dots from segments; group segments into digits by x-overlap.
  const comps = components(I, W, h);
  const isDot = (c: Component) => c.w < H * 0.22 && c.h < H * 0.22 && c.w / c.h > 0.4 && c.w / c.h < 2.5 && c.y0 > top + H * 0.65;
  const dots = comps.filter(isDot);
  const segs = comps.filter((c) => !isDot(c) && Math.max(c.w, c.h) > H * 0.15).sort((a, b) => a.x0 - b.x0);
  const groups: Group[] = [];
  for (const c of segs) {
    const g = groups[groups.length - 1];
    if (g && c.x0 <= g.x1 + H * 0.05) {
      g.x0 = Math.min(g.x0, c.x0);
      g.x1 = Math.max(g.x1, c.x1);
      g.y0 = Math.min(g.y0, c.y0);
      g.y1 = Math.max(g.y1, c.y1);
      g.parts.push(c);
    } else {
      groups.push({ x0: c.x0, x1: c.x1, y0: c.y0, y1: c.y1, parts: [c] });
    }
  }

  // 6. Classify each digit by sampling its 7 segment zones.
  const frac = (x0: number, y0: number, x1: number, y1: number) => {
    let ink2 = 0, total = 0;
    for (let y = Math.round(y0); y <= Math.round(y1); y++) {
      for (let x = Math.round(x0); x <= Math.round(x1); x++) {
        total++;
        if (x >= 0 && x < W && y >= 0 && y < h && I[y * W + x]) ink2++;
      }
    }
    return total ? ink2 / total : 0;
  };
  const isNarrow = (g: Group) => g.x1 - g.x0 + 1 < (g.y1 - g.y0 + 1) * 0.3;
  const hasLeft = (g: Group) => g.parts.some((c) => c.h > 1.5 * c.w && c.x0 <= g.x0 + (g.x1 - g.x0) * 0.15);
  const refWidths = groups.filter((g) => !isNarrow(g) && hasLeft(g)).map((g) => g.x1 - g.x0 + 1).sort((a, b) => a - b);
  const refW = refWidths.length ? refWidths[refWidths.length >> 1] : null;

  const digits = groups.map((g0) => {
    if (isNarrow(g0)) return { ch: '1', x0: g0.x0, x1: g0.x1 };
    // Digits without left verticals (3, 7) are anchored on their right edge.
    const g = hasLeft(g0) || refW === null ? g0 : { ...g0, x0: g0.x1 - refW + 1 };
    const gw = g.x1 - g.x0 + 1;
    const gh = g.y1 - g.y0 + 1;
    const bits = ZONES.map(([u0, v0, u1, v1]) => (frac(g.x0 + u0 * gw, g.y0 + v0 * gh, g.x0 + u1 * gw, g.y0 + v1 * gh) > 0.25 ? '1' : '0')).join('');
    return { ch: SEGMAP[bits] ?? '?', x0: g.x0, x1: g.x1 };
  });

  // 7. Insert a decimal point where a dot sits between two digits.
  let text = '';
  digits.forEach((d, i) => {
    text += d.ch;
    const next = digits[i + 1];
    if (next && dots.some((p) => p.x0 >= d.x1 - H * 0.08 && p.x1 <= next.x0 + H * 0.08)) text += '.';
  });
  return { text, slantDeg: Math.round((Math.atan(t) * 1800) / Math.PI) / 10 };
}
