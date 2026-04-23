import { describe, it, expect } from 'vitest';
import { createInitialState, reduce } from '../engine/stateMachine';
import type { GameConfig } from '@battleship/shared';

const CONFIG: GameConfig = {
  boardSize: 8, fleet: [{ shipType: 'SUBMARINE', count: 1 }],
  maxShotsPerPlayer: 10, turnTimerSec: 30, gameTimeLimitSec: 640, firstMove: 'random',
};

describe('state machine', () => {
  it('GAME_CREATED initialises a WAITING_FOR_OPPONENT game', () => {
    const s = createInitialState('g1');
    const { state } = reduce(s, { type: 'GAME_CREATED', hostPlayerId: 'p1', hostNickname: 'Alice', config: CONFIG });
    expect(state.phase).toBe('WAITING_FOR_OPPONENT');
    expect(state.playerIds).toEqual(['p1']);
  });

  it('PLAYER_JOINED moves to PLACING with 2 players', () => {
    let s = createInitialState('g1');
    ({ state: s } = reduce(s, { type: 'GAME_CREATED', hostPlayerId: 'p1', hostNickname: 'Alice', config: CONFIG }));
    const { state } = reduce(s, { type: 'PLAYER_JOINED', playerId: 'p2', nickname: 'Bob' });
    expect(state.phase).toBe('PLACING');
    expect(state.playerIds).toHaveLength(2);
  });

  it('HOST_CANCELLED_WAITING → ABANDONED', () => {
    let s = createInitialState('g1');
    ({ state: s } = reduce(s, { type: 'GAME_CREATED', hostPlayerId: 'p1', hostNickname: 'Alice', config: CONFIG }));
    const { state } = reduce(s, { type: 'HOST_CANCELLED_WAITING', hostPlayerId: 'p1' });
    expect(state.phase).toBe('ABANDONED');
    expect(state.endReason).toBe('HOST_CANCELLED');
  });

  it('both PLACEMENT_SUBMITTED → IN_PROGRESS', () => {
    let s = createInitialState('g1');
    ({ state: s } = reduce(s, { type: 'GAME_CREATED', hostPlayerId: 'p1', hostNickname: 'Alice', config: CONFIG }));
    ({ state: s } = reduce(s, { type: 'PLAYER_JOINED', playerId: 'p2', nickname: 'Bob' }));
    const sub: import('@battleship/shared').PlacedShip = { shipType: 'SUBMARINE', anchor: { x: 0, y: 0 }, orientation: 'H' };
    ({ state: s } = reduce(s, { type: 'PLACEMENT_SUBMITTED', playerId: 'p1', ships: [sub] }));
    ({ state: s } = reduce(s, { type: 'PLACEMENT_SUBMITTED', playerId: 'p2', ships: [{ ...sub, anchor: { x: 5, y: 5 } }] }));
    expect(s.phase).toBe('IN_PROGRESS');
    expect(s.activePlayerId).not.toBeNull();
  });

  it('throws on WRONG_PHASE — shot before IN_PROGRESS', () => {
    let s = createInitialState('g1');
    ({ state: s } = reduce(s, { type: 'GAME_CREATED', hostPlayerId: 'p1', hostNickname: 'Alice', config: CONFIG }));
    expect(() => reduce(s, { type: 'SHOT_FIRED', shooterPlayerId: 'p1', x: 0, y: 0 }))
      .toThrow('WRONG_PHASE');
  });
});
