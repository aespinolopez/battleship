import type { GameState } from '../../types';
import { hitRule } from './hitRule';
import { sinkRule } from './sinkRule';
import { streakRule } from './streakRule';
import { shotCostRule } from './shotCostRule';

export type ScoringContext = {
  outcome: 'MISS' | 'HIT' | 'SUNK' | 'TIMEOUT';
  streakAfter: number;
  sunkShipCellCount: number;
  shooterScore: number;
};

export type ScoringRule = (ctx: ScoringContext) => number;

export const DEFAULT_RULES: ScoringRule[] = [hitRule, sinkRule, streakRule, shotCostRule];

export function scorePerShot(ctx: ScoringContext, rules = DEFAULT_RULES): number {
  return rules.reduce((acc, r) => acc + r(ctx), 0);
}

export function applyEndOfGameBonus(state: GameState): GameState {
  const winnerId = state.winnerPlayerId;
  if (!winnerId) return state;
  const winner = state.players[winnerId];
  return {
    ...state,
    players: {
      ...state.players,
      [winnerId]: { ...winner, score: winner.score + 50 },
    },
  };
}
