/**
 * Deterministic Seeded PRNG (Mulberry32 + FNV-1a seed mixer)
 *
 * Pure and serializable: saving `rngState` preserves exact future ball streams
 * for live pause/restore recovery and deterministic unit tests.
 */

export function hashSeedString(seed: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < seed.length; i++) {
    hash ^= seed.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0) || 1;
}

export class SeededRng {
  private state: number;

  constructor(seed: string | number) {
    this.state = typeof seed === 'number' ? (seed >>> 0) || 1 : hashSeedString(seed);
  }

  public getState(): number {
    return this.state >>> 0;
  }

  public setState(state: number): void {
    this.state = (state >>> 0) || 1;
  }

  /** Returns a float in [0, 1) */
  public next(): number {
    this.state = (this.state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(this.state ^ (this.state >>> 15), 1 | this.state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  /** Returns an integer in [0, maxExclusive - 1] */
  public nextInt(maxExclusive: number): number {
    if (maxExclusive <= 1) return 0;
    return Math.floor(this.next() * maxExclusive);
  }

  /** Weighted selection over positive weights; falls back to last index cleanly */
  public weightedIndex(weights: ReadonlyArray<number>): number {
    let total = 0;
    for (let i = 0; i < weights.length; i++) {
      if (weights[i] > 0) total += weights[i];
    }
    if (total <= 0) return Math.max(0, weights.length - 1);
    let r = this.next() * total;
    for (let i = 0; i < weights.length; i++) {
      const w = weights[i] > 0 ? weights[i] : 0;
      if (r < w) return i;
      r -= w;
    }
    return weights.length - 1;
  }

  public pick<T>(items: ReadonlyArray<T>): T {
    return items[this.nextInt(items.length)];
  }
}
