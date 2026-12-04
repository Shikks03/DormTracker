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
