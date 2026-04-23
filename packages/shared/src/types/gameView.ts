import type { GameConfig } from '../schemas/gameConfig';

export type GameStateName =
  | 'WAITING_FOR_OPPONENT'
  | 'PLACING'
  | 'IN_PROGRESS'
  | 'FINISHED'
  | 'ABANDONED';

export type EndReason =
  | 'FLEET_SUNK'
  | 'SHOTS_EXHAUSTED'
  | 'TIME_LIMIT'
  | 'FORFEIT'
  | 'FORFEIT_PLACING'
  | 'DOUBLE_FORFEIT'
  | 'DRAW'
  | 'HOST_CANCELLED'
  | 'ABANDONED_WAITING';

export type ShotOutcome = 'MISS' | 'HIT' | 'SUNK';

export type OwnBoard = {
  size: number;
  ships: Array<{
    shipId: string;
    shipType: string;
    cells: Array<{ x: number; y: number; hit: boolean }>;
    sunk: boolean;
  }>;
  incomingShots: Array<{ x: number; y: number; outcome: ShotOutcome }>;
};

export type OpponentBoard = {
  size: number;
  /** Shots YOU fired at the opponent — TIMEOUT and TURN_PASSED never appear here */
  outgoingShots: Array<{ x: number; y: number; outcome: ShotOutcome }>;
  /** Only ships you have fully sunk; un-sunk ships are never included */
  revealedSunkShips: Array<{ shipType: string; cells: Array<{ x: number; y: number }> }>;
};

export type PauseInfo = {
  pausedAt: number;
  reason: 'OPPONENT_DISCONNECTED';
  graceWindowEndsAt: number;
  turnRemainingMs: number;
  gameRemainingMs: number;
};

export type GameView = {
  gameId: string;
  state: GameStateName;
  config: GameConfig;
  you: {
    playerId: string;
    seat: 'HOST' | 'OPPONENT';
    nickname: string;
    ready: boolean;
    shotsRemaining: number;
    shotsTaken: number;
    hits: number;
    currentStreak: number;
    bestStreak: number;
    score: number;
    board: OwnBoard;
  };
  opponent: {
    playerId: string | null;
    nickname: string | null;
    ready: boolean;
    shotsRemaining: number;
    shotsTaken: number;
    hits: number;
    score: number;
    connected: boolean;
    disconnectedAt: number | null;
    board: OpponentBoard;
  };
  turn: {
    activePlayerId: string | null;
    turnNumber: number;
    deadlineAt: number | null;
  };
  gameDeadlineAt: number | null;
  pause: PauseInfo | null;
  endReason: EndReason | null;
  winnerPlayerId: string | null;
};

export type ShotAck = {
  outcome: ShotOutcome;
  sunkShip: { shipType: string; cells: Array<{ x: number; y: number }> } | null;
  scoreDelta: number;
  streakAfter: number;
};

export type LeaderboardEntry = {
  rank: number;
  nickname: string;
  score: number;
  shotsTaken: number;
  hits: number;
  shipsSunk: number;
  bestStreak: number;
  outcome: 'WIN' | 'LOSS' | 'DRAW' | 'FORFEIT_WIN' | 'FORFEIT_LOSS';
  endReason: EndReason;
  boardSize: number;
  configHash: string;
  endedAt: number;
  gameId: string;
};
