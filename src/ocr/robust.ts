import type { Crop } from '../domain/types';
import { decodeSevenSegment } from './segments';
import { adaptiveThreshold, type GrayImage } from './threshold';
import type { ReadResult } from './vote';

/** Same contract as grayCrop: grayscale crop (normalized to the photo rotated clockwise by angleDeg). */
export type GrayAt = (angleDeg: number, crop: Crop) => GrayImage;
export interface RobustResult extends ReadResult {
  angle: number;
  crop: Crop;
}

const LEVEL_RANGE = 20;
const JITTER = [0, -2, 2, -4, 4];
const THRESHOLDS: [blockFrac: number, C: number][] = [
  [0.6, 12],
  [0.8, 10],
  [0.6, 6],
  [0.6, 8],
  [0.8, 6],
];
// [width scale, height scale, vertical centre offset in box heights]; >1 grows past the box (a box
// that clips a digit is common), <1 shrinks into it.
const FRAMES: [number, number, number][] = [
  [1, 1, 0],
  [1.5, 1.25, 0],
  [0.8, 0.8, 0],
  [0.8, 0.8, -0.2],
  [0.8, 0.8, 0.2],
  [0.65, 0.65, 0],
];

/** Residual tilt (clockwise degrees to add to the angle) that makes the ink rows sharpest. */
export function estimateTilt(img: GrayImage): number {
  const ink = adaptiveThreshold(img, 0.6, 12);
  const { width: w, height: h } = img;
  const xs: number[] = [];
  const ys: number[] = [];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (ink[y * w + x]) { xs.push(x - w / 2); ys.push(y - h / 2); }
  if (xs.length < 50) return 0;
  const bins = new Float64Array(w + h + 2);
  let best = 0;
  let bestScore = -1;
  for (let t = -LEVEL_RANGE; t <= LEVEL_RANGE; t++) {
    const s = Math.sin((t * Math.PI) / 180);
    const c = Math.cos((t * Math.PI) / 180);
    bins.fill(0);
    for (let i = 0; i < xs.length; i++) bins[Math.round(xs[i] * s + ys[i] * c + (w + h) / 2)]++;
    let score = 0;
    for (let i = 0; i < bins.length; i++) score += bins[i] * bins[i];
    if (score > bestScore) { bestScore = score; best = t; }
  }
  return best;
}

function frame(box: Crop, kw: number, kh: number, dy: number): Crop {
  const w = Math.min(1, box.w * kw);
  const h = Math.min(1, box.h * kh);
  const cx = box.x + box.w / 2;
  const cy = box.y + box.h / 2 + dy * box.h;
  return { x: Math.min(Math.max(0, cx - w / 2), 1 - w), y: Math.min(Math.max(0, cy - h / 2), 1 - h), w, h };
}

const rad = (deg: number) => (deg * Math.PI) / 180;

/** Photo aspect ratio W0/H0 recovered from the aspect of the whole photo rotated by angleDeg. */
function photoAspect(angleDeg: number, rotatedAspect: number): number | null {
  const s = Math.abs(Math.sin(rad(angleDeg)));
  const c = Math.abs(Math.cos(rad(angleDeg)));
  const den = rotatedAspect * s - c;
  if (Math.abs(den) < 0.05) return null; // about 45 degrees: rotated aspect says nothing
  const rho = (s - rotatedAspect * c) / den;
  return rho > 0.05 && rho < 20 ? rho : null;
}

/** Moves the box (normalized to the photo rotated by fromDeg) into the frame of the photo rotated by
 *  toDeg: same centre point of the photo, same size in photo pixels. rho = photo width / height. */
function reframe(box: Crop, fromDeg: number, toDeg: number, rho: number): Crop {
  const dims = (deg: number) => {
    const s = Math.abs(Math.sin(rad(deg)));
    const c = Math.abs(Math.cos(rad(deg)));
    return { W: rho * c + s, H: rho * s + c };
  };
  const A = dims(fromDeg);
  const B = dims(toDeg);
  const vx = (box.x + box.w / 2 - 0.5) * A.W;
  const vy = (box.y + box.h / 2 - 0.5) * A.H;
  const d = rad(toDeg - fromDeg);
  const rx = vx * Math.cos(d) - vy * Math.sin(d);
  const ry = vx * Math.sin(d) + vy * Math.cos(d);
  const w = (box.w * A.W) / B.W;
  const h = (box.h * A.H) / B.H;
  return { x: 0.5 + rx / B.W - w / 2, y: 0.5 + ry / B.H - h / 2, w, h };
}

interface Tally {
  own: number;
  angle: number;
  crop: Crop;
}

/** Picks the winner from own-vote counts per all-digit read.
 *  A clipped box drops the cut-off leading/trailing digit and still decodes ("5.68" for "5.688"), so a
 *  read also gains the votes of shorter reads that are a prefix or suffix of it. It must have real votes
 *  of its own, and must be at least as strong as every other such read that could absorb the same one. */
export function tallyVotes(own: Map<string, number>, total: number): ReadResult {
  const entries = [...own].map(([text, n]) => ({ text, own: n, support: n }));
  const valid = entries.reduce((s, e) => s + e.own, 0);
  const top = entries.reduce((m, e) => Math.max(m, e.own), 0);
  const eligible = (e: { own: number }) => e.own >= Math.max(2, 0.3 * top);
  const truncates = (short: string, long: string) => short !== long && (long.startsWith(short) || long.endsWith(short));
  for (const t of entries) {
    if (!eligible(t)) continue;
    for (const o of entries) {
      if (!truncates(o.text, t.text)) continue;
      const rivals = entries.filter((r) => r !== t && eligible(r) && truncates(o.text, r.text));
      if (rivals.every((r) => t.own >= r.own)) t.support += o.own;
    }
  }
  const ranked = [...entries].sort((a, b) => b.support - a.support || b.own - a.own);
  const first = ranked[0];
  const rival = first && ranked.find((t) => t !== first && !truncates(t.text, first.text));
  const uncertain =
    !first ||
    first.support / valid < 0.4 ||
    (rival !== undefined && (rival.support === first.support || rival.own >= 0.6 * first.own));
  return {
    value: first?.text ?? null,
    candidates: ranked.slice(0, 3).map((t) => ({ text: t.text, votes: t.support })),
    total,
    uncertain,
  };
}


/** Auto-levels the residual tilt, then pools votes over a few angles and frames around the box. */
export function readMeterRobust(getGray: GrayAt, baseAngle: number, crop: Crop): RobustResult {
  const whole = getGray(baseAngle, { x: 0, y: 0, w: 1, h: 1 });
  const rho = photoAspect(baseAngle, whole.width / whole.height);
  const boxAt = (angle: number) => (rho === null ? crop : reframe(crop, baseAngle, angle, rho));

  const tilt = estimateTilt(getGray(baseAngle, crop));
  const level = baseAngle + tilt;

  // Two anchors for the box. Tracked: the box follows the photo content as the angle changes (right when
  // it sat on the row at baseAngle). Fixed: the same normalized box at every angle (right when the row
  // is already close to it). Tracked gets the full angle jitter, fixed a coarser one.
  const jobs: [angle: number, box: Crop][] = [];
  for (const j of JITTER) jobs.push([level + j, boxAt(level + j)]);
  if (tilt !== 0) for (const j of [0, -3, 3]) jobs.push([level + j, crop]);
  jobs.sort((p, q) => p[0] - q[0]); // same-angle jobs adjacent so a small rotation cache is enough

  const votes = new Map<string, Tally>();
  const seen = new Set<string>();
  let total = 0;
  for (const [angle, box] of jobs) {
    for (const [kw, kh, dy] of FRAMES) {
      const sub = frame(box, kw, kh, dy);
      const key = [angle, sub.x, sub.y, sub.w, sub.h].join(',');
      if (seen.has(key)) continue;
      seen.add(key);
      const img = getGray(angle, sub);
      for (const [blockFrac, C] of THRESHOLDS) {
        total++;
        const { text } = decodeSevenSegment(adaptiveThreshold(img, blockFrac, C), img.width, img.height);
        if (!/^\d+(\.\d+)?$/.test(text)) continue;
        const v = votes.get(text);
        if (v) v.own++;
        else votes.set(text, { own: 1, angle, crop: sub });
      }
    }
  }

  const result = tallyVotes(new Map([...votes].map(([text, v]) => [text, v.own])), total);
  const winner = result.value === null ? undefined : votes.get(result.value);
  return { ...result, angle: winner?.angle ?? level, crop: winner?.crop ?? crop };
}
