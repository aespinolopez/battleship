import { describe, it, expect } from 'vitest';
import { validatePlacement } from '../engine/rules/placementValidator';
import type { PlacedShip } from '@battleship/shared';

const boardSize = 8;
const sub = (x: number, y: number): PlacedShip => ({ shipType: 'SUBMARINE', anchor: { x, y }, orientation: 'H' });
const dest = (x: number, y: number, o: 'H' | 'V' = 'H'): PlacedShip => ({ shipType: 'DESTROYER', anchor: { x, y }, orientation: o });
const cruiser = (x: number, y: number, o: 'H' | 'V' = 'H'): PlacedShip => ({ shipType: 'CRUISER', anchor: { x, y }, orientation: o });

describe('validatePlacement', () => {
  it('accepts a valid non-overlapping fleet', () => {
    const ships = [sub(0, 0), dest(2, 0), cruiser(5, 0)];
    expect(validatePlacement(ships, boardSize)).toBeNull();
  });

  it('rejects out-of-bounds placement', () => {
    const ships = [cruiser(6, 0)]; // 6,7,8 → x=8 out of bounds on 8×8
    expect(validatePlacement(ships, boardSize)).toMatch(/out of bounds/i);
  });

  it('rejects overlapping ships', () => {
    const ships = [dest(0, 0), sub(0, 0)];
    expect(validatePlacement(ships, boardSize)).toMatch(/overlap/i);
  });

  it('allows touching ships (edge-to-edge)', () => {
    const ships = [dest(0, 0), dest(2, 0)]; // DESTROYER at (0,0)+(1,0) and (2,0)+(3,0) — touch at x=1 and x=2
    expect(validatePlacement(ships, boardSize)).toBeNull();
  });

  it('allows corner-touching ships', () => {
    const ships = [sub(0, 0), sub(1, 1)];
    expect(validatePlacement(ships, boardSize)).toBeNull();
  });
});
