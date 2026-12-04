export interface Component {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  w: number;
  h: number;
  area: number;
  pixels: number[]; // flat indices
}

/** 4-connected components of an ink mask (1 = ink). */
export function components(ink: Uint8Array, w: number, h: number): Component[] {
  const label = new Int32Array(w * h).fill(-1);
  const out: Component[] = [];
  const stack: number[] = [];
  for (let i = 0; i < w * h; i++) {
    if (!ink[i] || label[i] !== -1) continue;
    const c: Component = { x0: w, y0: h, x1: -1, y1: -1, w: 0, h: 0, area: 0, pixels: [] };
    const id = out.length;
    label[i] = id;
    stack.push(i);
    while (stack.length) {
      const p = stack.pop() as number;
      const x = p % w;
      const y = (p / w) | 0;
      c.area++;
      c.pixels.push(p);
      if (x < c.x0) c.x0 = x;
      if (x > c.x1) c.x1 = x;
      if (y < c.y0) c.y0 = y;
      if (y > c.y1) c.y1 = y;
      const visit = (q: number) => {
        if (ink[q] && label[q] === -1) {
          label[q] = id;
          stack.push(q);
        }
      };
      if (x + 1 < w) visit(p + 1);
      if (x > 0) visit(p - 1);
      if (y + 1 < h) visit(p + w);
      if (y > 0) visit(p - w);
    }
    c.w = c.x1 - c.x0 + 1;
    c.h = c.y1 - c.y0 + 1;
    out.push(c);
  }
  return out;
}
