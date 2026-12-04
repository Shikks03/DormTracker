export interface GrayImage {
  data: Uint8Array | Uint8ClampedArray;
  width: number;
  height: number;
}

/** Local-mean threshold. Returns 1 for ink (pixel darker than local mean minus C), else 0.
 *  blockFrac is the window size as a fraction of image height. */
export function adaptiveThreshold(img: GrayImage, blockFrac: number, C: number): Uint8Array {
  const { data, width: w, height: h } = img;
  const ii = new Float64Array((w + 1) * (h + 1));
  for (let y = 1; y <= h; y++) {
    let row = 0;
    for (let x = 1; x <= w; x++) {
      row += data[(y - 1) * w + x - 1];
      ii[y * (w + 1) + x] = ii[(y - 1) * (w + 1) + x] + row;
    }
  }
  const r = (Math.round(h * blockFrac) | 1) >> 1;
  const ink = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    const y0 = Math.max(0, y - r);
    const y1 = Math.min(h, y + r + 1);
    for (let x = 0; x < w; x++) {
      const x0 = Math.max(0, x - r);
      const x1 = Math.min(w, x + r + 1);
      const sum = ii[y1 * (w + 1) + x1] - ii[y0 * (w + 1) + x1] - ii[y1 * (w + 1) + x0] + ii[y0 * (w + 1) + x0];
      const mean = sum / ((x1 - x0) * (y1 - y0));
      ink[y * w + x] = data[y * w + x] < mean - C ? 1 : 0;
    }
  }
  return ink;
}
