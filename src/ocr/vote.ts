import { adaptiveThreshold, type GrayImage } from './threshold';
import { decodeSevenSegment } from './segments';

export const VOTE_ANGLES = [-6, -4, -2, 0, 2, 4, 6];
const THRESHOLDS: [blockFrac: number, C: number][] = [
  [0.6, 12],
  [0.8, 10],
];

export interface Candidate {
  text: string;
  votes: number;
}

export interface ReadResult {
  value: string | null;
  candidates: Candidate[]; // up to 3, most votes first
  total: number;
  uncertain: boolean;
}

/** Decodes the crop at several rotations and threshold settings; the most common all-digit
 *  reading wins. getGray must return the grayscale crop rotated to the given absolute angle. */
export function readMeter(getGray: (angleDeg: number) => GrayImage, baseAngle: number): ReadResult {
  const votes = new Map<string, number>();
  let total = 0;
  for (const d of VOTE_ANGLES) {
    const img = getGray(baseAngle + d);
    for (const [blockFrac, C] of THRESHOLDS) {
      total++;
      const { text } = decodeSevenSegment(adaptiveThreshold(img, blockFrac, C), img.width, img.height);
      if (/^\d+(\.\d+)?$/.test(text)) votes.set(text, (votes.get(text) ?? 0) + 1);
    }
  }
  const candidates = [...votes].map(([text, v]) => ({ text, votes: v })).sort((a, b) => b.votes - a.votes);
  const [first, second] = candidates;
  const uncertain = !first || first.votes / total < 0.4 || (second !== undefined && second.votes === first.votes);
  return { value: first?.text ?? null, candidates: candidates.slice(0, 3), total, uncertain };
}
