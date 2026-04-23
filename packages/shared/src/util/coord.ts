export function inBounds(x: number, y: number, boardSize: number): boolean {
  return (
    Number.isInteger(x) && Number.isInteger(y) &&
    x >= 0 && x < boardSize &&
    y >= 0 && y < boardSize
  );
}

export function cellsForShip(
  anchorX: number,
  anchorY: number,
  orientation: 'H' | 'V',
  cellCount: number,
): [number, number][] {
  return Array.from({ length: cellCount }, (_, i) =>
    orientation === 'H'
      ? [anchorX + i, anchorY] as [number, number]
      : [anchorX, anchorY + i] as [number, number],
  );
}
