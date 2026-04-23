// apps/server/src/engine/types.ts
import type { GameConfig, PlacedShip, EndReason } from '@battleship/shared';

export type { EndReason };

// ── Per-game in-memory state ────────────────────────────────────────────────

export type ShipState = {
  shipId: string;
  shipType: string;
  anchorX: number;
  anchorY: number;
  orientation: 'H' | 'V';
  cellCount: number;
  hits: number;
  cells: [number, number][];
};

export type OutgoingShot = {
  x: number;
  y: number;
  outcome: 'MISS' | 'HIT' | 'SUNK';
};

export type PlayerState = {
  playerId: string;
  seat: 'HOST' | 'OPPONENT';
  nickname: string;
  ready: boolean;
  shotsRemaining: number;
  shotsTaken: number;
  hits: number;
  ships: ShipState[];
  /** "x,y" → shipId for fast hit lookup */
  cellMap: Map<string, string>;
  outgoingShots: OutgoingShot[];
  currentStreak: number;
  bestStreak: number;
  score: number;
  connected: boolean;
  disconnectedAt: number | null;
};

export type GamePhase = 'WAITING_FOR_OPPONENT' | 'PLACING' | 'IN_PROGRESS' | 'FINISHED' | 'ABANDONED';

export type GameState = {
  gameId: string;
  phase: GamePhase;
  config: GameConfig;
  hostId: string;
  players: Record<string, PlayerState>; // keyed by playerId
  playerIds: [string] | [string, string]; // [hostId] or [hostId, opponentId]
  activePlayerId: string | null;
  turnNumber: number;
  turnDeadlineAt: number | null;
  gameDeadlineAt: number | null;
  pausedAt: number | null;
  pauseReason: string | null;
  /** preserved during pause so timers can be resumed */
  pausedTurnRemainingMs: number | null;
  pausedGameRemainingMs: number | null;
  winnerPlayerId: string | null;
  endReason: EndReason | null;
  nextEventSeq: number;
};

// ── Input events (reducer inputs; also written to game_events) ──────────────

export type GameEvent =
  | { type: 'GAME_CREATED';              hostPlayerId: string; hostNickname: string; config: GameConfig }
  | { type: 'PLAYER_JOINED';             playerId: string; nickname: string }
  | { type: 'HOST_CANCELLED_WAITING';    hostPlayerId: string }
  | { type: 'PLACEMENT_SUBMITTED';       playerId: string; ships: PlacedShip[] }
  | { type: 'SHOT_FIRED';                shooterPlayerId: string; x: number; y: number }
  | { type: 'TURN_TIMEOUT';              playerId: string }
  | { type: 'TURN_PASSED';               playerId: string; reason: 'SHOTS_EXHAUSTED' }
  | { type: 'PLAYER_DISCONNECTED';       playerId: string; turnRemainingMs: number; gameRemainingMs: number }
  | { type: 'PLAYER_RECONNECTED';        playerId: string }
  | { type: 'RECONNECT_WINDOW_EXPIRED';  playerId: string }
  | { type: 'GAME_TIME_LIMIT_REACHED' };

// ── Effects (intents the runtime must carry out) ────────────────────────────

export type LeaderboardEntryInput = {
  playerId: string; nickname: string; score: number; shotsTaken: number;
  hits: number; shipsSunk: number; bestStreak: number;
  outcome: 'WIN' | 'LOSS' | 'DRAW' | 'FORFEIT_WIN' | 'FORFEIT_LOSS';
};

export type Effect =
  | { kind: 'PERSIST_EVENT';          event: GameEvent; seq: number }
  | { kind: 'BROADCAST';              recipients: 'ALL' | string[]; payload: 'GAME_STATE' | 'TURN_STARTED' | 'GAME_ENDED' }
  | { kind: 'SCHEDULE_TURN_TIMER';    deadlineAt: number }
  | { kind: 'CANCEL_TURN_TIMER' }
  | { kind: 'SCHEDULE_FORFEIT_TIMER'; playerId: string; deadlineAt: number }
  | { kind: 'CANCEL_FORFEIT_TIMER';   playerId: string }
  | { kind: 'WRITE_LEADERBOARD_ENTRIES'; entries: LeaderboardEntryInput[] };

export type ReduceResult = { state: GameState; effects: Effect[] };

export function otherPlayerId(state: GameState, playerId: string): string {
  const other = state.playerIds.find(id => id !== playerId);
  if (!other) throw new Error(`No other player found for ${playerId}`);
  return other;
}
