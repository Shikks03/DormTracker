import { describe, expect, it } from 'vitest';
import { tallyVotes } from './robust';

const tally = (o: Record<string, number>) => tallyVotes(new Map(Object.entries(o)), 100);

describe('tallyVotes', () => {
  it('lets only the strongest containing read absorb a shared truncation', () => {
    const r = tally({ '10.95': 31, '80.95': 17, '0.95': 14, '10.9': 17 });
    expect(r.value).toBe('10.95');
    expect(r.uncertain).toBe(false);
  });
  it('does not invent truth: a stronger over-long read wins', () => {
    expect(tally({ '80.95': 20, '10.95': 12, '0.95': 10 }).value).toBe('80.95');
  });
  it('merges a suffix/prefix truncation into the full read', () => {
    expect(tally({ '5.688': 92, '5.68': 66 }).value).toBe('5.688');
  });
  it('does not merge a read that is only contained in the middle', () => {
    // "0.9" sits inside "10.95" but is neither prefix nor suffix, so it keeps its own votes.
    const r = tally({ '10.95': 10, '0.9': 9 });
    expect(r.candidates.find((c) => c.text === '10.95')?.votes).toBe(10);
  });
  it('flags an exact top tie as uncertain', () => {
    expect(tally({ '5.688': 10, '7.123': 10 }).uncertain).toBe(true);
  });
});
