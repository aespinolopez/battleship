import { describe, it, expect } from 'vitest';
import { inBounds, cellsForShip } from '../util/coord';

describe('inBounds', () => {
  it('accepts cells within the board', () => {
    expect(inBounds(0, 0, 8)).toBe(true);
    expect(inBounds(7, 7, 8)).toBe(true);
  });
  it('rejects cells outside the board', () => {
    expect(inBounds(-1, 0, 8)).toBe(false);
    expect(inBounds(8, 0, 8)).toBe(false);
    expect(inBounds(0, 8, 8)).toBe(false);
  });
  it('rejects non-integer coords', () => {
    expect(inBounds(1.5, 0, 8)).toBe(false);
  });
});

describe('cellsForShip', () => {
  it('generates horizontal cells for a 3-cell cruiser', () => {
    expect(cellsForShip(2, 3, 'H', 3)).toEqual([
      [2, 3], [3, 3], [4, 3],
    ]);
  });
  it('generates vertical cells for a 2-cell destroyer', () => {
    expect(cellsForShip(5, 1, 'V', 2)).toEqual([
      [5, 1], [5, 2],
    ]);
  });
  it('generates single cell for submarine', () => {
    expect(cellsForShip(0, 0, 'H', 1)).toEqual([[0, 0]]);
  });
});
