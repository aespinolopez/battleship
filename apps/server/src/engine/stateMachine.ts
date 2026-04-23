import { cellsForShip, getShipDef } from '@battleship/shared';
import type { PlacedShip } from '@battleship/shared';
import type { GameState, GameEvent, ReduceResult, Effect, PlayerState, ShipState } from './types';
import { otherPlayerId } from './types';
import { validatePlacement } from './rules/placementValidator';
import { resolveShot } from './rules/shotResolver';
import { scorePerShot, applyEndOfGameBonus } from './rules/scoring/index';
import { resolveEnd } from './rules/endConditions';

export function createInitialState(gameId: string): GameState {
  return {
    gameId, phase: 'WAITING_FOR_OPPONENT', config: null as any,
    hostId: '', players: {}, playerIds: [] as any,
    activePlayerId: null, turnNumber: 0,
    turnDeadlineAt: null, gameDeadlineAt: null,
    pausedAt: null, pauseReason: null,
    pausedTurnRemainingMs: null, pausedGameRemainingMs: null,
    winnerPlayerId: null, endReason: null, nextEventSeq: 1,
  };
}

function newPlayer(playerId: string, nickname: string, seat: 'HOST' | 'OPPONENT', shotsRemaining: number): PlayerState {
  return {
    playerId, nickname, seat, ready: false, shotsRemaining, shotsTaken: 0, hits: 0,
    ships: [], cellMap: new Map(), outgoingShots: [],
    currentStreak: 0, bestStreak: 0, score: 0,
    connected: true, disconnectedAt: null,
  };
}

function buildCellMap(ships: ShipState[]): Map<string, string> {
  const map = new Map<string, string>();
  for (const s of ships) {
    for (const [x, y] of s.cells) map.set(`${x},${y}`, s.shipId);
  }
  return map;
}

function placedShipToState(placed: PlacedShip, shipId: string): ShipState {
  const def = getShipDef(placed.shipType as any);
  const cells = cellsForShip(placed.anchor.x, placed.anchor.y, placed.orientation, def.cellCount);
  return {
    shipId, shipType: placed.shipType,
    anchorX: placed.anchor.x, anchorY: placed.anchor.y,
    orientation: placed.orientation,
    cellCount: def.cellCount, hits: 0, cells,
  };
}

export function reduce(state: GameState, event: GameEvent): ReduceResult {
  const effects: Effect[] = [{ kind: 'PERSIST_EVENT', event, seq: state.nextEventSeq }];
  let s: GameState = { ...state, nextEventSeq: state.nextEventSeq + 1 };

  switch (event.type) {
    case 'GAME_CREATED': {
      if (s.phase !== 'WAITING_FOR_OPPONENT' && s.playerIds.length > 0) throw new Error('WRONG_PHASE');
      const shotsRemaining = event.config.maxShotsPerPlayer;
      s = {
        ...s,
        config: event.config,
        hostId: event.hostPlayerId,
        playerIds: [event.hostPlayerId] as any,
        players: {
          [event.hostPlayerId]: newPlayer(event.hostPlayerId, event.hostNickname, 'HOST', shotsRemaining),
        },
      };
      break;
    }

    case 'PLAYER_JOINED': {
      if (s.phase !== 'WAITING_FOR_OPPONENT') throw new Error('WRONG_PHASE');
      const shotsRemaining = s.config.maxShotsPerPlayer;
      s = {
        ...s,
        phase: 'PLACING',
        playerIds: [s.hostId, event.playerId] as [string, string],
        players: {
          ...s.players,
          [event.playerId]: newPlayer(event.playerId, event.nickname, 'OPPONENT', shotsRemaining),
        },
      };
      effects.push({ kind: 'BROADCAST', recipients: 'ALL', payload: 'GAME_STATE' });
      break;
    }

    case 'HOST_CANCELLED_WAITING': {
      if (s.phase !== 'WAITING_FOR_OPPONENT') throw new Error('WRONG_PHASE');
      s = { ...s, phase: 'ABANDONED', endReason: 'HOST_CANCELLED' };
      effects.push({ kind: 'BROADCAST', recipients: 'ALL', payload: 'GAME_STATE' });
      break;
    }

    case 'PLACEMENT_SUBMITTED': {
      if (s.phase !== 'PLACING') throw new Error('WRONG_PHASE');
      const err = validatePlacement(event.ships, s.config.boardSize);
      if (err) throw new Error(`PLACEMENT_INVALID: ${err}`);

      const ships: ShipState[] = event.ships.map((p, i) =>
        placedShipToState(p, `${event.playerId}-ship-${i}`),
      );
      const cellMap = buildCellMap(ships);
      s = {
        ...s,
        players: {
          ...s.players,
          [event.playerId]: {
            ...s.players[event.playerId],
            ships, cellMap, ready: true,
          },
        },
      };

      // Both ready → transition to IN_PROGRESS
      const allReady = (s.playerIds as string[]).every(id => s.players[id].ready);
      if (allReady) {
        const firstPlayer = s.config.firstMove === 'host' ? s.hostId
          : s.config.firstMove === 'opponent' ? otherPlayerId(s, s.hostId)
          : (s.playerIds as [string, string])[Math.random() < 0.5 ? 0 : 1];
        const now = Date.now();
        const deadlineAt = now + s.config.turnTimerSec * 1000;
        const gameDeadlineAt = now + s.config.gameTimeLimitSec * 1000;
        s = {
          ...s,
          phase: 'IN_PROGRESS',
          activePlayerId: firstPlayer,
          turnNumber: 1,
          turnDeadlineAt: deadlineAt,
          gameDeadlineAt,
        };
        effects.push({ kind: 'SCHEDULE_TURN_TIMER', deadlineAt });
        effects.push({ kind: 'BROADCAST', recipients: 'ALL', payload: 'TURN_STARTED' });
      }
      effects.push({ kind: 'BROADCAST', recipients: 'ALL', payload: 'GAME_STATE' });
      break;
    }

    case 'SHOT_FIRED': {
      if (s.phase !== 'IN_PROGRESS') throw new Error('WRONG_PHASE');
      if (s.activePlayerId !== event.shooterPlayerId) throw new Error('NOT_YOUR_TURN');
      if (s.pausedAt) throw new Error('GAME_PAUSED');

      const shooter = s.players[event.shooterPlayerId];
      const targetId = otherPlayerId(s, event.shooterPlayerId);
      const target = s.players[targetId];

      if (shooter.shotsRemaining <= 0) throw new Error('OUT_OF_SHOTS');
      if (shooter.outgoingShots.some(shot => shot.x === event.x && shot.y === event.y)) {
        throw new Error('CELL_ALREADY_FIRED');
      }

      // Clone target ships for mutation
      const targetShips = target.ships.map(sh => ({ ...sh }));
      const hitShipIdx = targetShips.findIndex(sh => sh.cells.some(([cx, cy]) => cx === event.x && cy === event.y));
      if (hitShipIdx >= 0) targetShips[hitShipIdx] = { ...targetShips[hitShipIdx], hits: targetShips[hitShipIdx].hits + 1 };

      const resolution = resolveShot(event.x, event.y, target.cellMap, targetShips);
      const newStreak = resolution.outcome === 'MISS' ? 0 : shooter.currentStreak + 1;
      const scoreDelta = scorePerShot({
        outcome: resolution.outcome,
        streakAfter: newStreak,
        sunkShipCellCount: resolution.sunkShip?.cellCount ?? 0,
        shooterScore: shooter.score,
      });

      const updatedShooter: PlayerState = {
        ...shooter,
        shotsRemaining: shooter.shotsRemaining - 1,
        shotsTaken: shooter.shotsTaken + 1,
        score: shooter.score + scoreDelta,
        currentStreak: newStreak,
        bestStreak: Math.max(shooter.bestStreak, newStreak),
        hits: shooter.hits + (resolution.outcome !== 'MISS' ? 1 : 0),
        outgoingShots: [...shooter.outgoingShots, { x: event.x, y: event.y, outcome: resolution.outcome }],
      };

      const updatedTarget: PlayerState = {
        ...target,
        ships: targetShips,
        cellMap: buildCellMap(targetShips),
      };

      s = {
        ...s,
        players: {
          ...s.players,
          [event.shooterPlayerId]: updatedShooter,
          [targetId]: updatedTarget,
        },
      };

      // Check end conditions
      const now = Date.now();
      const end = resolveEnd(s, now);
      if (end) {
        s = applyEndOfGameBonus({ ...s, winnerPlayerId: end.winnerId, endReason: end.endReason, phase: 'FINISHED' });
        effects.push({ kind: 'CANCEL_TURN_TIMER' });
        effects.push({ kind: 'BROADCAST', recipients: 'ALL', payload: 'GAME_ENDED' });
        effects.push({
          kind: 'WRITE_LEADERBOARD_ENTRIES',
          entries: (s.playerIds as string[]).map(id => {
            const p = s.players[id];
            const isWinner = s.winnerPlayerId === id;
            const isDraw = s.winnerPlayerId === null;
            return {
              playerId: id, nickname: p.nickname, score: p.score,
              shotsTaken: p.shotsTaken, hits: p.hits,
              shipsSunk: p.ships.filter(sh => sh.hits >= sh.cellCount).length,
              bestStreak: p.bestStreak,
              outcome: isDraw ? 'DRAW' : isWinner ? 'WIN' : 'LOSS',
            };
          }),
        });
      } else {
        // Advance turn
        const nextActive = s.players[targetId].shotsRemaining > 0 ? targetId : event.shooterPlayerId;
        const deadlineAt = now + s.config.turnTimerSec * 1000;
        s = { ...s, activePlayerId: nextActive, turnNumber: s.turnNumber + 1, turnDeadlineAt: deadlineAt };
        effects.push({ kind: 'SCHEDULE_TURN_TIMER', deadlineAt });
        effects.push({ kind: 'BROADCAST', recipients: 'ALL', payload: 'TURN_STARTED' });
      }
      effects.push({ kind: 'BROADCAST', recipients: 'ALL', payload: 'GAME_STATE' });
      break;
    }

    case 'TURN_TIMEOUT': {
      if (s.phase !== 'IN_PROGRESS' || s.pausedAt) break;
      if (s.activePlayerId !== event.playerId) break; // stale timer

      const shooter = s.players[event.playerId];
      const targetId = otherPlayerId(s, event.playerId);
      const scoreDelta = -1;

      s = {
        ...s,
        players: {
          ...s.players,
          [event.playerId]: {
            ...shooter,
            shotsRemaining: shooter.shotsRemaining - 1,
            shotsTaken: shooter.shotsTaken + 1,
            score: shooter.score + scoreDelta,
            currentStreak: 0,
          },
        },
      };

      const end = resolveEnd(s, Date.now());
      if (end) {
        s = applyEndOfGameBonus({ ...s, winnerPlayerId: end.winnerId, endReason: end.endReason, phase: 'FINISHED' });
        effects.push({ kind: 'BROADCAST', recipients: 'ALL', payload: 'GAME_ENDED' });
      } else {
        const nextActive = s.players[targetId].shotsRemaining > 0 ? targetId : event.playerId;
        const deadlineAt = Date.now() + s.config.turnTimerSec * 1000;
        s = { ...s, activePlayerId: nextActive, turnNumber: s.turnNumber + 1, turnDeadlineAt: deadlineAt };
        effects.push({ kind: 'SCHEDULE_TURN_TIMER', deadlineAt });
        effects.push({ kind: 'BROADCAST', recipients: 'ALL', payload: 'TURN_STARTED' });
      }
      effects.push({ kind: 'BROADCAST', recipients: 'ALL', payload: 'GAME_STATE' });
      break;
    }

    case 'TURN_PASSED': {
      // Server-enqueued when active player has 0 shots (B14)
      if (s.phase !== 'IN_PROGRESS') break;
      const otherId = otherPlayerId(s, event.playerId);
      const deadlineAt = Date.now() + s.config.turnTimerSec * 1000;
      s = { ...s, activePlayerId: otherId, turnNumber: s.turnNumber + 1, turnDeadlineAt: deadlineAt };
      effects.push({ kind: 'SCHEDULE_TURN_TIMER', deadlineAt });
      effects.push({ kind: 'BROADCAST', recipients: 'ALL', payload: 'TURN_STARTED' });
      break;
    }

    case 'PLAYER_DISCONNECTED': {
      if (s.phase !== 'IN_PROGRESS' && s.phase !== 'PLACING') break;
      const now = Date.now();
      s = {
        ...s,
        pausedAt: now,
        pauseReason: 'OPPONENT_DISCONNECTED',
        pausedTurnRemainingMs: event.turnRemainingMs,
        pausedGameRemainingMs: event.gameRemainingMs,
        players: {
          ...s.players,
          [event.playerId]: { ...s.players[event.playerId], connected: false, disconnectedAt: now },
        },
      };
      const graceEndsAt = now + 60_000;
      effects.push({ kind: 'SCHEDULE_FORFEIT_TIMER', playerId: event.playerId, deadlineAt: graceEndsAt });
      effects.push({ kind: 'BROADCAST', recipients: 'ALL', payload: 'GAME_STATE' });
      break;
    }

    case 'PLAYER_RECONNECTED': {
      if (!s.pausedAt) break;
      const now = Date.now();
      const turnDeadlineAt = now + (s.pausedTurnRemainingMs ?? s.config.turnTimerSec * 1000);
      const gameDeadlineAt = now + (s.pausedGameRemainingMs ?? s.config.gameTimeLimitSec * 1000);
      s = {
        ...s,
        pausedAt: null, pauseReason: null,
        pausedTurnRemainingMs: null, pausedGameRemainingMs: null,
        turnDeadlineAt, gameDeadlineAt,
        players: {
          ...s.players,
          [event.playerId]: { ...s.players[event.playerId], connected: true, disconnectedAt: null },
        },
      };
      effects.push({ kind: 'CANCEL_FORFEIT_TIMER', playerId: event.playerId });
      effects.push({ kind: 'SCHEDULE_TURN_TIMER', deadlineAt: turnDeadlineAt });
      effects.push({ kind: 'BROADCAST', recipients: 'ALL', payload: 'GAME_STATE' });
      break;
    }

    case 'RECONNECT_WINDOW_EXPIRED': {
      const disconnectedPlayer = s.players[event.playerId];
      if (!disconnectedPlayer) break;

      const otherIsAlsoDisconnected = !s.players[otherPlayerId(s, event.playerId)]?.connected;

      if (s.phase === 'PLACING') {
        s = { ...s, phase: 'ABANDONED', endReason: 'FORFEIT_PLACING' };
      } else if (otherIsAlsoDisconnected) {
        s = applyEndOfGameBonus({ ...s, phase: 'FINISHED', winnerPlayerId: null, endReason: 'DOUBLE_FORFEIT' });
        effects.push({
          kind: 'WRITE_LEADERBOARD_ENTRIES',
          entries: (s.playerIds as string[]).map(id => ({
            playerId: id, nickname: s.players[id].nickname,
            score: s.players[id].score, shotsTaken: s.players[id].shotsTaken,
            hits: s.players[id].hits,
            shipsSunk: s.players[id].ships.filter(sh => sh.hits >= sh.cellCount).length,
            bestStreak: s.players[id].bestStreak, outcome: 'DRAW' as const,
          })),
        });
      } else {
        const winnerId = otherPlayerId(s, event.playerId);
        s = applyEndOfGameBonus({ ...s, phase: 'FINISHED', winnerPlayerId: winnerId, endReason: 'FORFEIT' });
        effects.push({
          kind: 'WRITE_LEADERBOARD_ENTRIES',
          entries: (s.playerIds as string[]).map(id => ({
            playerId: id, nickname: s.players[id].nickname,
            score: s.players[id].score, shotsTaken: s.players[id].shotsTaken,
            hits: s.players[id].hits,
            shipsSunk: s.players[id].ships.filter(sh => sh.hits >= sh.cellCount).length,
            bestStreak: s.players[id].bestStreak,
            outcome: id === winnerId ? 'FORFEIT_WIN' as const : 'FORFEIT_LOSS' as const,
          })),
        });
      }
      effects.push({ kind: 'BROADCAST', recipients: 'ALL', payload: 'GAME_ENDED' });
      break;
    }

    case 'GAME_TIME_LIMIT_REACHED': {
      if (s.phase !== 'IN_PROGRESS') break;
      const end = resolveEnd({ ...s, gameDeadlineAt: 0 }, 0) ?? { endReason: 'TIME_LIMIT' as const, winnerId: null };
      s = applyEndOfGameBonus({ ...s, phase: 'FINISHED', winnerPlayerId: end.winnerId, endReason: end.endReason });
      effects.push({ kind: 'CANCEL_TURN_TIMER' });
      effects.push({ kind: 'BROADCAST', recipients: 'ALL', payload: 'GAME_ENDED' });
      effects.push({
        kind: 'WRITE_LEADERBOARD_ENTRIES',
        entries: (s.playerIds as string[]).map(id => {
          const p = s.players[id];
          const isDraw = s.winnerPlayerId === null;
          return {
            playerId: id, nickname: p.nickname, score: p.score, shotsTaken: p.shotsTaken,
            hits: p.hits, shipsSunk: p.ships.filter(sh => sh.hits >= sh.cellCount).length,
            bestStreak: p.bestStreak,
            outcome: isDraw ? 'DRAW' as const : s.winnerPlayerId === id ? 'WIN' as const : 'LOSS' as const,
          };
        }),
      });
      break;
    }

    default: {
      const _exhaustive: never = event;
      throw new Error(`Unknown event: ${(_exhaustive as any).type}`);
    }
  }

  return { state: s, effects };
}
