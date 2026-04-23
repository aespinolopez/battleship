# Battleship — Data Model (SQLite)

Companion to `spec.md`. This document defines every persistent table, its
columns, indexes, and the reasoning behind each design choice. A small amount
of runtime (non-persistent) state is also described because it clarifies what
is *not* in the database.

## 1. Principles

1. **Server is authoritative (NFR-3.1).** The database holds enough state to
   rehydrate any active game after a server restart (NFR-3.2). Clients are
   never trusted to resubmit game state.
2. **Single writer, transactional transitions (NFR-3.3).** SQLite is opened in
   WAL mode with `synchronous=NORMAL`; every state transition is a single
   `BEGIN IMMEDIATE` transaction. The game runtime is sharded by `gameId` in
   memory but writes serialize through the DB for durability.
3. **Repository interface (NFR-2.2).** All SQL is confined to `repositories/`;
   the game engine talks to repository interfaces, never to the driver. A
   future swap to Postgres is a contained change.
4. **Append-only event log (NFR-8.3).** Every accepted action is written to
   `game_events` in addition to updating the aggregate tables. The current
   state of a game is materialized, but the event log is the ground truth and
   lets us replay for audits, tests, and the "review game" feature later.
5. **Hidden information stays hidden.** Ship positions live in the `ships` and
   `ship_cells` tables and are only joined into outgoing payloads after a sink
   or game end (NFR-4.1). No denormalized "visible to opponent" column — the
   server computes visibility per recipient.
6. **IDs.** All primary keys are `TEXT` holding ULIDs (lexicographically
   sortable, URL-safe, 26 chars). SQLite stores them as TEXT with `COLLATE
   BINARY` for deterministic ordering.
7. **Timestamps.** All `*_at` columns are `INTEGER` storing Unix epoch
   milliseconds. The server clock is the single source; clients never write
   timestamps.

## 2. Entity-Relationship Overview

```
players  (ephemeral identity)
   │
   │ 1──N
   ▼
game_players  ─────N──1─────  games
                                  │
                                  │ 1──N
                                  ├─────▶ ships ──1──N─▶ ship_cells
                                  │
                                  │ 1──N
                                  ├─────▶ shots
                                  │
                                  │ 1──N
                                  └─────▶ game_events  (append-only)

leaderboard_entries  (denormalized snapshot, one per finished game-player)
idempotency_keys     (dedup table, FR-10.1)
sessions             (sessionId → playerId, survives refresh)
migrations           (standard schema-version bookkeeping)
```

## 3. Tables

### 3.1 `players`

Ephemeral identity row. In v1 a player is just a nickname + the session that
claimed it. Kept in a table (not only in memory) so that reconnection and the
leaderboard have a stable `player_id` to point at. When the `AccountIdentity`
provider lands, this table grows optional `account_id` / `email` columns
without schema churn for anything else.

```sql
CREATE TABLE players (
  id              TEXT PRIMARY KEY,                  -- ULID
  nickname        TEXT NOT NULL,
  nickname_lower  TEXT NOT NULL,                     -- case-folded for lookup
  created_at      INTEGER NOT NULL,
  last_seen_at    INTEGER NOT NULL
);

CREATE INDEX ix_players_nickname_lower ON players(nickname_lower);   -- lookup, NOT unique
CREATE INDEX ix_players_last_seen ON players(last_seen_at);
```

Notes.
- **Not** a hard unique index (deliberate, FR-1.1): uniqueness is "among
  currently connected users", which is a live-session concept the DB can't
  express. The identity service enforces it on `POST /api/session` inside a
  `BEGIN IMMEDIATE` transaction: SELECT for the same `nickname_lower`; if a
  matching row has a live session, return `NICKNAME_TAKEN`; otherwise
  overwrite that row (or insert if none) and claim the name. Stale rows are
  swept periodically but are no longer on the critical path for name reuse.
- Leaderboard rows carry a snapshot of the nickname so a later sweep does
  not blank out historical entries.
- No PII columns in v1.

### 3.2 `sessions`

Binds a `session_id` (cookie or localStorage token) to a `player_id` so that a
refresh rejoins the same seat (FR-1.2, FR-1.3).

```sql
CREATE TABLE sessions (
  id           TEXT PRIMARY KEY,                     -- sessionId (opaque, 32B random)
  player_id    TEXT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  created_at   INTEGER NOT NULL,
  expires_at   INTEGER NOT NULL,
  last_seen_at INTEGER NOT NULL,
  user_agent   TEXT                                  -- truncated, for diagnostics
);

CREATE INDEX ix_sessions_player ON sessions(player_id);
CREATE INDEX ix_sessions_expires ON sessions(expires_at);
```

### 3.3 `games`

One row per game. The `state` column is the high-level state-machine phase
(see `design-patterns.md` §State Machine). Configuration is stored as JSON in
`config_json` because it's read as a whole and never filtered on — keeping it
one column avoids 10 narrow columns and plays well with versioning.

```sql
CREATE TABLE games (
  id                   TEXT PRIMARY KEY,             -- ULID, appears in /game/:gameId
  state                TEXT NOT NULL,                -- 'WAITING_FOR_OPPONENT' | 'PLACING' | 'IN_PROGRESS' | 'FINISHED' | 'ABANDONED'
  host_player_id       TEXT NOT NULL REFERENCES players(id),
  opponent_player_id   TEXT     REFERENCES players(id),
  active_player_id     TEXT     REFERENCES players(id),  -- whose turn it is; NULL outside IN_PROGRESS
  turn_number          INTEGER NOT NULL DEFAULT 0,
  turn_deadline_at     INTEGER,                      -- epoch ms; NULL when no live turn or paused
  game_deadline_at     INTEGER,                      -- epoch ms; overall FR-3.6 limit; NULL until IN_PROGRESS or while paused
  paused_at            INTEGER,                      -- epoch ms; non-NULL iff state is paused (FR-8.1)
  pause_reason         TEXT,                         -- e.g. 'OPPONENT_DISCONNECTED'; NULL unless paused
  config_json          TEXT NOT NULL,                -- see §4.1
  config_hash          TEXT NOT NULL,                -- sha256 hex of normalized config_json, used by leaderboard filter
  winner_player_id     TEXT     REFERENCES players(id),
  end_reason           TEXT,                         -- 'FLEET_SUNK' | 'SHOTS_EXHAUSTED' | 'TIME_LIMIT' | 'FORFEIT' | 'FORFEIT_PLACING' | 'DOUBLE_FORFEIT' | 'DRAW' | 'HOST_CANCELLED' | 'ABANDONED_WAITING'
  created_at           INTEGER NOT NULL,
  started_at           INTEGER,                      -- when state first became IN_PROGRESS
  ended_at             INTEGER,
  CHECK (state IN ('WAITING_FOR_OPPONENT','PLACING','IN_PROGRESS','FINISHED','ABANDONED')),
  CHECK ((paused_at IS NULL) = (pause_reason IS NULL))
);

CREATE INDEX ix_games_state_created ON games(state, created_at);   -- lobby query
CREATE INDEX ix_games_host ON games(host_player_id);
CREATE INDEX ix_games_opponent ON games(opponent_player_id);
CREATE INDEX ix_games_config_hash ON games(config_hash);
CREATE INDEX ix_games_paused ON games(paused_at) WHERE paused_at IS NOT NULL;
```

Notes.
- The lobby query is `WHERE state='WAITING_FOR_OPPONENT' ORDER BY created_at DESC`
  and the composite index above satisfies NFR-1.2.
- `turn_deadline_at` and `game_deadline_at` are both persisted and tracked by
  in-memory timers. On restart the engine reads these columns to re-arm. If
  a deadline is in the past it fires immediately: turn deadline → auto-miss
  (FR-5.5); game deadline → end-of-game via tiebreaker (FR-5.6).
- **Pause model (FR-3.6, FR-8.1).** On pause: set `paused_at = now`,
  `pause_reason`, and set both `turn_deadline_at` and `game_deadline_at`
  to NULL after stashing their remaining durations in an in-memory
  `GameRuntime` slot. (We write the remaining durations to disk too, as
  derived fields on `game_events.PLAYER_DISCONNECTED` payload, so a
  restart can reconstruct them.) On resume: deadlines are recomputed as
  `now + remaining_ms`, `paused_at` / `pause_reason` cleared.
- `config_hash` is computed by canonical-JSON-serializing a subset of
  config (board size + fleet composition + max-shots-per-player) and
  hashing it. This is the key the leaderboard filters by (FR-7.2).
  **Hash versioning (S27):** the hash includes a version prefix so that
  a future algorithm change produces a distinct bucket rather than
  silently merging new and old games:
  `configHash = sha256('v1:' + canonicalJson(subset))`.
  When the algorithm changes, bump the prefix to `'v2:'`.

### 3.4 `game_players`

Join table so we can attach per-seat state (placement readiness, shots
remaining, score, disconnect status) without stuffing it all into `games`.
Two rows per game in v1; the design does not assume exactly two so spectator
rows can be added later with a different `role`.

```sql
CREATE TABLE game_players (
  game_id            TEXT NOT NULL REFERENCES games(id) ON DELETE CASCADE,
  player_id          TEXT NOT NULL REFERENCES players(id),
  seat               TEXT NOT NULL,                  -- 'HOST' | 'OPPONENT' for role='PLAYER'; any string for 'SPECTATOR'
  role               TEXT NOT NULL DEFAULT 'PLAYER', -- 'PLAYER' | 'SPECTATOR'
  ready              INTEGER NOT NULL DEFAULT 0,     -- 1 when placement confirmed
  shots_remaining    INTEGER NOT NULL,
  shots_taken        INTEGER NOT NULL DEFAULT 0,
  hits               INTEGER NOT NULL DEFAULT 0,
  ships_sunk         INTEGER NOT NULL DEFAULT 0,     -- count of FULLY sunk ships (FR-5.6 tiebreaker)
  cells_hit          INTEGER NOT NULL DEFAULT 0,     -- damage dealt (FR-5.6 tiebreaker)
  current_streak     INTEGER NOT NULL DEFAULT 0,
  best_streak        INTEGER NOT NULL DEFAULT 0,
  score              INTEGER NOT NULL DEFAULT 0,
  connected          INTEGER NOT NULL DEFAULT 1,
  disconnected_at    INTEGER,                        -- ms; used for 60s grace window
  joined_at          INTEGER NOT NULL,
  PRIMARY KEY (game_id, player_id),
  CHECK (role IN ('PLAYER','SPECTATOR'))
);

-- Exactly one HOST and one OPPONENT per game; spectators (future) don't collide.
CREATE UNIQUE INDEX ux_game_players_player_seat
  ON game_players(game_id, seat) WHERE role = 'PLAYER';

CREATE INDEX ix_game_players_player ON game_players(player_id);
CREATE INDEX ix_game_players_disconnected ON game_players(disconnected_at) WHERE disconnected_at IS NOT NULL;
-- Enforces FR-2.7 (one active game per session) in combination with a service-layer check.
CREATE INDEX ix_game_players_player_active ON game_players(player_id, game_id);
```

Notes.
- `ship_cells_sunk` was renamed to the two explicit counters `ships_sunk`
  and `cells_hit` to resolve the FR-5.6 tiebreaker ambiguity. They move in
  the same transaction as `score`.
- The per-player seat uniqueness is a **partial** index on `role='PLAYER'`,
  so the post-v1 spectator role doesn't require a schema change (spec §4).

### 3.5 `ships`

Declarative placement of each ship belonging to a player in a game. A ship is
its type (from the registry) plus an anchor and orientation. The actual cells
are materialized into `ship_cells` so hit resolution is a single indexed
lookup. Keeping both is deliberate: `ships` is the logical unit for "sink"
detection and score; `ship_cells` is the physical index for "did this shot
hit a ship cell?".

```sql
CREATE TABLE ships (
  id            TEXT PRIMARY KEY,                    -- ULID
  game_id       TEXT NOT NULL REFERENCES games(id) ON DELETE CASCADE,
  player_id     TEXT NOT NULL REFERENCES players(id),
  ship_type     TEXT NOT NULL,                       -- 'SUBMARINE' | 'DESTROYER' | 'CRUISER' (keys into registry)
  anchor_x      INTEGER NOT NULL,
  anchor_y      INTEGER NOT NULL,
  orientation   TEXT NOT NULL,                       -- 'H' | 'V'  (length-1 ships use 'H' by convention)
  cell_count    INTEGER NOT NULL,
  hits          INTEGER NOT NULL DEFAULT 0,
  sunk_at       INTEGER,                             -- NULL until sunk; ms
  CHECK (orientation IN ('H','V'))
);

CREATE INDEX ix_ships_game_player ON ships(game_id, player_id);
```

### 3.6 `ship_cells`

One row per occupied cell. Uniqueness of `(game_id, player_id, x, y)` makes
"ship placements don't overlap" a DB-enforced invariant, not just an engine
check. The `hit` flag is flipped on a matching shot.

**Re-submit atomicity (S18).** When a player re-submits their placement (FR-4.5),
the service layer runs a single `DELETE … WHERE game_id=? AND player_id=?` on
both `ships` and `ship_cells` before inserting the new fleet — all within the
same `BEGIN IMMEDIATE` transaction. This prevents the `UNIQUE (game_id, player_id, x, y)`
constraint from firing on re-used cell coordinates and ensures no partial fleet
state is ever visible.

```sql
CREATE TABLE ship_cells (
  ship_id    TEXT NOT NULL REFERENCES ships(id) ON DELETE CASCADE,
  game_id    TEXT NOT NULL REFERENCES games(id) ON DELETE CASCADE,
  player_id  TEXT NOT NULL REFERENCES players(id),
  x          INTEGER NOT NULL,
  y          INTEGER NOT NULL,
  hit        INTEGER NOT NULL DEFAULT 0,             -- 0/1
  PRIMARY KEY (ship_id, x, y),
  UNIQUE (game_id, player_id, x, y)                  -- overlap prevention
);

CREATE INDEX ix_ship_cells_lookup ON ship_cells(game_id, player_id, x, y);
```

### 3.7 `shots`

Every shot ever fired. The unique index on `(game_id, shooter_player_id, x,
y)` enforces "can't fire on the same cell twice" (FR-10.2). The shot row is
the canonical record; `ship_cells.hit` and aggregate counters in
`game_players` are derived and updated in the same transaction.

```sql
CREATE TABLE shots (
  id                  TEXT PRIMARY KEY,              -- ULID
  game_id             TEXT NOT NULL REFERENCES games(id) ON DELETE CASCADE,
  shooter_player_id   TEXT NOT NULL REFERENCES players(id),
  target_player_id    TEXT NOT NULL REFERENCES players(id),
  turn_number         INTEGER NOT NULL,
  x                   INTEGER,                       -- NULL iff outcome='TIMEOUT'
  y                   INTEGER,                       -- NULL iff outcome='TIMEOUT'
  outcome             TEXT NOT NULL,                 -- 'MISS' | 'HIT' | 'SUNK' | 'TIMEOUT'
  sunk_ship_id        TEXT REFERENCES ships(id),     -- set iff outcome='SUNK'
  score_delta         INTEGER NOT NULL,              -- what this shot added/subtracted for shooter
  streak_after        INTEGER NOT NULL,              -- shooter's streak value after this shot
  fired_at            INTEGER NOT NULL,
  CHECK (outcome IN ('MISS','HIT','SUNK','TIMEOUT')),
  CHECK (
    (outcome = 'TIMEOUT' AND x IS NULL AND y IS NULL) OR
    (outcome <> 'TIMEOUT' AND x IS NOT NULL AND y IS NOT NULL)
  ),
  CHECK ((outcome = 'SUNK') = (sunk_ship_id IS NOT NULL))
);

-- Same cell not fired twice (FR-10.2). TIMEOUT rows are excluded since they
-- have NULL coordinates and represent a forfeited turn, not a cell.
CREATE UNIQUE INDEX ux_shots_unique_cell
  ON shots(game_id, shooter_player_id, x, y)
  WHERE outcome <> 'TIMEOUT';

CREATE INDEX ix_shots_game_turn ON shots(game_id, turn_number);
```

Notes.
- TIMEOUT shots carry NULL coordinates (rather than magic numbers), so the
  CHECK constraint and the partial unique index both read cleanly. A TIMEOUT
  still consumes one from `shots_remaining` per FR-5.5 and costs −1 per
  FR-6.1; `score_delta` on a TIMEOUT row is `-1` and `streak_after` is `0`.

### 3.8 `game_events`

Append-only log of everything that happened in a game. The state machine is a
pure `(state, event) → state` reducer (NFR-8.3); this table stores the events
so we can replay any game end-to-end for tests or audits. Nothing on the
live read path depends on this table — it is pure durability and analytics.

```sql
CREATE TABLE game_events (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,   -- monotonic within DB
  game_id       TEXT NOT NULL REFERENCES games(id) ON DELETE CASCADE,
  seq           INTEGER NOT NULL,                    -- monotonic within game, starts at 1
  event_type    TEXT NOT NULL,                       -- see §4.2 for the full set (input + derived)
  actor_player_id TEXT REFERENCES players(id),
  payload_json  TEXT NOT NULL,                       -- event-specific body
  created_at    INTEGER NOT NULL,
  UNIQUE (game_id, seq)
);

CREATE INDEX ix_game_events_game_seq ON game_events(game_id, seq);
```

### 3.9 `leaderboard_entries`

Denormalized snapshot written once per **finished** game per player (FR-6.3, FR-7, S26).
Rows are written **only** when `games.state` reaches `FINISHED` — this includes forfeit
wins/losses from `IN_PROGRESS` games (FR-8.3). Games that reach `ABANDONED` (cancelled
waiting games, 60-minute sweeps, forfeits during `PLACING`) produce **no** leaderboard
rows. Because a player row may be purged when they disconnect, this table carries a
nickname snapshot so historical leaderboards don't show `(deleted)`.

```sql
CREATE TABLE leaderboard_entries (
  id                 TEXT PRIMARY KEY,               -- ULID
  game_id            TEXT NOT NULL REFERENCES games(id),
  player_id          TEXT,                           -- nullable if player row purged
  nickname_snapshot  TEXT NOT NULL,
  score              INTEGER NOT NULL,
  shots_taken        INTEGER NOT NULL,
  hits               INTEGER NOT NULL,               -- total cells hit (damage dealt) — mirrors game_players.cells_hit
  ships_sunk         INTEGER NOT NULL,               -- count of ships fully sunk — mirrors game_players.ships_sunk
  best_streak        INTEGER NOT NULL,
  outcome            TEXT NOT NULL,                  -- 'WIN' | 'LOSS' | 'DRAW' | 'FORFEIT_WIN' | 'FORFEIT_LOSS'
  board_size         INTEGER NOT NULL,
  config_hash        TEXT NOT NULL,
  ended_at           INTEGER NOT NULL,
  CHECK (outcome IN ('WIN','LOSS','DRAW','FORFEIT_WIN','FORFEIT_LOSS'))
  -- Note: DOUBLE_FORFEIT (FR-8.6) and tiebreaker draws both map to outcome='DRAW';
  -- analytics can distinguish them via games.end_reason (S26/N12).
);

-- Primary leaderboard query: top-N by score, tiebreak shots_taken asc, ended_at desc, then id desc (S20).
-- The final id DESC tiebreak ensures a deterministic and stable rank for entries with identical
-- (score, shots_taken, ended_at) — prevents rank flicker on reload.
CREATE INDEX ix_lb_score ON leaderboard_entries(score DESC, shots_taken ASC, ended_at DESC, id DESC);
-- Filtered views (FR-7.2).
CREATE INDEX ix_lb_board_size ON leaderboard_entries(board_size, score DESC, shots_taken ASC, ended_at DESC, id DESC);
CREATE INDEX ix_lb_config_hash ON leaderboard_entries(config_hash, score DESC, shots_taken ASC, ended_at DESC, id DESC);
```

### 3.10 `idempotency_keys`

Dedup table for FR-10.1. Short TTL; rows older than 24h are swept.

```sql
CREATE TABLE idempotency_keys (
  player_id   TEXT NOT NULL,
  action_id   TEXT NOT NULL,                         -- client ULID; unique per player namespace
  game_id     TEXT,                                  -- informational; NULL for pre-game commands
  command     TEXT NOT NULL,                         -- e.g. 'CREATE_GAME', 'FIRE_SHOT' (for logging)
  result_json TEXT NOT NULL,                         -- cached response so a retry is byte-identical
  created_at  INTEGER NOT NULL,
  PRIMARY KEY (player_id, action_id)
);

CREATE INDEX ix_idempotency_created ON idempotency_keys(created_at);
CREATE INDEX ix_idempotency_game ON idempotency_keys(game_id) WHERE game_id IS NOT NULL;
```

Notes.
- The PK is `(player_id, action_id)` — not `(game_id, player_id, action_id)` —
  so the same mechanism handles both pre-game commands (`CREATE_GAME`,
  `JOIN_GAME`, `CANCEL_WAITING_GAME`) and in-game commands (`SUBMIT_PLACEMENT`,
  `FIRE_SHOT`). `action_id` is a client-generated ULID; within a player's
  namespace it is guaranteed unique.
- TTL is a uniform 24h for all rows. The table is tiny (one row per accepted
  mutation) so a simple sweep is enough.

### 3.11 `migrations`

Standard schema-version bookkeeping driven by a small migration runner (see
`component-architecture.md` §Backend/Infrastructure).

```sql
CREATE TABLE migrations (
  version     INTEGER PRIMARY KEY,
  name        TEXT NOT NULL,
  applied_at  INTEGER NOT NULL
);
```

## 4. JSON Shapes

### 4.1 `games.config_json`

```jsonc
{
  "boardSize": 8,
  "fleet": [
    { "shipType": "SUBMARINE", "count": 2 },
    { "shipType": "DESTROYER", "count": 2 },
    { "shipType": "CRUISER",   "count": 1 }
  ],
  "maxShotsPerPlayer": 30,
  "turnTimerSec": 30,
  "gameTimeLimitSec": 900,
  "firstMove": "random"                 // 'host' | 'opponent' | 'random'
}
```

- `adjacencyRule` removed: v1 has exactly one placement rule (ships don't
  overlap, may touch) so there's nothing to configure (FR-4.3).
- `language` removed: UI language is a client-side preference only.

Validation is a `zod` schema in `shared/schemas/gameConfig.ts`, consumed by
both server and client.

### 4.2 `game_events.payload_json`

Two classes of rows land in `game_events` (S23):

- **Input events** — what the state machine reducer consumes (the
  `GameEvent` union in `design-patterns.md` §1). These are the **only**
  rows that should be fed back into the reducer during replay. The replay
  test in `design-patterns.md` §18 filters to this set by `event_type`.
- **Derived events** — observations emitted as effects of an input event
  (e.g. a `SHIP_SUNK` alongside a `SHOT_FIRED` that finished a ship).
  They carry no state the reducer couldn't recompute; they exist for
  analytics and the future "review game" feature. **Feeding derived events
  to the reducer during replay is incorrect** — the reducer will either
  no-op or error on them.

Both classes share the same table; the `event_type` namespace distinguishes
them. Shape of `payload_json` is per `event_type`:

**Input events (reducer inputs)**

- `GAME_CREATED`: `{ hostPlayerId, config }`
- `PLAYER_JOINED`: `{ playerId }`
- `HOST_CANCELLED_WAITING`: `{ hostPlayerId }`   (FR-2.5)
- `PLACEMENT_SUBMITTED`: `{ playerId, ships: [{ shipType, anchorX, anchorY, orientation }] }` (may repeat until `IN_PROGRESS`; re-submissions replace the prior fleet — FR-4.5)
- `SHOT_FIRED`: `{ shooterPlayerId, x, y }`  (outcome is derived by the reducer)
- `TURN_TIMEOUT`: `{ playerId }`
- `PLAYER_DISCONNECTED`: `{ playerId, turnRemainingMs, gameRemainingMs }`
- `PLAYER_RECONNECTED`: `{ playerId }`
- `RECONNECT_WINDOW_EXPIRED`: `{ playerId }`
- `GAME_TIME_LIMIT_REACHED`: `{}`

**Derived events (emitted by the reducer as effects, persisted for replay convenience)**

- `SHOT_RESOLVED`: `{ shotId, outcome, scoreDelta, streakAfter }`
- `SHIP_SUNK`: `{ shipId, ownerPlayerId, cells: [[x,y], …] }`
- `GAME_PAUSED`: `{ reason }`
- `GAME_RESUMED`: `{}`
- `GAME_ENDED`: `{ winnerPlayerId?, endReason, winBonusApplied: boolean }` (B3 — the +50 bonus is applied at end-of-game, not per-shot)

Events are small; schemas live in `shared/schemas/events.ts`.

## 5. Invariants Enforced by Schema vs Engine

| Invariant | Where enforced |
|---|---|
| Nickname unique among connected players (FR-1.1) | Identity service (SELECT-then-INSERT under `BEGIN IMMEDIATE`); DB has a non-unique index only |
| Exactly one HOST and one OPPONENT per game | DB (partial unique `ux_game_players_player_seat` on `role='PLAYER'`); spectators do not collide |
| Ships don't overlap | DB (`UNIQUE (game_id, player_id, x, y)` on `ship_cells`) |
| Ships may touch (FR-4.3) | Engine — no DB constraint needed; validator only checks overlap + bounds |
| Same cell not fired twice | DB (partial unique on `shots` excluding `TIMEOUT` rows) |
| TIMEOUT rows have no coordinates | DB (CHECK constraint on `shots`) |
| Only active player fires | Engine (checks `games.active_player_id`); UI also disables the opponent's board (FR-10.2) |
| One active game per player (FR-2.7) | Service layer (checks `game_players` for player's live games) inside the command transaction |
| Host can't join their own game (FR-2.8) | Service layer in `POST /api/games/:id/join` |
| Idempotent retries | DB (`idempotency_keys` PK = `(player_id, action_id)`) |
| Atomic join / atomic start (FR-10.3) | Conditional UPDATE under `BEGIN IMMEDIATE` + runtime actor |

## 6. Hot Queries & Expected Plans

1. **Lobby list** — `SELECT … FROM games WHERE state='WAITING_FOR_OPPONENT' ORDER BY created_at DESC LIMIT 200;` uses `ix_games_state_created`.
2. **Rehydrate game** — `SELECT * FROM games WHERE id = ?` + one query each to `game_players`, `ships`, `ship_cells`, `shots`. All by PK or `ix_ships_game_player`.
3. **Resolve shot** — `SELECT ship_id FROM ship_cells WHERE game_id=? AND player_id=? AND x=? AND y=?` uses `ix_ship_cells_lookup`.
4. **Top-100 leaderboard** — `SELECT … FROM leaderboard_entries ORDER BY score DESC, shots_taken ASC, ended_at DESC LIMIT 100;` served by `ix_lb_score`.
5. **Filtered leaderboard** — same with `WHERE config_hash=?` served by `ix_lb_config_hash`.

## 7. Retention & Housekeeping

- `idempotency_keys`: sweep `created_at < now-24h` every 10 minutes.
- `sessions`: sweep `expires_at < now` every 10 minutes.
- `players` with no active sessions and no active games: sweep after 10 min
  (purely cosmetic now — nickname reclaim does not wait for this).
- `game_events`: retained indefinitely in v1 (small; dominated by leaderboard).
- **Waiting games with no opponent after 60 minutes** (FR-2.6): state →
  `ABANDONED` with `end_reason='ABANDONED_WAITING'`; rows kept for analytics,
  excluded from lobby.

## 8. Out-of-DB Runtime State

The in-memory `GameRuntime` per active `gameId` holds:
- the current authoritative state object,
- a turn-timer timeout handle,
- a reconnect-grace-window timeout handle,
- the set of connected WebSocket sessions in this game's room.

None of this is persisted per se — the timer deadlines live as columns on
`games` / `game_players` and are re-armed from disk on restart. Socket
membership is rebuilt from client reconnects.

## 9. Future-Compatibility Notes

- **Accounts (out-of-scope).** Add `account_id TEXT` to `players` and a new
  `accounts` table; nothing else changes.
- **Spectators.** `game_players.role='SPECTATOR'` is already allowed; drop
  the `UNIQUE (game_id, seat)` constraint or partition it on `role='PLAYER'`
  when that feature lands.
- **Chat.** New table `chat_messages(game_id, sender_player_id, body, sent_at)`;
  does not touch game state (§4 of `spec.md`).
- **Tournaments.** New tables `tournaments`, `tournament_games`; the
  `games.tournament_id` column is added then, not now.
- **Postgres migration.** Every `INTEGER` epoch-ms column maps to `BIGINT`;
  `TEXT` primary keys map to `TEXT` unchanged; partial indexes translate
  directly.
