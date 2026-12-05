import type { Crop } from '../domain/types';
import type { GrayImage } from './threshold';

const MAX_SIDE = 1600;

function canvas(w: number, h: number): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(w));
  c.height = Math.max(1, Math.round(h));
  return c;
}

/** Decodes a photo with EXIF orientation applied, downscaled to MAX_SIDE. */
export async function loadPhoto(file: Blob): Promise<HTMLCanvasElement> {
  const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' });
  const scale = Math.min(1, MAX_SIDE / Math.max(bmp.width, bmp.height));
  const c = canvas(bmp.width * scale, bmp.height * scale);
  c.getContext('2d')!.drawImage(bmp, 0, 0, c.width, c.height);
  bmp.close();
  return c;
}

/** Rotates clockwise by angleDeg onto an expanded white canvas (same contract as sharp.rotate). */
export function rotateCanvas(src: HTMLCanvasElement, angleDeg: number): HTMLCanvasElement {
  const a = (angleDeg * Math.PI) / 180;
  const cos = Math.abs(Math.cos(a));
  const sin = Math.abs(Math.sin(a));
  const c = canvas(src.width * cos + src.height * sin, src.width * sin + src.height * cos);
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.translate(c.width / 2, c.height / 2);
  ctx.rotate(a);
  ctx.drawImage(src, -src.width / 2, -src.height / 2);
  return c;
}

/** Crops (normalized to r), converts to grayscale and scales to targetH. Does not free r. */
function grayOf(r: HTMLCanvasElement, crop: Crop, targetH: number): GrayImage {
  const sw = Math.max(1, crop.w * r.width);
  const sh = Math.max(1, crop.h * r.height);
  const out = canvas((sw / sh) * targetH, targetH);
  const ctx = out.getContext('2d', { willReadFrequently: true })!;
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, out.width, out.height);
  ctx.drawImage(r, crop.x * r.width, crop.y * r.height, sw, sh, 0, 0, out.width, out.height);
  const rgba = ctx.getImageData(0, 0, out.width, out.height).data;
  const data = new Uint8Array(out.width * out.height);
  for (let i = 0; i < data.length; i++) data[i] = Math.round(0.299 * rgba[i * 4] + 0.587 * rgba[i * 4 + 1] + 0.114 * rgba[i * 4 + 2]);
  const result = { data, width: out.width, height: out.height };
  out.width = out.height = 0;
  return result;
}

/** Rotated, cropped (normalized to the rotated image), grayscale crop scaled to targetH. */
export function grayCrop(src: HTMLCanvasElement, angleDeg: number, crop: Crop, targetH = 200): GrayImage {
  const r = rotateCanvas(src, angleDeg);
  const result = grayOf(r, crop, targetH);
  r.width = r.height = 0; // free canvas memory (iOS Safari)
  return result;
}

const ROTATION_CACHE = 4; // rotated canvases are large; iOS Safari has a tight canvas memory budget

/** Like grayCrop, but keeps the most recently used rotations so repeated crops at one angle rotate
 *  once. Call dispose() when done to free the canvases. */
export function makeGrayAt(photo: HTMLCanvasElement): { grayAt: (angleDeg: number, crop: Crop) => GrayImage; dispose(): void } {
  const rotated = new Map<number, HTMLCanvasElement>();
  const free = (c: HTMLCanvasElement) => {
    c.width = c.height = 0;
  };
  return {
    grayAt(angleDeg, crop) {
      let r = rotated.get(angleDeg);
      if (r) {
        rotated.delete(angleDeg); // refresh recency
      } else {
        r = rotateCanvas(photo, angleDeg);
        if (rotated.size >= ROTATION_CACHE) {
          const oldest = rotated.keys().next().value as number;
          free(rotated.get(oldest)!);
          rotated.delete(oldest);
        }
      }
      rotated.set(angleDeg, r);
      return grayOf(r, crop, 200);
    },
    dispose() {
      rotated.forEach(free);
      rotated.clear();
    },
  };
}

export function inkToCanvas(ink: Uint8Array, w: number, h: number): HTMLCanvasElement {
  const c = canvas(w, h);
  const ctx = c.getContext('2d')!;
  const img = ctx.createImageData(w, h);
  for (let i = 0; i < ink.length; i++) {
    const v = ink[i] ? 0 : 255;
    img.data[i * 4] = img.data[i * 4 + 1] = img.data[i * 4 + 2] = v;
    img.data[i * 4 + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  return c;
}

export function thumbnail(src: HTMLCanvasElement, maxSide = 480): Promise<Blob | null> {
  const s = Math.min(1, maxSide / Math.max(src.width, src.height));
  const c = canvas(src.width * s, src.height * s);
  c.getContext('2d')!.drawImage(src, 0, 0, c.width, c.height);
  return new Promise((resolve) => c.toBlob((b) => resolve(b), 'image/jpeg', 0.72));
}
