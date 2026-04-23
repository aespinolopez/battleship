import { describe, it, expect } from 'vitest';
import { resolveShot } from '../engine/rules/shotResolver';
import type { ShipState } from '../engine/types';

function makeShip(id: string, cells: [number, number][], hits = 0): ShipState {
  return {
    shipId: id, shipType: 'DESTROYER', anchorX: cells[0][0], anchorY: cells[0][1],
    orientation: 'H', cellCount: cells.length, hits,
    cells,
  };
}

describe('resolveShot', () => {
  const cellMap = new Map([['0,0', 's1'], ['1,0', 's1']]);
  const ships = [makeShip('s1', [[0, 0], [1, 0]])];

  it('returns MISS for empty cell', () => {
    const r = resolveShot(3, 3, cellMap, ships);
    expect(r.outcome).toBe('MISS');
    expect(r.sunkShip).toBeNull();
  });

  it('returns HIT for first hit on a ship', () => {
    const r = resolveShot(0, 0, cellMap, ships);
    expect(r.outcome).toBe('HIT');
    expect(r.sunkShip).toBeNull();
    expect(r.hitShipId).toBe('s1');
  });

  it('returns SUNK when last cell is hit', () => {
    const shipsWithOneHit = [makeShip('s1', [[0, 0], [1, 0]], 1)]; // 1 hit already
    const r = resolveShot(1, 0, cellMap, shipsWithOneHit);
    expect(r.outcome).toBe('SUNK');
    expect(r.sunkShip?.shipId).toBe('s1');
  });
});
