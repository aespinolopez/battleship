import { createHash } from 'crypto';
import type { GameConfig } from '../schemas/gameConfig';

type HashInput = Pick<GameConfig, 'boardSize' | 'fleet' | 'maxShotsPerPlayer'>;

export function computeConfigHash(config: HashInput): string {
  const normalised = {
    boardSize: config.boardSize,
    fleet: [...config.fleet]
      .sort((a, b) => a.shipType.localeCompare(b.shipType))
      .map(e => ({ shipType: e.shipType, count: e.count })),
    maxShotsPerPlayer: config.maxShotsPerPlayer,
  };
  return createHash('sha256')
    .update(`v1:${JSON.stringify(normalised)}`)
    .digest('hex');
}
