import { inBounds, cellsForShip, getShipDef } from '@battleship/shared';
import type { PlacedShip } from '@battleship/shared';

/** Returns null if valid, or a human-readable error string */
export function validatePlacement(ships: PlacedShip[], boardSize: number): string | null {
  const occupied = new Set<string>();

  for (const ship of ships) {
    const def = getShipDef(ship.shipType);
    const cells = cellsForShip(ship.anchor.x, ship.anchor.y, ship.orientation, def.cellCount);

    for (const [x, y] of cells) {
      if (!inBounds(x, y, boardSize)) {
        return `Ship ${ship.shipType} at (${ship.anchor.x},${ship.anchor.y}) orientation ${ship.orientation} is out of bounds`;
      }
      const key = `${x},${y}`;
      if (occupied.has(key)) {
        return `Ships overlap at (${x},${y})`;
      }
      occupied.add(key);
    }
  }
  return null;
}
