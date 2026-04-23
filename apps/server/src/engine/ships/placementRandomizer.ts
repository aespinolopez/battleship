import { cellsForShip, inBounds, getShipDef } from '@battleship/shared';
import type { FleetEntry, PlacedShip, ShipType } from '@battleship/shared';
import type { Rng } from '../../infra/rng';

const MAX_ATTEMPTS = 500;

export type PlacementResult =
  | { type: 'ok'; ships: PlacedShip[] }
  | { type: 'impossible' };

export function randomizePlacement(fleet: FleetEntry[], boardSize: number, rng: Rng): PlacementResult {
  const shipTypes: ShipType[] = [];
  for (const entry of fleet) {
    for (let i = 0; i < entry.count; i++) shipTypes.push(entry.shipType as ShipType);
  }
  rng.shuffle(shipTypes);

  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    const placed: PlacedShip[] = [];
    const occupied = new Set<string>();
    let failed = false;

    for (const shipType of shipTypes) {
      const def = getShipDef(shipType);
      const result = tryPlaceShip(shipType, def.cellCount, boardSize, occupied, rng);
      if (!result) { failed = true; break; }
      placed.push(result);
      for (const [x, y] of cellsForShip(result.anchor.x, result.anchor.y, result.orientation, def.cellCount)) {
        occupied.add(`${x},${y}`);
      }
    }

    if (!failed) return { type: 'ok', ships: placed };
  }
  return { type: 'impossible' };
}

function tryPlaceShip(
  shipType: ShipType,
  cellCount: number,
  boardSize: number,
  occupied: Set<string>,
  rng: Rng,
): PlacedShip | null {
  const orientations: ('H' | 'V')[] = rng.shuffle(['H', 'V'] as ('H' | 'V')[]);

  for (const orientation of orientations) {
    const maxX = orientation === 'H' ? boardSize - cellCount : boardSize - 1;
    const maxY = orientation === 'V' ? boardSize - cellCount : boardSize - 1;
    if (maxX < 0 || maxY < 0) continue;

    const positions: [number, number][] = [];
    for (let x = 0; x <= maxX; x++) {
      for (let y = 0; y <= maxY; y++) {
        if (cellsForShip(x, y, orientation, cellCount).every(([cx, cy]) =>
          inBounds(cx, cy, boardSize) && !occupied.has(`${cx},${cy}`))
        ) {
          positions.push([x, y]);
        }
      }
    }

    if (positions.length > 0) {
      const [x, y] = rng.pick(positions);
      return { shipType, anchor: { x, y }, orientation };
    }
  }
  return null;
}
