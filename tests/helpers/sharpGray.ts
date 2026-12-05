import sharp from 'sharp';
import type { Crop } from '../../src/domain/types';
import type { GrayImage } from '../../src/ocr/threshold';

/** Same contract as src/ocr/canvas.ts grayCrop: apply EXIF orientation, rotate clockwise by
 *  angleDeg on an expanded white canvas, crop (normalized to the rotated image), scale to targetH. */
export async function sharpGray(file: string, angleDeg: number, crop: Crop, targetH = 200): Promise<GrayImage> {
  const rotated = await sharp(file).rotate().rotate(angleDeg, { background: '#ffffff' }).toBuffer({ resolveWithObject: true });
  const { width: W, height: H } = rotated.info;
  const left = Math.max(0, Math.round(crop.x * W));
  const top = Math.max(0, Math.round(crop.y * H));
  const width = Math.min(W - left, Math.round(crop.w * W));
  const height = Math.min(H - top, Math.round(crop.h * H));
  const { data, info } = await sharp(rotated.data)
    .extract({ left, top, width, height })
    .resize({ height: targetH })
    .greyscale()
    .raw()
    .toBuffer({ resolveWithObject: true });
  return { data: new Uint8Array(data), width: info.width, height: info.height };
}

export type GrayAt = (angleDeg: number, crop: Crop) => GrayImage;

const MAX_SIDE = 1600;

/** Sync GrayAt backed by sharp. sharp is async, so the rotations for `angles` are rendered up front
 *  (downscaled to 1600 px like the app); crop + area-average resize then run synchronously.
 *  Asking for an angle that was not prepared throws. */
export async function makeSharpGrayAt(file: string, angles: number[], targetH = 200): Promise<GrayAt> {
  const base = await sharp(file).rotate().resize({ width: MAX_SIDE, height: MAX_SIDE, fit: 'inside', withoutEnlargement: true }).toBuffer();
  const cache = new Map<number, { data: Buffer; W: number; H: number }>();
  for (const a of new Set(angles)) {
    const r = await sharp(base).rotate(a, { background: '#ffffff' }).greyscale().raw().toBuffer({ resolveWithObject: true });
    cache.set(a, { data: r.data, W: r.info.width, H: r.info.height });
  }
  return (angleDeg, crop) => {
    const r = cache.get(angleDeg);
    if (!r) throw new Error(`angle ${angleDeg} was not prepared`);
    const left = Math.max(0, Math.min(r.W - 1, Math.round(crop.x * r.W)));
    const top = Math.max(0, Math.min(r.H - 1, Math.round(crop.y * r.H)));
    const sw = Math.max(1, Math.min(r.W - left, Math.round(crop.w * r.W)));
    const sh = Math.max(1, Math.min(r.H - top, Math.round(crop.h * r.H)));
    const ow = Math.max(1, Math.round((sw / sh) * targetH));
    const out = new Uint8Array(ow * targetH);
    for (let y = 0; y < targetH; y++) {
      const y0 = top + Math.floor((y * sh) / targetH);
      const y1 = Math.max(y0 + 1, top + Math.floor(((y + 1) * sh) / targetH));
      for (let x = 0; x < ow; x++) {
        const x0 = left + Math.floor((x * sw) / ow);
        const x1 = Math.max(x0 + 1, left + Math.floor(((x + 1) * sw) / ow));
        let s = 0;
        for (let yy = y0; yy < y1; yy++) for (let xx = x0; xx < x1; xx++) s += r.data[yy * r.W + xx];
        out[y * ow + x] = Math.round(s / ((y1 - y0) * (x1 - x0)));
      }
    }
    return { data: out, width: ow, height: targetH };
  };
}
