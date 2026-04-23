import { describe, it, expect } from 'vitest';
import { computeConfigHash } from '../util/configHash';

const cfg = {
  boardSize: 8,
  fleet: [
    { shipType: 'CRUISER'   as const, count: 1 },
    { shipType: 'SUBMARINE' as const, count: 2 },
    { shipType: 'DESTROYER' as const, count: 2 },
  ],
  maxShotsPerPlayer: 18,
};

describe('computeConfigHash', () => {
  it('returns a 64-char hex string', () => {
    const hash = computeConfigHash(cfg);
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
  });

  it('is deterministic', () => {
    expect(computeConfigHash(cfg)).toBe(computeConfigHash(cfg));
  });

  it('normalises fleet order (same hash regardless of input order)', () => {
    const reordered = {
      ...cfg,
      fleet: [...cfg.fleet].reverse(),
    };
    expect(computeConfigHash(cfg)).toBe(computeConfigHash(reordered));
  });

  it('produces different hash when boardSize changes', () => {
    expect(computeConfigHash(cfg)).not.toBe(
      computeConfigHash({ ...cfg, boardSize: 10 }),
    );
  });

  it('produces different hash when maxShots changes', () => {
    expect(computeConfigHash(cfg)).not.toBe(
      computeConfigHash({ ...cfg, maxShotsPerPlayer: 25 }),
    );
  });
});
