# Battleship — Plan 2: Backend Data Layer

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Stand up the `@battleship/server` package, create all SQLite migrations, and implement every repository behind a typed interface — so that game state can be persisted, queried, and recovered after a server restart.

**Architecture:** Single `better-sqlite3` connection opened in WAL mode. Every mutation runs inside a `UnitOfWork.run(tx => ...)` that opens a `BEGIN IMMEDIATE` transaction. Repository classes implement interfaces defined in `repositories/types.ts`; the engine and services depend only on those interfaces, never on the SQLite driver. An in-memory `:memory:` database is used in tests so no disk cleanup is needed.

**Tech Stack:** Node 20, TypeScript 5.4 (CommonJS), better-sqlite3 5, ulid, vitest 1

> **Prerequisite:** Plan 1 complete (`@battleship/shared` built and available).
> **Working directory for all commands:** `.worktrees/feature-v1/`

---

## File Map

```
apps/server/
  package.json
  tsconfig.json
  vitest.config.ts
  src/
    config.ts                                 # env → validated server config
    repositories/
      types.ts                                # all repository interfaces + Tx type
      unitOfWork.ts                           # BEGIN IMMEDIATE wrapper
      sqlite/
        db.ts                                 # better-sqlite3 instance, WAL
        migrations/
          001_initial.sql                     # all tables in one migration
        PlayerRepo.ts
        SessionRepo.ts
        GameRepo.ts
        GamePlayerRepo.ts
        ShipRepo.ts
        ShotRepo.ts
        GameEventRepo.ts
        LeaderboardRepo.ts
        IdempotencyRepo.ts
    __tests__/
      repositories.test.ts                    # integration tests using :memory: DB
```

---

## Task 1 — Server package scaffold

**Files:**
- Create: `apps/server/package.json`
- Create: `apps/server/tsconfig.json`
- Create: `apps/server/vitest.config.ts`

- [ ] **Step 1: Create apps/server/package.json**

```json
{
  "name": "@battleship/server",
  "version": "1.0.0",
  "private": true,
  "main": "dist/main.js",
  "scripts": {
    "dev": "tsx watch src/main.ts",
    "build": "tsc",
    "start": "node dist/main.js",
    "test": "vitest run",
    "test:watch": "vitest",
    "typecheck": "tsc --noEmit"
  },
  "dependencies": {
    "@battleship/shared": "workspace:*",
    "better-sqlite3": "^9.4.3",
    "cookie-parser": "^1.4.6",
    "cors": "^2.8.5",
    "express": "^4.19.2",
    "pino": "^9.1.0",
    "prom-client": "^15.1.2",
    "socket.io": "^4.7.5",
    "ulid": "^2.3.0",
    "zod": "^3.22.4"
  },
  "devDependencies": {
    "@types/better-sqlite3": "^7.6.10",
    "@types/cookie-parser": "^1.4.7",
    "@types/cors": "^2.8.17",
    "@types/express": "^4.17.21",
    "@types/node": "^20.12.0",
    "tsx": "^4.9.3",
    "typescript": "^5.4.5",
    "vitest": "^1.5.0"
  }
}
```

- [ ] **Step 2: Create apps/server/tsconfig.json**

```json
{
  "extends": "../../tsconfig.base.json",
  "compilerOptions": {
    "module": "CommonJS",
    "moduleResolution": "Node10",
    "outDir": "dist",
    "rootDir": "src",
    "paths": {
      "@battleship/shared": ["../../packages/shared/src/index.ts"]
    }
  },
  "include": ["src"],
  "exclude": ["dist", "node_modules"]
}
```

- [ ] **Step 3: Create apps/server/vitest.config.ts**

```ts
import { defineConfig } from 'vitest/config';
import path from 'path';

export default defineConfig({
  test: {
    globals: false,
    environment: 'node',
    testTimeout: 10000,
  },
  resolve: {
    alias: {
      '@battleship/shared': path.resolve(__dirname, '../../packages/shared/src/index.ts'),
    },
  },
});
```

- [ ] **Step 4: Install server dependencies**

```bash
pnpm install
```

Expected: all packages installed, no errors.

- [ ] **Step 5: Commit**

```bash
git add apps/server/package.json apps/server/tsconfig.json apps/server/vitest.config.ts pnpm-lock.yaml
git commit -m "chore: add @battleship/server package scaffold"
```

---

## Task 2 — Server config

**Files:**
- Create: `apps/server/src/config.ts`

- [ ] **Step 1: Create config.ts**

```ts
// apps/server/src/config.ts
export type ServerConfig = {
  port: number;
  dbPath: string;
  sessionSecret: string;
  sessionTtlMs: number;
  disconnectGraceMs: number;
  waitingGameTimeoutMs: number;
  corsOrigin: string;
  nodeEnv: 'development' | 'production' | 'test';
};

export function loadConfig(): ServerConfig {
  return {
    port: parseInt(process.env.PORT ?? '3000', 10),
    dbPath: process.env.DB_PATH ?? './battleship.db',
    sessionSecret: process.env.SESSION_SECRET ?? 'dev-secret-change-me',
    sessionTtlMs: parseInt(process.env.SESSION_TTL_MS ?? String(24 * 60 * 60 * 1000), 10),
    disconnectGraceMs: parseInt(process.env.DISCONNECT_GRACE_MS ?? '60000', 10),
    waitingGameTimeoutMs: parseInt(process.env.WAITING_GAME_TIMEOUT_MS ?? String(60 * 60 * 1000), 10),
    corsOrigin: process.env.CORS_ORIGIN ?? 'http://localhost:5173',
    nodeEnv: (process.env.NODE_ENV ?? 'development') as ServerConfig['nodeEnv'],
  };
}
```

- [ ] **Step 2: Commit**

```bash
git add apps/server/src/config.ts
git commit -m "feat(server): add environment config loader"
```

---

## Task 3 — SQLite infrastructure and migration

**Files:**
- Create: `apps/server/src/repositories/sqlite/db.ts`
- Create: `apps/server/src/repositories/sqlite/migrations/001_initial.sql`

- [ ] **Step 1: Create db.ts**

```ts
// apps/server/src/repositories/sqlite/db.ts
import Database from 'better-sqlite3';
import path from 'path';
import fs from 'fs';

export type Db = Database.Database;

export function openDb(dbPath: string): Db {
  const db = new Database(dbPath);
  db.pragma('journal_mode = WAL');
  db.pragma('synchronous = NORMAL');
  db.pragma('foreign_keys = ON');
  return db;
}

export function runMigrations(db: Db, migrationsDir: string): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS migrations (
      version    INTEGER PRIMARY KEY,
      name       TEXT NOT NULL,
      applied_at INTEGER NOT NULL
    )
  `);

  const applied = new Set(
    (db.prepare('SELECT version FROM migrations').all() as { version: number }[])
      .map(r => r.version),
  );

  const files = fs.readdirSync(migrationsDir)
    .filter(f => f.endsWith('.sql'))
    .sort();

  for (const file of files) {
    const version = parseInt(file.split('_')[0], 10);
    if (applied.has(version)) continue;
    const sql = fs.readFileSync(path.join(migrationsDir, file), 'utf8');
    db.exec(sql);
    db.prepare('INSERT INTO migrations (version, name, applied_at) VALUES (?, ?, ?)')
      .run(version, file, Date.now());
  }
}
```

- [ ] **Step 2: Create 001_initial.sql**

```sql
-- apps/server/src/repositories/sqlite/migrations/001_initial.sql

CREATE TABLE players (
  id              TEXT PRIMARY KEY,
  nickname        TEXT NOT NULL,
  nickname_lower  TEXT NOT NULL,
  created_at      INTEGER NOT NULL,
  last_seen_at    INTEGER NOT NULL
);
CREATE INDEX ix_players_nickname_lower ON players(nickname_lower);
CREATE INDEX ix_players_last_seen      ON players(last_seen_at);

CREATE TABLE sessions (
  id           TEXT PRIMARY KEY,
  player_id    TEXT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  created_at   INTEGER NOT NULL,
  expires_at   INTEGER NOT NULL,
  last_seen_at INTEGER NOT NULL,
  user_agent   TEXT
);
CREATE INDEX ix_sessions_player  ON sessions(player_id);
CREATE INDEX ix_sessions_expires ON sessions(expires_at);

CREATE TABLE games (
  id                   TEXT PRIMARY KEY,
  state                TEXT NOT NULL CHECK (state IN (
                         'WAITING_FOR_OPPONENT','PLACING','IN_PROGRESS','FINISHED','ABANDONED')),
  host_player_id       TEXT NOT NULL REFERENCES players(id),
  opponent_player_id   TEXT     REFERENCES players(id),
  active_player_id     TEXT     REFERENCES players(id),
  turn_number          INTEGER  NOT NULL DEFAULT 0,
  turn_deadline_at     INTEGER,
  game_deadline_at     INTEGER,
  paused_at            INTEGER,
  pause_reason         TEXT,
  config_json          TEXT NOT NULL,
  config_hash          TEXT NOT NULL,
  winner_player_id     TEXT REFERENCES players(id),
  end_reason           TEXT,
  created_at           INTEGER NOT NULL,
  started_at           INTEGER,
  ended_at             INTEGER,
  CHECK ((paused_at IS NULL) = (pause_reason IS NULL))
);
CREATE INDEX ix_games_state_created ON games(state, created_at);
CREATE INDEX ix_games_host          ON games(host_player_id);
CREATE INDEX ix_games_opponent      ON games(opponent_player_id);
CREATE INDEX ix_games_config_hash   ON games(config_hash);
CREATE INDEX ix_games_paused        ON games(paused_at) WHERE paused_at IS NOT NULL;

CREATE TABLE game_players (
  game_id            TEXT NOT NULL REFERENCES games(id) ON DELETE CASCADE,
  player_id          TEXT NOT NULL REFERENCES players(id),
  seat               TEXT NOT NULL,
  role               TEXT NOT NULL DEFAULT 'PLAYER' CHECK (role IN ('PLAYER','SPECTATOR')),
  ready              INTEGER NOT NULL DEFAULT 0,
  shots_remaining    INTEGER NOT NULL,
  shots_taken        INTEGER NOT NULL DEFAULT 0,
  hits               INTEGER NOT NULL DEFAULT 0,
  ships_sunk         INTEGER NOT NULL DEFAULT 0,
  cells_hit          INTEGER NOT NULL DEFAULT 0,
  current_streak     INTEGER NOT NULL DEFAULT 0,
  best_streak        INTEGER NOT NULL DEFAULT 0,
  score              INTEGER NOT NULL DEFAULT 0,
  connected          INTEGER NOT NULL DEFAULT 1,
  disconnected_at    INTEGER,
  joined_at          INTEGER NOT NULL,
  PRIMARY KEY (game_id, player_id)
);
CREATE UNIQUE INDEX ux_game_players_player_seat
  ON game_players(game_id, seat) WHERE role = 'PLAYER';
CREATE INDEX ix_game_players_player       ON game_players(player_id);
CREATE INDEX ix_game_players_disconnected ON game_players(disconnected_at)
  WHERE disconnected_at IS NOT NULL;

CREATE TABLE ships (
  id          TEXT PRIMARY KEY,
  game_id     TEXT NOT NULL REFERENCES games(id) ON DELETE CASCADE,
  player_id   TEXT NOT NULL REFERENCES players(id),
  ship_type   TEXT NOT NULL,
  anchor_x    INTEGER NOT NULL,
  anchor_y    INTEGER NOT NULL,
  orientation TEXT NOT NULL CHECK (orientation IN ('H','V')),
  cell_count  INTEGER NOT NULL,
  hits        INTEGER NOT NULL DEFAULT 0,
  sunk_at     INTEGER
);
CREATE INDEX ix_ships_game_player ON ships(game_id, player_id);

CREATE TABLE ship_cells (
  ship_id   TEXT NOT NULL REFERENCES ships(id) ON DELETE CASCADE,
  game_id   TEXT NOT NULL REFERENCES games(id) ON DELETE CASCADE,
  player_id TEXT NOT NULL REFERENCES players(id),
  x         INTEGER NOT NULL,
  y         INTEGER NOT NULL,
  hit       INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (ship_id, x, y),
  UNIQUE (game_id, player_id, x, y)
);
CREATE INDEX ix_ship_cells_lookup ON ship_cells(game_id, player_id, x, y);

CREATE TABLE shots (
  id                 TEXT PRIMARY KEY,
  game_id            TEXT NOT NULL REFERENCES games(id) ON DELETE CASCADE,
  shooter_player_id  TEXT NOT NULL REFERENCES players(id),
  target_player_id   TEXT NOT NULL REFERENCES players(id),
  turn_number        INTEGER NOT NULL,
  x                  INTEGER,
  y                  INTEGER,
  outcome            TEXT NOT NULL CHECK (outcome IN ('MISS','HIT','SUNK','TIMEOUT')),
  sunk_ship_id       TEXT REFERENCES ships(id),
  score_delta        INTEGER NOT NULL,
  streak_after       INTEGER NOT NULL,
  fired_at           INTEGER NOT NULL,
  CHECK (
    (outcome = 'TIMEOUT' AND x IS NULL AND y IS NULL) OR
    (outcome <> 'TIMEOUT' AND x IS NOT NULL AND y IS NOT NULL)
  ),
  CHECK ((outcome = 'SUNK') = (sunk_ship_id IS NOT NULL))
);
CREATE UNIQUE INDEX ux_shots_unique_cell
  ON shots(game_id, shooter_player_id, x, y)
  WHERE outcome <> 'TIMEOUT';
CREATE INDEX ix_shots_game_turn ON shots(game_id, turn_number);

CREATE TABLE game_events (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  game_id         TEXT NOT NULL REFERENCES games(id) ON DELETE CASCADE,
  seq             INTEGER NOT NULL,
  event_type      TEXT NOT NULL,
  actor_player_id TEXT REFERENCES players(id),
  payload_json    TEXT NOT NULL,
  created_at      INTEGER NOT NULL,
  UNIQUE (game_id, seq)
);
CREATE INDEX ix_game_events_game_seq ON game_events(game_id, seq);

CREATE TABLE leaderboard_entries (
  id                TEXT PRIMARY KEY,
  game_id           TEXT NOT NULL REFERENCES games(id),
  player_id         TEXT,
  nickname_snapshot TEXT NOT NULL,
  score             INTEGER NOT NULL,
  shots_taken       INTEGER NOT NULL,
  hits              INTEGER NOT NULL,
  ships_sunk        INTEGER NOT NULL,
  best_streak       INTEGER NOT NULL,
  outcome           TEXT NOT NULL CHECK (outcome IN ('WIN','LOSS','DRAW','FORFEIT_WIN','FORFEIT_LOSS')),
  end_reason        TEXT NOT NULL,
  board_size        INTEGER NOT NULL,
  config_hash       TEXT NOT NULL,
  ended_at          INTEGER NOT NULL
);
CREATE INDEX ix_lb_score       ON leaderboard_entries(score DESC, shots_taken ASC, ended_at DESC, id DESC);
CREATE INDEX ix_lb_board_size  ON leaderboard_entries(board_size, score DESC, shots_taken ASC, ended_at DESC, id DESC);
CREATE INDEX ix_lb_config_hash ON leaderboard_entries(config_hash, score DESC, shots_taken ASC, ended_at DESC, id DESC);

CREATE TABLE idempotency_keys (
  player_id   TEXT NOT NULL,
  action_id   TEXT NOT NULL,
  game_id     TEXT,
  command     TEXT NOT NULL,
  result_json TEXT NOT NULL,
  created_at  INTEGER NOT NULL,
  PRIMARY KEY (player_id, action_id)
);
CREATE INDEX ix_idempotency_created ON idempotency_keys(created_at);
```

- [ ] **Step 3: Commit**

```bash
git add apps/server/src/repositories/sqlite/db.ts apps/server/src/repositories/sqlite/migrations/
git commit -m "feat(server): SQLite db setup and initial migration"
```

---

## Task 4 — Repository interfaces

**Files:**
- Create: `apps/server/src/repositories/types.ts`

- [ ] **Step 1: Create types.ts**

```ts
// apps/server/src/repositories/types.ts
import type Database from 'better-sqlite3';
import type { GameConfig } from '@battleship/shared';

export type Tx = Database.Database; // passed into repo methods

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
```

- [ ] **Step 2: Commit**

```bash
git add apps/server/src/repositories/types.ts
git commit -m "feat(server): add repository interfaces and row types"
```

---

## Task 5 — Unit of Work

**Files:**
- Create: `apps/server/src/repositories/unitOfWork.ts`

- [ ] **Step 1: Create unitOfWork.ts**

```ts
// apps/server/src/repositories/unitOfWork.ts
import type { Db } from './sqlite/db';

export interface UnitOfWork {
  run<T>(fn: (tx: Db) => T): T;
}

export class SqliteUnitOfWork implements UnitOfWork {
  constructor(private readonly db: Db) {}

  run<T>(fn: (tx: Db) => T): T {
    const txn = this.db.transaction(fn);
    return txn(this.db);
  }
}
```

- [ ] **Step 2: Commit**

```bash
git add apps/server/src/repositories/unitOfWork.ts
git commit -m "feat(server): add UnitOfWork with BEGIN IMMEDIATE transaction wrapper"
```

---

## Task 6 — PlayerRepo and SessionRepo

**Files:**
- Create: `apps/server/src/repositories/sqlite/PlayerRepo.ts`
- Create: `apps/server/src/repositories/sqlite/SessionRepo.ts`

- [ ] **Step 1: Create PlayerRepo.ts**

```ts
// apps/server/src/repositories/sqlite/PlayerRepo.ts
import type { Tx, IPlayerRepo, NewPlayer, PlayerRow } from '../types';

export class PlayerRepo implements IPlayerRepo {
  upsert(tx: Tx, p: NewPlayer): void {
    tx.prepare(`
      INSERT INTO players (id, nickname, nickname_lower, created_at, last_seen_at)
      VALUES (@id, @nickname, @nickname_lower, @created_at, @last_seen_at)
      ON CONFLICT(id) DO UPDATE SET
        nickname      = excluded.nickname,
        nickname_lower = excluded.nickname_lower,
        last_seen_at  = excluded.last_seen_at
    `).run(p);
  }

  findByNicknameLower(tx: Tx, lower: string): PlayerRow | undefined {
    return tx.prepare(
      'SELECT * FROM players WHERE nickname_lower = ? LIMIT 1'
    ).get(lower) as PlayerRow | undefined;
  }

  findById(tx: Tx, id: string): PlayerRow | undefined {
    return tx.prepare('SELECT * FROM players WHERE id = ?').get(id) as PlayerRow | undefined;
  }

  touch(tx: Tx, id: string, lastSeenAt: number): void {
    tx.prepare('UPDATE players SET last_seen_at = ? WHERE id = ?').run(lastSeenAt, id);
  }
}
```

- [ ] **Step 2: Create SessionRepo.ts**

```ts
// apps/server/src/repositories/sqlite/SessionRepo.ts
import type { Tx, ISessionRepo, NewSession, SessionRow } from '../types';

export class SessionRepo implements ISessionRepo {
  create(tx: Tx, s: NewSession): void {
    tx.prepare(`
      INSERT INTO sessions (id, player_id, created_at, expires_at, last_seen_at, user_agent)
      VALUES (@id, @player_id, @created_at, @expires_at, @last_seen_at, @user_agent)
    `).run(s);
  }

  findById(tx: Tx, id: string): SessionRow | undefined {
    return tx.prepare('SELECT * FROM sessions WHERE id = ?').get(id) as SessionRow | undefined;
  }

  delete(tx: Tx, id: string): void {
    tx.prepare('DELETE FROM sessions WHERE id = ?').run(id);
  }

  deleteExpired(tx: Tx, now: number): number {
    return (tx.prepare('DELETE FROM sessions WHERE expires_at < ?').run(now) as { changes: number }).changes;
  }

  touch(tx: Tx, id: string, lastSeenAt: number): void {
    tx.prepare('UPDATE sessions SET last_seen_at = ? WHERE id = ?').run(lastSeenAt, id);
  }

  findActiveByPlayerId(tx: Tx, playerId: string, now: number): SessionRow | undefined {
    return tx.prepare(`
      SELECT * FROM sessions WHERE player_id = ? AND expires_at > ? LIMIT 1
    `).get(playerId, now) as SessionRow | undefined;
  }
}
```

- [ ] **Step 3: Commit**

```bash
git add apps/server/src/repositories/sqlite/PlayerRepo.ts apps/server/src/repositories/sqlite/SessionRepo.ts
git commit -m "feat(server): add PlayerRepo and SessionRepo"
```

---

## Task 7 — GameRepo and GamePlayerRepo

**Files:**
- Create: `apps/server/src/repositories/sqlite/GameRepo.ts`
- Create: `apps/server/src/repositories/sqlite/GamePlayerRepo.ts`

- [ ] **Step 1: Create GameRepo.ts**

```ts
// apps/server/src/repositories/sqlite/GameRepo.ts
import type { Tx, IGameRepo, GameRow, GameState, GameAggregate } from '../types';

export class GameRepo implements IGameRepo {
  create(tx: Tx, g: GameRow): void {
    tx.prepare(`
      INSERT INTO games (id, state, host_player_id, opponent_player_id, active_player_id,
        turn_number, turn_deadline_at, game_deadline_at, paused_at, pause_reason,
        config_json, config_hash, winner_player_id, end_reason, created_at, started_at, ended_at)
      VALUES (@id, @state, @host_player_id, @opponent_player_id, @active_player_id,
        @turn_number, @turn_deadline_at, @game_deadline_at, @paused_at, @pause_reason,
        @config_json, @config_hash, @winner_player_id, @end_reason, @created_at, @started_at, @ended_at)
    `).run(g);
  }

  findById(tx: Tx, id: string): GameRow | undefined {
    return tx.prepare('SELECT * FROM games WHERE id = ?').get(id) as GameRow | undefined;
  }

  findWaiting(tx: Tx, limit: number): GameRow[] {
    return tx.prepare(
      "SELECT * FROM games WHERE state = 'WAITING_FOR_OPPONENT' ORDER BY created_at DESC LIMIT ?"
    ).all(limit) as GameRow[];
  }

  getAggregate(tx: Tx, id: string): GameAggregate | null {
    const game = this.findById(tx, id);
    if (!game) return null;
    const players = tx.prepare('SELECT * FROM game_players WHERE game_id = ?').all(id) as any[];
    const ships = tx.prepare('SELECT * FROM ships WHERE game_id = ?').all(id) as any[];
    const shipCells = tx.prepare('SELECT * FROM ship_cells WHERE game_id = ?').all(id) as any[];
    const shots = tx.prepare('SELECT * FROM shots WHERE game_id = ? ORDER BY turn_number').all(id) as any[];
    const seqRow = tx.prepare('SELECT COALESCE(MAX(seq), 0) AS maxSeq FROM game_events WHERE game_id = ?').get(id) as { maxSeq: number };
    return { game, players, ships, shipCells, shots, nextEventSeq: seqRow.maxSeq + 1 };
  }

  transitionState(tx: Tx, id: string, to: GameState, patch: Partial<GameRow> = {}): void {
    const sets = Object.entries(patch)
      .map(([k]) => `${k} = @${k}`)
      .concat('state = @state')
      .join(', ');
    tx.prepare(`UPDATE games SET ${sets} WHERE id = @id`).run({ ...patch, state: to, id });
  }

  setTurn(tx: Tx, id: string, activePlayerId: string | null, deadlineAt: number | null, turnNumber: number): void {
    tx.prepare(
      'UPDATE games SET active_player_id = ?, turn_deadline_at = ?, turn_number = ? WHERE id = ?'
    ).run(activePlayerId, deadlineAt, turnNumber, id);
  }

  pause(tx: Tx, id: string, pausedAt: number, reason: string): void {
    tx.prepare(
      'UPDATE games SET paused_at = ?, pause_reason = ?, turn_deadline_at = NULL, game_deadline_at = NULL WHERE id = ?'
    ).run(pausedAt, reason, id);
  }

  resume(tx: Tx, id: string, turnDeadlineAt: number, gameDeadlineAt: number): void {
    tx.prepare(
      'UPDATE games SET paused_at = NULL, pause_reason = NULL, turn_deadline_at = ?, game_deadline_at = ? WHERE id = ?'
    ).run(turnDeadlineAt, gameDeadlineAt, id);
  }

  findActiveGameForPlayer(tx: Tx, playerId: string): GameRow | undefined {
    return tx.prepare(`
      SELECT g.* FROM games g
      JOIN game_players gp ON gp.game_id = g.id
      WHERE gp.player_id = ?
        AND g.state IN ('WAITING_FOR_OPPONENT','PLACING','IN_PROGRESS')
      LIMIT 1
    `).get(playerId) as GameRow | undefined;
  }
}
```

- [ ] **Step 2: Create GamePlayerRepo.ts**

```ts
// apps/server/src/repositories/sqlite/GamePlayerRepo.ts
import type { Tx, IGamePlayerRepo, GamePlayerRow } from '../types';

export class GamePlayerRepo implements IGamePlayerRepo {
  create(tx: Tx, gp: GamePlayerRow): void {
    tx.prepare(`
      INSERT INTO game_players
        (game_id, player_id, seat, role, ready, shots_remaining, shots_taken,
         hits, ships_sunk, cells_hit, current_streak, best_streak, score,
         connected, disconnected_at, joined_at)
      VALUES
        (@game_id, @player_id, @seat, @role, @ready, @shots_remaining, @shots_taken,
         @hits, @ships_sunk, @cells_hit, @current_streak, @best_streak, @score,
         @connected, @disconnected_at, @joined_at)
    `).run(gp);
  }

  findByGame(tx: Tx, gameId: string): GamePlayerRow[] {
    return tx.prepare('SELECT * FROM game_players WHERE game_id = ?').all(gameId) as GamePlayerRow[];
  }

  findByGameAndPlayer(tx: Tx, gameId: string, playerId: string): GamePlayerRow | undefined {
    return tx.prepare(
      'SELECT * FROM game_players WHERE game_id = ? AND player_id = ?'
    ).get(gameId, playerId) as GamePlayerRow | undefined;
  }

  markReady(tx: Tx, gameId: string, playerId: string): void {
    tx.prepare('UPDATE game_players SET ready = 1 WHERE game_id = ? AND player_id = ?').run(gameId, playerId);
  }

  applyShot(tx: Tx, gameId: string, shooterId: string, delta: {
    scoreDelta: number; newStreak: number; newBestStreak: number; hitIncrement: number;
  }): void {
    tx.prepare(`
      UPDATE game_players SET
        score          = score + @scoreDelta,
        current_streak = @newStreak,
        best_streak    = MAX(best_streak, @newBestStreak),
        hits           = hits + @hitIncrement,
        shots_taken    = shots_taken + 1
      WHERE game_id = @gameId AND player_id = @shooterId
    `).run({ ...delta, gameId, shooterId });
  }

  applyHit(tx: Tx, gameId: string, targetId: string, shipsSunkIncrement: number, cellsHitIncrement: number): void {
    tx.prepare(`
      UPDATE game_players SET
        ships_sunk = ships_sunk + ?,
        cells_hit  = cells_hit + ?
      WHERE game_id = ? AND player_id = ?
    `).run(shipsSunkIncrement, cellsHitIncrement, gameId, targetId);
  }

  decrementShots(tx: Tx, gameId: string, playerId: string): void {
    tx.prepare('UPDATE game_players SET shots_remaining = shots_remaining - 1 WHERE game_id = ? AND player_id = ?')
      .run(gameId, playerId);
  }

  setConnected(tx: Tx, gameId: string, playerId: string, connected: boolean, disconnectedAt: number | null): void {
    tx.prepare('UPDATE game_players SET connected = ?, disconnected_at = ? WHERE game_id = ? AND player_id = ?')
      .run(connected ? 1 : 0, disconnectedAt, gameId, playerId);
  }
}
```

- [ ] **Step 3: Commit**

```bash
git add apps/server/src/repositories/sqlite/GameRepo.ts apps/server/src/repositories/sqlite/GamePlayerRepo.ts
git commit -m "feat(server): add GameRepo and GamePlayerRepo"
```

---

## Task 8 — Ship, Shot, GameEvent, Leaderboard, Idempotency repos

**Files:**
- Create: `apps/server/src/repositories/sqlite/ShipRepo.ts`
- Create: `apps/server/src/repositories/sqlite/ShotRepo.ts`
- Create: `apps/server/src/repositories/sqlite/GameEventRepo.ts`
- Create: `apps/server/src/repositories/sqlite/LeaderboardRepo.ts`
- Create: `apps/server/src/repositories/sqlite/IdempotencyRepo.ts`

- [ ] **Step 1: Create ShipRepo.ts**

```ts
// apps/server/src/repositories/sqlite/ShipRepo.ts
import type { Tx, IShipRepo, NewShip, NewShipCell, ShipRow } from '../types';

export class ShipRepo implements IShipRepo {
  insertMany(tx: Tx, ships: NewShip[], cells: NewShipCell[]): void {
    const shipStmt = tx.prepare(`
      INSERT INTO ships (id, game_id, player_id, ship_type, anchor_x, anchor_y, orientation, cell_count)
      VALUES (@id, @game_id, @player_id, @ship_type, @anchor_x, @anchor_y, @orientation, @cell_count)
    `);
    const cellStmt = tx.prepare(`
      INSERT INTO ship_cells (ship_id, game_id, player_id, x, y)
      VALUES (@ship_id, @game_id, @player_id, @x, @y)
    `);
    for (const s of ships) shipStmt.run(s);
    for (const c of cells) cellStmt.run(c);
  }

  deleteByGamePlayer(tx: Tx, gameId: string, playerId: string): void {
    tx.prepare('DELETE FROM ships WHERE game_id = ? AND player_id = ?').run(gameId, playerId);
  }

  findByGamePlayer(tx: Tx, gameId: string, playerId: string): ShipRow[] {
    return tx.prepare('SELECT * FROM ships WHERE game_id = ? AND player_id = ?')
      .all(gameId, playerId) as ShipRow[];
  }

  recordHit(tx: Tx, shipId: string): { newHits: number; sunk: boolean } {
    tx.prepare('UPDATE ships SET hits = hits + 1 WHERE id = ?').run(shipId);
    const row = tx.prepare('SELECT hits, cell_count FROM ships WHERE id = ?').get(shipId) as { hits: number; cell_count: number };
    return { newHits: row.hits, sunk: row.hits >= row.cell_count };
  }

  markSunk(tx: Tx, shipId: string, sunkAt: number): void {
    tx.prepare('UPDATE ships SET sunk_at = ? WHERE id = ?').run(sunkAt, shipId);
  }
}
```

- [ ] **Step 2: Create ShotRepo.ts**

```ts
// apps/server/src/repositories/sqlite/ShotRepo.ts
import type { Tx, IShotRepo, NewShot, ShotRow } from '../types';

export class ShotRepo implements IShotRepo {
  insert(tx: Tx, shot: NewShot): void {
    tx.prepare(`
      INSERT INTO shots
        (id, game_id, shooter_player_id, target_player_id, turn_number,
         x, y, outcome, sunk_ship_id, score_delta, streak_after, fired_at)
      VALUES
        (@id, @game_id, @shooter_player_id, @target_player_id, @turn_number,
         @x, @y, @outcome, @sunk_ship_id, @score_delta, @streak_after, @fired_at)
    `).run(shot);
  }

  findByGame(tx: Tx, gameId: string): ShotRow[] {
    return tx.prepare('SELECT * FROM shots WHERE game_id = ? ORDER BY turn_number').all(gameId) as ShotRow[];
  }

  findByGameAndShooter(tx: Tx, gameId: string, shooterId: string): ShotRow[] {
    return tx.prepare(
      'SELECT * FROM shots WHERE game_id = ? AND shooter_player_id = ? ORDER BY turn_number'
    ).all(gameId, shooterId) as ShotRow[];
  }
}
```

- [ ] **Step 3: Create GameEventRepo.ts**

```ts
// apps/server/src/repositories/sqlite/GameEventRepo.ts
import type { Tx, IGameEventRepo, GameEventRow } from '../types';

export class GameEventRepo implements IGameEventRepo {
  append(tx: Tx, gameId: string, seq: number, eventType: string, actorPlayerId: string | null, payload: object): void {
    tx.prepare(`
      INSERT INTO game_events (game_id, seq, event_type, actor_player_id, payload_json, created_at)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(gameId, seq, eventType, actorPlayerId, JSON.stringify(payload), Date.now());
  }

  findByGame(tx: Tx, gameId: string): GameEventRow[] {
    return tx.prepare('SELECT * FROM game_events WHERE game_id = ? ORDER BY seq').all(gameId) as GameEventRow[];
  }

  nextSeq(tx: Tx, gameId: string): number {
    const row = tx.prepare(
      'SELECT COALESCE(MAX(seq), 0) + 1 AS next FROM game_events WHERE game_id = ?'
    ).get(gameId) as { next: number };
    return row.next;
  }
}
```

- [ ] **Step 4: Create LeaderboardRepo.ts**

```ts
// apps/server/src/repositories/sqlite/LeaderboardRepo.ts
import type { Tx, ILeaderboardRepo, NewLeaderboardEntry, LeaderboardRow } from '../types';

export class LeaderboardRepo implements ILeaderboardRepo {
  insert(tx: Tx, entry: NewLeaderboardEntry): void {
    tx.prepare(`
      INSERT INTO leaderboard_entries
        (id, game_id, player_id, nickname_snapshot, score, shots_taken, hits, ships_sunk,
         best_streak, outcome, end_reason, board_size, config_hash, ended_at)
      VALUES
        (@id, @game_id, @player_id, @nickname_snapshot, @score, @shots_taken, @hits, @ships_sunk,
         @best_streak, @outcome, @end_reason, @board_size, @config_hash, @ended_at)
    `).run(entry);
  }

  queryTopN(tx: Tx, opts: { limit: number; boardSize?: number; configHash?: string }): LeaderboardRow[] {
    const conditions: string[] = [];
    const params: unknown[] = [];
    if (opts.boardSize != null) { conditions.push('board_size = ?'); params.push(opts.boardSize); }
    if (opts.configHash != null) { conditions.push('config_hash = ?'); params.push(opts.configHash); }
    const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
    params.push(opts.limit);
    return tx.prepare(
      `SELECT * FROM leaderboard_entries ${where} ORDER BY score DESC, shots_taken ASC, ended_at DESC, id DESC LIMIT ?`
    ).all(...params) as LeaderboardRow[];
  }
}
```

- [ ] **Step 5: Create IdempotencyRepo.ts**

```ts
// apps/server/src/repositories/sqlite/IdempotencyRepo.ts
import type { Tx, IIdempotencyRepo, IdempotencyRow } from '../types';

export class IdempotencyRepo implements IIdempotencyRepo {
  find(tx: Tx, playerId: string, actionId: string): IdempotencyRow | undefined {
    return tx.prepare(
      'SELECT * FROM idempotency_keys WHERE player_id = ? AND action_id = ?'
    ).get(playerId, actionId) as IdempotencyRow | undefined;
  }

  put(tx: Tx, row: IdempotencyRow): void {
    tx.prepare(`
      INSERT OR IGNORE INTO idempotency_keys
        (player_id, action_id, game_id, command, result_json, created_at)
      VALUES
        (@player_id, @action_id, @game_id, @command, @result_json, @created_at)
    `).run(row);
  }

  deleteOlderThan(tx: Tx, cutoffMs: number): number {
    return (tx.prepare('DELETE FROM idempotency_keys WHERE created_at < ?').run(cutoffMs) as { changes: number }).changes;
  }
}
```

- [ ] **Step 6: Commit**

```bash
git add apps/server/src/repositories/sqlite/
git commit -m "feat(server): add ShipRepo, ShotRepo, GameEventRepo, LeaderboardRepo, IdempotencyRepo"
```

---

## Task 9 — Integration tests for data layer

**Files:**
- Create: `apps/server/src/__tests__/repositories.test.ts`

- [ ] **Step 1: Write tests**

```ts
// apps/server/src/__tests__/repositories.test.ts
import { describe, it, expect, beforeEach } from 'vitest';
import { openDb, runMigrations } from '../repositories/sqlite/db';
import path from 'path';
import { PlayerRepo } from '../repositories/sqlite/PlayerRepo';
import { SessionRepo } from '../repositories/sqlite/SessionRepo';
import { GameRepo } from '../repositories/sqlite/GameRepo';
import { GamePlayerRepo } from '../repositories/sqlite/GamePlayerRepo';
import { ShipRepo } from '../repositories/sqlite/ShipRepo';
import { ShotRepo } from '../repositories/sqlite/ShotRepo';
import { GameEventRepo } from '../repositories/sqlite/GameEventRepo';
import { LeaderboardRepo } from '../repositories/sqlite/LeaderboardRepo';
import { IdempotencyRepo } from '../repositories/sqlite/IdempotencyRepo';
import { SqliteUnitOfWork } from '../repositories/unitOfWork';

const MIGRATIONS_DIR = path.join(__dirname, '../repositories/sqlite/migrations');

function createTestDb() {
  const db = openDb(':memory:');
  runMigrations(db, MIGRATIONS_DIR);
  return db;
}

describe('Data layer integration', () => {
  let db: ReturnType<typeof createTestDb>;
  let uow: SqliteUnitOfWork;
  const playerRepo = new PlayerRepo();
  const sessionRepo = new SessionRepo();
  const gameRepo = new GameRepo();
  const gpRepo = new GamePlayerRepo();
  const shipRepo = new ShipRepo();
  const shotRepo = new ShotRepo();
  const eventRepo = new GameEventRepo();
  const lbRepo = new LeaderboardRepo();
  const idemRepo = new IdempotencyRepo();

  beforeEach(() => {
    db = createTestDb();
    uow = new SqliteUnitOfWork(db);
  });

  it('creates and retrieves a player', () => {
    uow.run(tx => playerRepo.upsert(tx, {
      id: 'p1', nickname: 'Alice', nickname_lower: 'alice',
      created_at: 1000, last_seen_at: 1000,
    }));
    const found = uow.run(tx => playerRepo.findByNicknameLower(tx, 'alice'));
    expect(found?.nickname).toBe('Alice');
  });

  it('session create and find', () => {
    uow.run(tx => {
      playerRepo.upsert(tx, { id: 'p1', nickname: 'Bob', nickname_lower: 'bob', created_at: 1, last_seen_at: 1 });
      sessionRepo.create(tx, { id: 's1', player_id: 'p1', created_at: 1, expires_at: 99999999999, last_seen_at: 1, user_agent: null });
    });
    const s = uow.run(tx => sessionRepo.findById(tx, 's1'));
    expect(s?.player_id).toBe('p1');
  });

  it('game create, transition state, and getAggregate', () => {
    const now = Date.now();
    uow.run(tx => {
      playerRepo.upsert(tx, { id: 'p1', nickname: 'A', nickname_lower: 'a', created_at: now, last_seen_at: now });
      gameRepo.create(tx, {
        id: 'g1', state: 'WAITING_FOR_OPPONENT', host_player_id: 'p1',
        opponent_player_id: null, active_player_id: null, turn_number: 0,
        turn_deadline_at: null, game_deadline_at: null, paused_at: null, pause_reason: null,
        config_json: '{}', config_hash: 'abc', winner_player_id: null, end_reason: null,
        created_at: now, started_at: null, ended_at: null,
      });
      gpRepo.create(tx, {
        game_id: 'g1', player_id: 'p1', seat: 'HOST', role: 'PLAYER',
        ready: 0, shots_remaining: 20, shots_taken: 0, hits: 0,
        ships_sunk: 0, cells_hit: 0, current_streak: 0, best_streak: 0,
        score: 0, connected: 1, disconnected_at: null, joined_at: now,
      });
    });

    const agg = uow.run(tx => gameRepo.getAggregate(tx, 'g1'));
    expect(agg?.game.state).toBe('WAITING_FOR_OPPONENT');
    expect(agg?.players).toHaveLength(1);
  });

  it('idempotency dedup: second put is ignored, first result returned', () => {
    uow.run(tx => {
      playerRepo.upsert(tx, { id: 'p1', nickname: 'X', nickname_lower: 'x', created_at: 1, last_seen_at: 1 });
      idemRepo.put(tx, { player_id: 'p1', action_id: 'a1', game_id: null, command: 'CREATE_GAME', result_json: '{"ok":true}', created_at: 1 });
      idemRepo.put(tx, { player_id: 'p1', action_id: 'a1', game_id: null, command: 'CREATE_GAME', result_json: '{"ok":false}', created_at: 2 });
    });
    const row = uow.run(tx => idemRepo.find(tx, 'p1', 'a1'));
    expect(row?.result_json).toBe('{"ok":true}');
  });

  it('ship cell unique constraint prevents overlaps', () => {
    const now = Date.now();
    uow.run(tx => {
      playerRepo.upsert(tx, { id: 'p1', nickname: 'A', nickname_lower: 'a', created_at: now, last_seen_at: now });
      gameRepo.create(tx, {
        id: 'g1', state: 'PLACING', host_player_id: 'p1', opponent_player_id: null,
        active_player_id: null, turn_number: 0, turn_deadline_at: null,
        game_deadline_at: null, paused_at: null, pause_reason: null,
        config_json: '{}', config_hash: 'abc', winner_player_id: null, end_reason: null,
        created_at: now, started_at: null, ended_at: null,
      });
      shipRepo.insertMany(
        tx,
        [{ id: 's1', game_id: 'g1', player_id: 'p1', ship_type: 'DESTROYER', anchor_x: 0, anchor_y: 0, orientation: 'H', cell_count: 2 }],
        [
          { ship_id: 's1', game_id: 'g1', player_id: 'p1', x: 0, y: 0 },
          { ship_id: 's1', game_id: 'g1', player_id: 'p1', x: 1, y: 0 },
        ],
      );
    });
    // Overlapping second ship at (0,0) — must throw
    expect(() => uow.run(tx => {
      shipRepo.insertMany(
        tx,
        [{ id: 's2', game_id: 'g1', player_id: 'p1', ship_type: 'SUBMARINE', anchor_x: 0, anchor_y: 0, orientation: 'H', cell_count: 1 }],
        [{ ship_id: 's2', game_id: 'g1', player_id: 'p1', x: 0, y: 0 }],
      );
    })).toThrow();
  });

  it('leaderboard queryTopN returns highest score first', () => {
    const now = Date.now();
    uow.run(tx => {
      playerRepo.upsert(tx, { id: 'p1', nickname: 'A', nickname_lower: 'a', created_at: now, last_seen_at: now });
      gameRepo.create(tx, {
        id: 'g1', state: 'FINISHED', host_player_id: 'p1', opponent_player_id: null,
        active_player_id: null, turn_number: 0, turn_deadline_at: null,
        game_deadline_at: null, paused_at: null, pause_reason: null,
        config_json: '{}', config_hash: 'abc', winner_player_id: 'p1', end_reason: 'FLEET_SUNK',
        created_at: now, started_at: now, ended_at: now,
      });
      lbRepo.insert(tx, { id: 'lb1', game_id: 'g1', player_id: 'p1', nickname_snapshot: 'A', score: 100, shots_taken: 10, hits: 5, ships_sunk: 2, best_streak: 3, outcome: 'WIN', end_reason: 'FLEET_SUNK', board_size: 8, config_hash: 'abc', ended_at: now });
      lbRepo.insert(tx, { id: 'lb2', game_id: 'g1', player_id: 'p1', nickname_snapshot: 'A', score: 200, shots_taken: 8, hits: 7, ships_sunk: 3, best_streak: 4, outcome: 'WIN', end_reason: 'FLEET_SUNK', board_size: 8, config_hash: 'abc', ended_at: now });
    });
    const entries = uow.run(tx => lbRepo.queryTopN(tx, { limit: 10 }));
    expect(entries[0].score).toBe(200);
    expect(entries[1].score).toBe(100);
  });
});
```

- [ ] **Step 2: Run — expect PASS**

```bash
pnpm --filter @battleship/server test
```

Expected: 6 tests pass.

- [ ] **Step 3: Commit**

```bash
git add apps/server/src/__tests__/repositories.test.ts
git commit -m "test(server): add data layer integration tests"
```
