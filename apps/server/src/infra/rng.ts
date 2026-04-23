export interface Rng {
  /** Returns a float in [0, 1) */
  next(): number;
  /** Picks a random element from a non-empty array */
  pick<T>(xs: readonly T[]): T;
  /** Shuffles array in-place using Fisher-Yates */
  shuffle<T>(xs: T[]): T[];
}

export const SystemRng: Rng = {
  next: () => Math.random(),
  pick<T>(xs: readonly T[]) { return xs[Math.floor(Math.random() * xs.length)]; },
  shuffle<T>(xs: T[]) {
    for (let i = xs.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [xs[i], xs[j]] = [xs[j], xs[i]];
    }
    return xs;
  },
};

/** Seeded RNG for deterministic tests (mulberry32) */
export function seededRng(seed: number): Rng {
  let s = seed;
  function next() {
    s |= 0; s = s + 0x6D2B79F5 | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = t + Math.imul(t ^ (t >>> 7), 61 | t) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
  return {
    next,
    pick<T>(xs: readonly T[]) { return xs[Math.floor(next() * xs.length)]; },
    shuffle<T>(arr: T[]) {
      for (let i = arr.length - 1; i > 0; i--) {
        const j = Math.floor(next() * (i + 1));
        [arr[i], arr[j]] = [arr[j], arr[i]];
      }
      return arr;
    },
  };
}

/** Class-based wrapper around seededRng for use in tests and DI contexts */
export class SeededRng implements Rng {
  private readonly _rng: Rng;

  constructor(seed: number) {
    this._rng = seededRng(seed);
  }

  next(): number {
    return this._rng.next();
  }

  pick<T>(xs: readonly T[]): T {
    return this._rng.pick(xs);
  }

  shuffle<T>(xs: T[]): T[] {
    return this._rng.shuffle(xs);
  }
}
