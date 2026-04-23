import { describe, it, expect } from 'vitest';
import { resolveEnd } from '../engine/rules/endConditions';
import type { GameState, PlayerState } from '../engine/types';

function p(id: string, ships: { cellCount: number; hits: number }[], shots: number): Partial<PlayerState> {
  return {
    playerId: id, shotsRemaining: shots,
    ships: ships.map((s, i) => ({
      shipId: `s${i}`, shipType: 'DESTROYER', anchorX: 0, anchorY: i,
      orientation: 'H', cellCount: s.cellCount, hits: s.hits, cells: [],
    })),
    shipsSunk: ships.filter(s => s.hits >= s.cellCount).length,
    cellsHit: ships.reduce((a, s) => a + s.hits, 0),
    shotsTaken: 10,
  } as any;
}

function state(p1: Partial<PlayerState>, p2: Partial<PlayerState>, gameDeadline = 0): Partial<GameState> {
  return {
    phase: 'IN_PROGRESS',
    playerIds: [p1.playerId!, p2.playerId!],
    players: { [p1.playerId!]: p1 as PlayerState, [p2.playerId!]: p2 as PlayerState },
    winnerPlayerId: null,
    endReason: null,
    gameDeadlineAt: gameDeadline || null,
  } as any;
}

describe('resolveEnd', () => {
  it('returns null when no end condition met', () => {
    const s = state(p('p1', [{ cellCount: 2, hits: 1 }], 5), p('p2', [{ cellCount: 2, hits: 0 }], 5));
    expect(resolveEnd(s as GameState, Date.now())).toBeNull();
  });

  it('FLEET_SUNK when all opponent ships are sunk', () => {
    const s = state(p('p1', [{ cellCount: 2, hits: 0 }], 5), p('p2', [{ cellCount: 2, hits: 2 }], 5));
    // p2's fleet is fully sunk → p1 wins
    const r = resolveEnd(s as GameState, Date.now());
    expect(r?.endReason).toBe('FLEET_SUNK');
    expect(r?.winnerId).toBe('p1');
  });

  it('SHOTS_EXHAUSTED applies tiebreaker: more ships sunk wins', () => {
    const s = state(
      p('p1', [{ cellCount: 2, hits: 2 }], 0), // 1 sunk
      p('p2', [{ cellCount: 2, hits: 1 }], 0), // 0 sunk
    );
    const r = resolveEnd(s as GameState, Date.now());
    expect(r?.endReason).toBe('SHOTS_EXHAUSTED');
    expect(r?.winnerId).toBe('p1');
  });

  it('SHOTS_EXHAUSTED tiebreaker: equal sinks → more cells hit wins', () => {
    const s = state(
      p('p1', [{ cellCount: 2, hits: 1 }], 0), // 1 cell hit
      p('p2', [{ cellCount: 2, hits: 0 }], 0), // 0 cells hit
    );
    const r = resolveEnd(s as GameState, Date.now());
    expect(r?.winnerId).toBe('p1');
  });

  it('SHOTS_EXHAUSTED tiebreaker: equal damage → draw', () => {
    const s = state(
      p('p1', [{ cellCount: 2, hits: 1 }], 0),
      p('p2', [{ cellCount: 2, hits: 1 }], 0),
    );
    const r = resolveEnd(s as GameState, Date.now());
    expect(r?.winnerId).toBeNull();
    expect(r?.endReason).toBe('SHOTS_EXHAUSTED');
  });

  it('FLEET_SUNK takes priority over SHOTS_EXHAUSTED on same shot', () => {
    // p2 fleet fully sunk AND p1 shots = 0
    const s = state(p('p1', [{ cellCount: 2, hits: 0 }], 0), p('p2', [{ cellCount: 2, hits: 2 }], 0));
    const r = resolveEnd(s as GameState, Date.now());
    expect(r?.endReason).toBe('FLEET_SUNK');
  });
});
