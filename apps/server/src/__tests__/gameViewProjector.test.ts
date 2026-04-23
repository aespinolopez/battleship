import { describe, it, expect } from 'vitest';
import { projectGameView } from '../engine/view/gameViewProjector';
import type { GameState, PlayerState, ShipState } from '../engine/types';

function makeShip(id: string, sunk: boolean): ShipState {
  return {
    shipId: id, shipType: 'DESTROYER', anchorX: 0, anchorY: 0,
    orientation: 'H', cellCount: 2,
    hits: sunk ? 2 : 0,
    cells: [[0, 0], [1, 0]],
  };
}

function makePlayer(id: string, seat: 'HOST' | 'OPPONENT', ships: ShipState[]): PlayerState {
  return {
    playerId: id, seat, nickname: id, ready: true,
    shotsRemaining: 10, shotsTaken: 5, hits: 2,
    ships, cellMap: new Map(),
    outgoingShots: [{ x: 3, y: 3, outcome: 'HIT' }],
    currentStreak: 1, bestStreak: 1, score: 9,
    connected: true, disconnectedAt: null,
  };
}

function makeState(p1Ships: ShipState[], p2Ships: ShipState[]): GameState {
  const p1 = makePlayer('p1', 'HOST', p1Ships);
  const p2 = makePlayer('p2', 'OPPONENT', p2Ships);
  return {
    gameId: 'g1', phase: 'IN_PROGRESS',
    config: { boardSize: 8, fleet: [], maxShotsPerPlayer: 10, turnTimerSec: 30, gameTimeLimitSec: 640, firstMove: 'random' },
    hostId: 'p1', players: { p1, p2 }, playerIds: ['p1', 'p2'],
    activePlayerId: 'p1', turnNumber: 3, turnDeadlineAt: 9999999,
    gameDeadlineAt: null, pausedAt: null, pauseReason: null,
    pausedTurnRemainingMs: null, pausedGameRemainingMs: null,
    winnerPlayerId: null, endReason: null, nextEventSeq: 5,
  };
}

describe('gameViewProjector', () => {
  it('never includes un-sunk opponent ship cells in OpponentBoard', () => {
    const state = makeState(
      [makeShip('s1', false)],   // p1 has an un-sunk ship
      [makeShip('s2', false)],   // p2 has an un-sunk ship
    );
    const view = projectGameView(state, 'p1');
    // p1 is looking at p2's board — p2's un-sunk ships must be invisible
    expect(view.opponent.board.revealedSunkShips).toHaveLength(0);
    // outgoingShots should include shots p1 fired
    expect(view.opponent.board.outgoingShots).toHaveLength(1);
  });

  it('reveals sunk ships on the opponent board', () => {
    const state = makeState(
      [makeShip('s1', false)],
      [makeShip('s2', true)],   // p2's ship is sunk
    );
    const view = projectGameView(state, 'p1');
    expect(view.opponent.board.revealedSunkShips).toHaveLength(1);
    expect(view.opponent.board.revealedSunkShips[0].cells).toHaveLength(2);
  });

  it('own board includes all own ships', () => {
    const state = makeState([makeShip('s1', false)], [makeShip('s2', false)]);
    const view = projectGameView(state, 'p1');
    expect(view.you.board.ships).toHaveLength(1);
  });
});
