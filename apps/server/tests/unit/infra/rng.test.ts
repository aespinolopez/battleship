import { describe, it, expect } from 'vitest';
import { SeededRng } from '../../../src/infra/rng';

describe('SeededRng', () => {
  it('returns values in [0, 1)', () => {
    const rng = new SeededRng(42);
    for (let i = 0; i < 100; i++) {
      const v = rng.next();
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(1);
    }
  });

  it('pick returns element from array', () => {
    const rng = new SeededRng(1);
    const arr = ['a', 'b', 'c'] as const;
    const result = rng.pick(arr);
    expect(arr).toContain(result);
  });

  it('same seed produces same sequence', () => {
    const a = new SeededRng(99);
    const b = new SeededRng(99);
    expect([a.next(), a.next(), a.next()]).toEqual([b.next(), b.next(), b.next()]);
  });
});
