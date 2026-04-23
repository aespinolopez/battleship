import type Database from 'better-sqlite3';
import type { GameConfig } from '@battleship/shared';

export type Tx = Database.Database;

// ── Row types (match DB columns exactly) ───────────────────────────────────

export type PlayerRow = {
  id: string; nickname: string; nickname_lower: string;
  created_at: number; last_seen_at: number;
};

export type SessionRow = {
  id: string; player_id: string; created_at: number;
  expires_at: number; last_seen_at: number; user_agent: string | null;
};

export type GameState = 'WAITING_FOR_OPPONENT' | 'PLACING' | 'IN_PROGRESS' | 'FINISHED' | 'ABANDONED';

export type GameRow = {
  id: string; state: GameState;
  host_player_id: string; opponent_player_id: string | null;
  active_player_id: string | null; turn_number: number;
  turn_deadline_at: number | null; game_deadline_at: number | null;
  paused_at: number | null; pause_reason: string | null;
  config_json: string; config_hash: string;
  winner_player_id: string | null; end_reason: string | null;
  created_at: number; started_at: number | null; ended_at: number | null;
};

export type GamePlayerRow = {
  game_id: string; player_id: string; seat: 'HOST' | 'OPPONENT'; role: string;
  ready: number; shots_remaining: number; shots_taken: number;
  hits: number; ships_sunk: number; cells_hit: number;
  current_streak: number; best_streak: number; score: number;
  connected: number; disconnected_at: number | null; joined_at: number;
};

export type ShipRow = {
  id: string; game_id: string; player_id: string; ship_type: string;
  anchor_x: number; anchor_y: number; orientation: 'H' | 'V';
  cell_count: number; hits: number; sunk_at: number | null;
};

export type ShipCellRow = {
  ship_id: string; game_id: string; player_id: string;
  x: number; y: number; hit: number;
};

export type ShotRow = {
  id: string; game_id: string; shooter_player_id: string; target_player_id: string;
  turn_number: number; x: number | null; y: number | null;
  outcome: 'MISS' | 'HIT' | 'SUNK' | 'TIMEOUT';
  sunk_ship_id: string | null; score_delta: number; streak_after: number; fired_at: number;
};

export type GameEventRow = {
  id: number; game_id: string; seq: number; event_type: string;
  actor_player_id: string | null; payload_json: string; created_at: number;
};

export type LeaderboardRow = {
  id: string; game_id: string; player_id: string | null; nickname_snapshot: string;
  score: number; shots_taken: number; hits: number; ships_sunk: number; best_streak: number;
  outcome: string; end_reason: string; board_size: number; config_hash: string; ended_at: number;
};

export type IdempotencyRow = {
  player_id: string; action_id: string; game_id: string | null;
  command: string; result_json: string; created_at: number;
};

// ── Aggregate loaded by GameService ────────────────────────────────────────

export type GameAggregate = {
  game: GameRow;
  players: GamePlayerRow[];
  ships: ShipRow[];
  shipCells: ShipCellRow[];
  shots: ShotRow[];
  nextEventSeq: number;
};

// ── New-row inputs ──────────────────────────────────────────────────────────

export type NewPlayer = Omit<PlayerRow, never>;
export type NewSession = Omit<SessionRow, never>;
export type NewShip = Omit<ShipRow, 'hits' | 'sunk_at'>;
export type NewShipCell = Omit<ShipCellRow, 'hit'>;
export type NewShot = ShotRow;
export type NewLeaderboardEntry = LeaderboardRow;

// ── Repository interfaces ───────────────────────────────────────────────────

export interface IPlayerRepo {
  upsert(tx: Tx, player: NewPlayer): void;
  findByNicknameLower(tx: Tx, lower: string): PlayerRow | undefined;
  findById(tx: Tx, id: string): PlayerRow | undefined;
  touch(tx: Tx, id: string, lastSeenAt: number): void;
}

export interface ISessionRepo {
  create(tx: Tx, session: NewSession): void;
  findById(tx: Tx, id: string): SessionRow | undefined;
  delete(tx: Tx, id: string): void;
  deleteExpired(tx: Tx, now: number): number;
  touch(tx: Tx, id: string, lastSeenAt: number): void;
  findActiveByPlayerId(tx: Tx, playerId: string, now: number): SessionRow | undefined;
}

export interface IGameRepo {
  create(tx: Tx, game: GameRow): void;
  findById(tx: Tx, id: string): GameRow | undefined;
  findWaiting(tx: Tx, limit: number): GameRow[];
  getAggregate(tx: Tx, id: string): GameAggregate | null;
  transitionState(tx: Tx, id: string, to: GameState, patch?: Partial<GameRow>): void;
  setTurn(tx: Tx, id: string, activePlayerId: string | null, deadlineAt: number | null, turnNumber: number): void;
  pause(tx: Tx, id: string, pausedAt: number, reason: string): void;
  resume(tx: Tx, id: string, turnDeadlineAt: number, gameDeadlineAt: number): void;
  findActiveGameForPlayer(tx: Tx, playerId: string): GameRow | undefined;
}

export interface IGamePlayerRepo {
  create(tx: Tx, gp: GamePlayerRow): void;
  findByGame(tx: Tx, gameId: string): GamePlayerRow[];
  findByGameAndPlayer(tx: Tx, gameId: string, playerId: string): GamePlayerRow | undefined;
  markReady(tx: Tx, gameId: string, playerId: string): void;
  applyShot(tx: Tx, gameId: string, shooterId: string, delta: {
    scoreDelta: number; newStreak: number; newBestStreak: number; hitIncrement: number;
  }): void;
  applyHit(tx: Tx, gameId: string, targetId: string, shipsSunkIncrement: number, cellsHitIncrement: number): void;
  decrementShots(tx: Tx, gameId: string, playerId: string): void;
  setConnected(tx: Tx, gameId: string, playerId: string, connected: boolean, disconnectedAt: number | null): void;
}

export interface IShipRepo {
  insertMany(tx: Tx, ships: NewShip[], cells: NewShipCell[]): void;
  deleteByGamePlayer(tx: Tx, gameId: string, playerId: string): void;
  findByGamePlayer(tx: Tx, gameId: string, playerId: string): ShipRow[];
  recordHit(tx: Tx, shipId: string): { newHits: number; sunk: boolean };
  markSunk(tx: Tx, shipId: string, sunkAt: number): void;
}

export interface IShotRepo {
  insert(tx: Tx, shot: NewShot): void;
  findByGame(tx: Tx, gameId: string): ShotRow[];
  findByGameAndShooter(tx: Tx, gameId: string, shooterId: string): ShotRow[];
}

export interface IGameEventRepo {
  append(tx: Tx, gameId: string, seq: number, eventType: string, actorPlayerId: string | null, payload: object): void;
  findByGame(tx: Tx, gameId: string): GameEventRow[];
  nextSeq(tx: Tx, gameId: string): number;
}

export interface ILeaderboardRepo {
  insert(tx: Tx, entry: NewLeaderboardEntry): void;
  queryTopN(tx: Tx, opts: { limit: number; boardSize?: number; configHash?: string }): LeaderboardRow[];
}

export interface IIdempotencyRepo {
  find(tx: Tx, playerId: string, actionId: string): IdempotencyRow | undefined;
  put(tx: Tx, row: IdempotencyRow): void;
  deleteOlderThan(tx: Tx, cutoffMs: number): number;
}
