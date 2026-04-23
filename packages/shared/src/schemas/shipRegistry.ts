import { z } from 'zod';

export const ShipTypeSchema = z.enum(['SUBMARINE', 'DESTROYER', 'CRUISER']);
export type ShipType = z.infer<typeof ShipTypeSchema>;

export type ShipDefinition = {
  type: ShipType;
  cellCount: number;
  /** Relative cell offsets for horizontal orientation; [[0,0],[1,0],...] */
  shape: [number, number][];
};

export const SHIP_REGISTRY: readonly ShipDefinition[] = [
  { type: 'SUBMARINE', cellCount: 1, shape: [[0, 0]] },
  { type: 'DESTROYER',  cellCount: 2, shape: [[0, 0], [1, 0]] },
  { type: 'CRUISER',    cellCount: 3, shape: [[0, 0], [1, 0], [2, 0]] },
] as const;

export function getShipDef(type: ShipType): ShipDefinition {
  const def = SHIP_REGISTRY.find(s => s.type === type);
  if (!def) throw new Error(`Unknown ship type: ${type}`);
  return def;
}

export const MAX_FOOTPRINT_RATIO = 0.30;
