import type { GameView, OwnBoard, OpponentBoard, ShotOutcome } from '@battleship/shared';
import type { GameState, PlayerState } from '../types';

export function projectGameView(state: GameState, forPlayerId: string): GameView {
  const you = state.players[forPlayerId];
  const opponentId = state.playerIds.find(id => id !== forPlayerId) ?? null;
  const opp = opponentId ? state.players[opponentId] : null;

  const ownBoard: OwnBoard = {
    size: state.config.boardSize,
    ships: you.ships.map(s => ({
      shipId: s.shipId,
      shipType: s.shipType,
      cells: s.cells.map(([x, y]) => ({
        x, y,
        hit: !!opp?.outgoingShots.find(shot => shot.x === x && shot.y === y),
      })),
      sunk: s.hits >= s.cellCount,
    })),
    incomingShots: (opp?.outgoingShots ?? []).map(s => ({ x: s.x, y: s.y, outcome: s.outcome as ShotOutcome })),
  };

  const opponentBoard: OpponentBoard = {
    size: state.config.boardSize,
    outgoingShots: you.outgoingShots.map(s => ({ x: s.x, y: s.y, outcome: s.outcome as ShotOutcome })),
    revealedSunkShips: (opp?.ships ?? [])
      .filter(s => s.hits >= s.cellCount)
      .map(s => ({
        shipType: s.shipType,
        cells: s.cells.map(([x, y]) => ({ x, y })),
      })),
  };

  return {
    gameId: state.gameId,
    state: state.phase as GameView['state'],
    config: state.config,
    you: {
      playerId: you.playerId,
      seat: you.seat,
      nickname: you.nickname,
      ready: you.ready,
      shotsRemaining: you.shotsRemaining,
      shotsTaken: you.shotsTaken,
      hits: you.hits,
      currentStreak: you.currentStreak,
      bestStreak: you.bestStreak,
      score: you.score,
      board: ownBoard,
    },
    opponent: {
      playerId: opponentId,
      nickname: opp?.nickname ?? null,
      ready: opp?.ready ?? false,
      shotsRemaining: opp?.shotsRemaining ?? 0,
      shotsTaken: opp?.shotsTaken ?? 0,
      hits: opp ? opp.ships.reduce((sum, s) => sum + s.hits, 0) : 0,
      score: opp?.score ?? 0,
      connected: opp?.connected ?? false,
      disconnectedAt: opp?.disconnectedAt ?? null,
      board: opponentBoard,
    },
    turn: {
      activePlayerId: state.activePlayerId,
      turnNumber: state.turnNumber,
      deadlineAt: state.pausedAt ? null : state.turnDeadlineAt,
    },
    gameDeadlineAt: state.pausedAt ? null : state.gameDeadlineAt,
    pause: state.pausedAt && state.pauseReason ? {
      pausedAt: state.pausedAt,
      reason: 'OPPONENT_DISCONNECTED',
      graceWindowEndsAt: state.pausedAt + 60_000,
      turnRemainingMs: state.pausedTurnRemainingMs ?? 0,
      gameRemainingMs: state.pausedGameRemainingMs ?? 0,
    } : null,
    endReason: state.endReason,
    winnerPlayerId: state.winnerPlayerId,
  };
}
