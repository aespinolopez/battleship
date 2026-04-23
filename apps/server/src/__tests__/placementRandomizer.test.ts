import { describe, it, expect } from 'vitest';
import * as fc from 'fast-check';
import { randomizePlacement } from '../engine/ships/placementRandomizer';
import { seededRng } from '../infra/rng';
import { validatePlacement } from '../engine/rules/placementValidator';
import type { FleetEntry } from '@battleship/shared';

const FLEET: FleetEntry[] = [
  { shipType: 'SUBMARINE', count: 2 },
  { shipType: 'DESTROYER', count: 2 },
  { shipType: 'CRUISER',   count: 1 },
];

describe('randomizePlacement', () => {
  it('returns a valid placement on an 8×8 board (seeded)', () => {
    const rng = seededRng(42);
    const result = randomizePlacement(FLEET, 8, rng);
    expect(result.type).toBe('ok');
    if (result.type === 'ok') {
      expect(validatePlacement(result.ships, 8)).toBeNull();
    }
  });

  it('returns the correct number of ships', () => {
    const rng = seededRng(99);
    const result = randomizePlacement(FLEET, 8, rng);
    if (result.type === 'ok') {
      expect(result.ships).toHaveLength(5); // 2+2+1 = 5 ships
    }
  });

  it('property: no overlaps and no out-of-bounds on any board size 6-16', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 6, max: 16 }),
        fc.integer({ min: 0, max: 2 ** 31 - 1 }),
        (boardSize, seed) => {
          const rng = seededRng(seed);
          const fleet: FleetEntry[] = [
            { shipType: 'SUBMARINE', count: 1 },
            { shipType: 'DESTROYER', count: 1 },
          ];
          const result = randomizePlacement(fleet, boardSize, rng);
          if (result.type === 'impossible') return true; // extremely rare; valid
          return validatePlacement(result.ships, boardSize) === null;
        },
      ),
      { numRuns: 200 },
    );
  });
});
