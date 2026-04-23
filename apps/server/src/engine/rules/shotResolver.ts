import type { ShipState } from '../types';

export type ShotResolution = {
  outcome: 'MISS' | 'HIT' | 'SUNK';
  hitShipId: string | null;
  sunkShip: ShipState | null;
};

export function resolveShot(
  x: number,
  y: number,
  cellMap: Map<string, string>,
  ships: ShipState[],
): ShotResolution {
  const key = `${x},${y}`;
  const shipId = cellMap.get(key);

  if (!shipId) return { outcome: 'MISS', hitShipId: null, sunkShip: null };

  const ship = ships.find(s => s.shipId === shipId)!;
  // this shot adds one hit; check if it will complete the ship
  const sunk = ship.hits + 1 >= ship.cellCount;

  return {
    outcome: sunk ? 'SUNK' : 'HIT',
    hitShipId: shipId,
    sunkShip: sunk ? ship : null,
  };
}
