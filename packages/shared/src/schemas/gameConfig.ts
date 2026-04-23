import { z } from 'zod';
import { ShipTypeSchema, SHIP_REGISTRY, MAX_FOOTPRINT_RATIO } from './shipRegistry';

export const FleetEntrySchema = z.object({
  shipType: ShipTypeSchema,
  count: z.number().int().min(0).max(10),
});
export type FleetEntry = z.infer<typeof FleetEntrySchema>;

function calcTotalShipCells(fleet: FleetEntry[]): number {
  return fleet.reduce((sum, e) => {
    const def = SHIP_REGISTRY.find(s => s.type === e.shipType);
    return sum + (def?.cellCount ?? 0) * e.count;
  }, 0);
}

export const GameConfigSchema = z
  .object({
    boardSize: z.number().int().min(6).max(16),
    fleet: z.array(FleetEntrySchema).min(1),
    maxShotsPerPlayer: z.number().int().positive(),
    turnTimerSec: z.number().int().min(10).max(120),
    gameTimeLimitSec: z.number().int().positive(),
    firstMove: z.enum(['host', 'opponent', 'random']).default('random'),
  })
  .superRefine((d, ctx) => {
    const totalCells = d.boardSize * d.boardSize;
    const shipCells = calcTotalShipCells(d.fleet);
    const maxFootprint = Math.floor(totalCells * MAX_FOOTPRINT_RATIO);

    if (shipCells === 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['fleet'],
        message: 'Fleet must contain at least one ship cell. FLEET_EMPTY',
      });
      return; // remaining checks are meaningless with no ships
    }

    if (shipCells > maxFootprint) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['fleet'],
        message: `Fleet footprint (${shipCells}) exceeds 30% of board (${maxFootprint}). FLEET_TOO_LARGE`,
      });
    }
    if (d.maxShotsPerPlayer < shipCells) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['maxShotsPerPlayer'],
        message: `maxShotsPerPlayer must be ≥ ${shipCells} (total ship cells). SHOTS_BELOW_MIN`,
      });
    }
    if (d.maxShotsPerPlayer > totalCells) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['maxShotsPerPlayer'],
        message: `maxShotsPerPlayer cannot exceed boardSize² (${totalCells}). CONFIG_INVALID`,
      });
    }
    const minTime = Math.max(120, d.boardSize * d.boardSize * 2);
    if (d.gameTimeLimitSec < minTime || d.gameTimeLimitSec > 7200) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['gameTimeLimitSec'],
        message: `gameTimeLimitSec must be between ${minTime} and 7200. CONFIG_INVALID`,
      });
    }
  });

export type GameConfig = z.infer<typeof GameConfigSchema>;

export function defaultGameConfig(boardSize: number, fleet: FleetEntry[]): GameConfig {
  const shipCells = calcTotalShipCells(fleet);
  return GameConfigSchema.parse({
    boardSize,
    fleet,
    maxShotsPerPlayer: Math.floor(Math.min(2 * shipCells, boardSize * boardSize * 0.4)),
    turnTimerSec: 30,
    gameTimeLimitSec: Math.max(600, boardSize * boardSize * 10),
    firstMove: 'random',
  });
}
