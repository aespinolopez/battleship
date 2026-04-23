import { describe, it, expect } from 'vitest';
import { GameConfigSchema, defaultGameConfig } from '../schemas/gameConfig';

const BASE_FLEET = [
  { shipType: 'SUBMARINE' as const, count: 2 },
  { shipType: 'DESTROYER' as const, count: 2 },
  { shipType: 'CRUISER'   as const, count: 1 },
];
// totalShipCells = 2*1 + 2*2 + 1*3 = 9

describe('GameConfigSchema', () => {
  it('accepts a valid config', () => {
    const result = GameConfigSchema.safeParse({
      boardSize: 8,
      fleet: BASE_FLEET,
      maxShotsPerPlayer: 20,
      turnTimerSec: 30,
      gameTimeLimitSec: 640,
      firstMove: 'random',
    });
    expect(result.success).toBe(true);
  });

  it('rejects boardSize below 6', () => {
    const result = GameConfigSchema.safeParse({
      boardSize: 5,
      fleet: BASE_FLEET,
      maxShotsPerPlayer: 20,
      turnTimerSec: 30,
      gameTimeLimitSec: 640,
    });
    expect(result.success).toBe(false);
  });

  it('rejects fleet exceeding 30% footprint', () => {
    // boardSize=6 → 36 cells → max 10 cells fleet
    // 11 submarines would be 11 cells > 10
    const bigFleet = [{ shipType: 'SUBMARINE' as const, count: 11 }];
    const result = GameConfigSchema.safeParse({
      boardSize: 6,
      fleet: bigFleet,
      maxShotsPerPlayer: 11,
      turnTimerSec: 30,
      gameTimeLimitSec: 200,
    });
    expect(result.success).toBe(false);
    expect(JSON.stringify(result.error?.issues)).toContain('FLEET_TOO_LARGE');
  });

  it('rejects maxShotsPerPlayer below totalShipCells', () => {
    const result = GameConfigSchema.safeParse({
      boardSize: 8,
      fleet: BASE_FLEET,   // 9 cells
      maxShotsPerPlayer: 8, // below 9
      turnTimerSec: 30,
      gameTimeLimitSec: 640,
    });
    expect(result.success).toBe(false);
    expect(JSON.stringify(result.error?.issues)).toContain('SHOTS_BELOW_MIN');
  });

  it('rejects fleet with all-zero counts (FLEET_EMPTY)', () => {
    const result = GameConfigSchema.safeParse({
      boardSize: 8,
      fleet: [{ shipType: 'SUBMARINE' as const, count: 0 }],
      maxShotsPerPlayer: 1,
      turnTimerSec: 30,
      gameTimeLimitSec: 640,
    });
    expect(result.success).toBe(false);
    expect(JSON.stringify(result.error?.issues)).toContain('FLEET_EMPTY');
  });

  it('rejects maxShotsPerPlayer above boardSize²', () => {
    const result = GameConfigSchema.safeParse({
      boardSize: 8,
      fleet: BASE_FLEET,
      maxShotsPerPlayer: 65, // > 64
      turnTimerSec: 30,
      gameTimeLimitSec: 640,
    });
    expect(result.success).toBe(false);
  });

  it('rejects gameTimeLimitSec below minimum for board size', () => {
    // boardSize=8 → min = max(120, 64*2)=128
    const result = GameConfigSchema.safeParse({
      boardSize: 8,
      fleet: BASE_FLEET,
      maxShotsPerPlayer: 20,
      turnTimerSec: 30,
      gameTimeLimitSec: 100, // below 128
    });
    expect(result.success).toBe(false);
  });

  it('rejects gameTimeLimitSec above 7200', () => {
    const result = GameConfigSchema.safeParse({
      boardSize: 8,
      fleet: BASE_FLEET,
      maxShotsPerPlayer: 20,
      turnTimerSec: 30,
      gameTimeLimitSec: 7201,
    });
    expect(result.success).toBe(false);
  });
});

describe('defaultGameConfig', () => {
  it('generates valid default config for 8×8', () => {
    const cfg = defaultGameConfig(8, BASE_FLEET);
    expect(cfg.boardSize).toBe(8);
    // maxShots = floor(min(2*9, 64*0.4)) = floor(min(18, 25.6)) = 18
    expect(cfg.maxShotsPerPlayer).toBe(18);
    // gameTimeLimitSec = max(600, 640) = 640
    expect(cfg.gameTimeLimitSec).toBe(640);
    expect(GameConfigSchema.safeParse(cfg).success).toBe(true);
  });
});
