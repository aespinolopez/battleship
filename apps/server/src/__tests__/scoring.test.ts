import { describe, it, expect } from 'vitest';
import { scorePerShot, applyEndOfGameBonus, type ScoringContext } from '../engine/rules/scoring/index';
import type { GameState } from '../engine/types';

function ctx(outcome: ScoringContext['outcome'], streakAfter: number, sunkCells = 0): ScoringContext {
  return {
    outcome, streakAfter, sunkShipCellCount: sunkCells,
    shooterScore: 0,
  };
}

describe('per-shot scoring', () => {
  it('miss = -1', () => {
    expect(scorePerShot(ctx('MISS', 0))).toBe(-1);
  });

  it('hit = +10 - 1 = +9', () => {
    expect(scorePerShot(ctx('HIT', 1))).toBe(9);
  });

  it('sunk 2-cell ship = +10 + 25 - 1 = +34', () => {
    expect(scorePerShot(ctx('SUNK', 1, 2))).toBe(34);
  });

  it('streak bonus: second consecutive hit = +5 bonus (streak=2)', () => {
    // HIT + streak=2 → +10 - 1 + 5*(2-1) = 14
    expect(scorePerShot(ctx('HIT', 2))).toBe(14);
  });

  it('streak bonus: third consecutive hit (streak=3) → +10 - 1 + 5*2 = 19', () => {
    expect(scorePerShot(ctx('HIT', 3))).toBe(19);
  });

  it('timeout = -1, no streak bonus', () => {
    expect(scorePerShot(ctx('TIMEOUT', 0))).toBe(-1);
  });
});

describe('end-of-game win bonus', () => {
  function makeState(winnerId: string | null, players: Record<string, { score: number }>): Pick<GameState, 'winnerPlayerId' | 'players'> {
    return {
      winnerPlayerId: winnerId,
      players: Object.fromEntries(
        Object.entries(players).map(([id, p]) => [id, { ...p, playerId: id } as any])
      ),
    } as any;
  }

  it('adds +50 to winner score', () => {
    const before = makeState('p1', { p1: { score: 100 }, p2: { score: 80 } });
    const after = applyEndOfGameBonus(before as GameState);
    expect(after.players['p1'].score).toBe(150);
    expect(after.players['p2'].score).toBe(80);
  });

  it('does not add bonus on draw', () => {
    const before = makeState(null, { p1: { score: 50 }, p2: { score: 50 } });
    const after = applyEndOfGameBonus(before as GameState);
    expect(after.players['p1'].score).toBe(50);
  });
});
