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
