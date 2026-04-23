# Battleship — Technical Specification (v1)

## 1. Overview

An online, browser-based Battleship game for exactly 2 players per match, with a lobby to discover available games and an arcade-style global leaderboard. Players are identified by nickname only (no accounts in v1). The game must support at least two UI languages.

**Tech stack**
- Frontend: React (Vite + TypeScript)
- Backend: Node.js (TypeScript)
- Database: SQLite
- Real-time transport: chosen by implementer (recommended: WebSockets via Socket.IO)

**v1 scope note.** The requirements list in the brief separates core features from items prefixed `Design:` (spectators, tournament mode, logged users, chat between players). Those four are **out of scope for v1 implementation** but are considered in the architecture — the system must be designed so they can be added later without rewrites. Section 4 calls out the specific seams that preserve this.

---

## 2. Functional Requirements

### 2.1 Identity & Session
- **FR-1.1** A user enters a nickname to play. No password, no email. Nickname must be 2–20 chars, alphanumeric + `_`/`-`, and unique among currently connected users. "Currently connected" is checked by the identity service on `POST /api/session`: if a `players` row with the same case-folded nickname exists **and** has a live session, return `NICKNAME_TAKEN`; otherwise the stale row is overwritten and the new session claims the nickname. A nickname therefore frees as soon as the previous holder's session ends (explicit logout, WS closed past grace, cookie cleared) — no additional TTL delay.

  **Definition — "live session" (N9).** A session is live iff its `bs_sid` cookie is unexpired **and** the player either has an open WebSocket connection or is inside an active disconnect-grace window (FR-8.1) that has not yet elapsed.
- **FR-1.2** Each connection is assigned a `sessionId` (server-issued, stored in an HTTP-only cookie or localStorage fallback). The `sessionId` survives page refresh and brief disconnects within a match.
- **FR-1.3** Routing: deep-linkable URLs `/lobby`, `/game/:gameId`. Rejoining `/game/:gameId` with the original `sessionId` resumes the player's seat if the game is still active.

### 2.2 Lobby
- **FR-2.1** The lobby page lists all games in state `WAITING_FOR_OPPONENT` with: host nickname, board size, ship configuration, max shots, turn timer, created-at.
- **FR-2.2** A user can **create a game**, which puts them in the host seat and the game into `WAITING_FOR_OPPONENT`.
- **FR-2.3** A user can **join a game** from the lobby. First joiner wins; subsequent joiners see a "game full" message and the list refreshes.
- **FR-2.4** The lobby updates in real time as games are created, joined, or ended.
- **FR-2.5** A host may cancel their own waiting game via `DELETE /api/games/:gameId` while it is in `WAITING_FOR_OPPONENT`. The game transitions to `ABANDONED` and is removed from the lobby in real time. A host cannot cancel a game that already has an opponent (the correct term at that point is resignation, which v1 does not support; the only exits from `PLACING` / `IN_PROGRESS` are completion, forfeit, and time limit).
- **FR-2.6** Waiting games with no opponent after 60 minutes are automatically moved to `ABANDONED` by a janitor sweep. If the host still holds a live session at that moment, the server pushes a `notice:gameAbandoned { gameId, reason:'ABANDONED_WAITING' }` event directly to the host's socket so their UI can reset — the standard `lobby:gameRemoved` only reaches current lobby room subscribers (N14).
- **FR-2.7** A session can hold **at most one active game** at a time (`WAITING_FOR_OPPONENT`, `PLACING`, or `IN_PROGRESS`). `POST /api/games` rejects a session that already has an active game with `ALREADY_IN_GAME`. `POST /api/games/:id/join` applies the following rule (B12): if the caller's **only** active game is in `WAITING_FOR_OPPONENT`, the server **automatically cancels it** (same path as `DELETE /api/games/:id`) before proceeding with the join — the cancellation is transparent to the caller and the lobby room receives the standard `lobby:gameRemoved { reason:'HOST_CANCELLED' }` push. If the caller's active game is in `PLACING` or `IN_PROGRESS`, the join is rejected with `ALREADY_IN_GAME` as before. A session may join its next game once the prior one is in `FINISHED` or `ABANDONED`.
- **FR-2.8** A player cannot join their own waiting game. Attempting to do so returns `CANNOT_JOIN_OWN_GAME`.

### 2.3 Game Configuration (done by host at creation)
- **FR-3.1** Board size: configurable N×N, default 8×8, allowed range 6–16.
- **FR-3.2** Ship fleet: host specifies a count per ship type. v1 ship types:
  - Submarine — 1 cell
  - Destroyer — 2 cells
  - Cruiser — 3 cells
- **FR-3.3** The system enforces a **maximum fleet footprint** of 30% of board cells (configurable constant). If the requested fleet exceeds this, creation is rejected with a clear message.
- **FR-3.4** Max shots per player: configurable, with a hard **minimum equal to total ship cells** (the minimum needed to theoretically win). **Default = 2 × total ship cells, clamped to at most `boardSize² × 0.4`** (so large boards never generate a shots budget that dwarfs the board). See FR-3.6 for the interaction between this default and the time limit on large boards (B11).
- **FR-3.5** Turn timer: configurable seconds per turn (default 30s; range 10–120s).
- **FR-3.6** Max rounds / total game time: configurable overall game time limit after which the game ends in a draw or is decided by current hit count (see FR-5.6). **Default scales with board size (B11):** `gameTimeLimitSec = max(600, boardSize² × 10)` — so an 8×8 board defaults to 640 s (~10.7 min) and a 16×16 board defaults to 2 560 s (~42 min). A fixed 15-minute cap would always decide 16×16 games before shots run out with default fleet settings, which is not the intent. The game-time-limit clock and the per-turn timer **both pause** during a disconnect grace window (FR-8.1) and resume together when the player reconnects; if the grace window expires the game ends by forfeit regardless of the time-limit clock.
- **FR-3.7** Who plays first: host chooses `host`, `opponent`, or `random`. Default `random`. When `random`, the RNG is rolled at the transition to `IN_PROGRESS` (i.e., after both players have confirmed placement), so neither player can know the first-mover before they've committed their fleet.

### 2.4 Ship Placement
- **FR-4.1** After both players are in the game, each enters the `PLACING` phase independently. The opponent cannot see placements.
- **FR-4.2** For each ship, the player selects cells on their own board; orientation toggle (horizontal / vertical) is offered for ships with length > 1.
- **FR-4.3** Ships cannot overlap. Ships **may** be placed adjacent to each other (edge-to-edge or corner-to-corner). This keeps placement simple, makes the 30% footprint cap (FR-3.3) straightforward to satisfy on small boards, and keeps the placement randomizer fast.
- **FR-4.4** A "randomize" button auto-places the fleet legally. The server-side randomizer uses backtracking; if it cannot place all ships after N attempts it returns a `PLACEMENT_IMPOSSIBLE` warning (rather than an error) so the client can display "Try again or reduce fleet size." In practice, the loose-adjacency rule (FR-4.3) and the 30% footprint cap (FR-3.3) make genuine impossibility rare on supported board sizes. **No placeability probe is performed at game creation time** (S22) — this keeps `POST /api/games` fast and avoids a class of false-rejection bugs on borderline configs.
- **FR-4.5** A player confirms placement with "Ready". When both players are ready, the game transitions to `IN_PROGRESS` and the placements are locked. A player who has submitted placement but whose opponent has not yet confirmed may re-submit a different placement (re-use the `placement:submit` event) until the `IN_PROGRESS` transition.
- **FR-4.6** If a player disconnects during `PLACING`, their placement state is preserved server-side for the reconnect window (see FR-7).

### 2.5 Gameplay
- **FR-5.1** Turns alternate. On each turn the active player fires one shot at a coordinate on the opponent's board.
- **FR-5.2** The server is the single source of truth for hit/miss resolution. The client never knows the opponent's ship positions until a ship is sunk.
- **FR-5.3** Shot outcomes: `MISS`, `HIT`, `SUNK` (the struck ship's last remaining cell was hit, revealing its full footprint).
- **FR-5.4** Both players see: their own board with ships and incoming shots; the opponent's board showing only their own outgoing shots (hits/misses/sunk ships).
- **FR-5.5** Turn timer: if the active player does not fire within the turn timer, the turn is forfeited as an automatic miss and control passes. A timed-out turn is recorded as a `TIMEOUT` shot, **counts** against the shooter's shot limit (FR-3.4), **costs** −1 on the score (FR-6.1), and resets the current streak — the only difference from a miss is that no cell is marked on the opponent's board.
- **FR-5.6** Game ends when any of:
  - **(a)** one player's entire fleet is sunk — the other wins.
  - **(b)** the active player has no shots remaining and the other still does — the other plays out their remaining shots under unchanged rules (one shot per turn, same per-turn timer, still scored per FR-6.1). The lagging player simply passes.
  - **(c)** both players exhaust shots — apply the tiebreaker ladder below.
  - **(d)** overall game time limit reached — apply the tiebreaker ladder below.

  **Simultaneous end-conditions (B9).** When the shot that sinks the last ship also exhausts the shooter's shot count, condition **(a)** (fleet sunk) takes precedence over **(b/c)** (shots exhausted) — fleet-sunk is the higher-priority predicate and is checked first in the resolver. This is implicit in the ordering above and stated explicitly here to prevent ambiguity.

  **Tiebreaker ladder** for (c) and (d), first difference wins:
  1. more **ships fully sunk**;
  2. more total **cells hit** (damage dealt);
  3. **fewer shots used**;
  4. otherwise **draw**.

  This ordering deliberately weighs a full sink above raw hits (e.g. 3 hits with 1 ship sunk beats 3 hits with none), matching the mental model of "how much of the opponent's fleet did you actually destroy".
- **FR-5.7** Visual effect on hit (explosion/flash animation) and on sink (distinct animation + reveal of the full ship). Visual effect at game end (win/lose/draw overlay). Sound effects (hit, sink, win/lose) play by default; the player can mute from the in-game HUD and the preference is persisted in localStorage.

### 2.6 Scoring
- **FR-6.1** Per-game score components:
  - **+10** per hit (including the hit that sinks a ship).
  - **+25** bonus per sunk ship.
  - **Sequential-shot bonus**: a consecutive streak of hits (including the hit that sinks a ship, uninterrupted by a miss or timeout) awards **+5 × (streak length − 1)** on each hit after the first in the streak. A miss or timeout resets the streak.
  - **−1** per shot taken (incentivizes efficiency). Timeouts count as shots for this deduction.
  - **+50** for winning the game, applied **at game end** regardless of how the win was reached (fleet sunk, opponent shots exhausted, time limit decided by tiebreaker, or forfeit). Draws do not receive the bonus.
  - **Forfeit rule (per FR-8.3)**: the forfeit winner receives only the +50 bonus at end of game; their per-shot earnings from already-played turns are preserved. The forfeit loser keeps every point they earned up to the moment of disconnection.
- **FR-6.2** The player's score and current streak are visible during play.
- **FR-6.3** The final per-game score, nickname, board size, and ship config are written to the leaderboard **only when the game reaches `FINISHED`** (S26). This includes forfeit wins/losses per FR-8.3 (when the game had reached `IN_PROGRESS`). `ABANDONED` games — cancelled waiting games, auto-expired waiting games, and games forfeited before `IN_PROGRESS` (FR-8.3 exception) — produce no leaderboard entries.

### 2.7 Leaderboard
- **FR-7.1** Global top-N (default 100) list sorted by score desc, then fewer shots used, then most recent.
- **FR-7.2** Filterable by board size and by a simple fleet-configuration hash so only comparable games are ranked together. Default view is "all configurations".
- **FR-7.3** Publicly viewable without entering a nickname.

### 2.8 Disconnect Handling
- **FR-8.1** Grace period: if a player disconnects, the game pauses and their turn timer is suspended for a **reconnect window of 60s** (configurable). **Event-ordering rule (B9):** if a `TURN_TIMEOUT` and a `PLAYER_DISCONNECTED` event are enqueued for the same player in the same event-loop tick (race between the timer firing and the socket close being detected), `PLAYER_DISCONNECTED` is processed first — the disconnect wins — because the timed-down turn was against a player who was not present to react. The `GameRuntime` actor (design-patterns §9) serializes its FIFO queue; callers that detect a disconnect must insert `PLAYER_DISCONNECTED` ahead of any pending `TURN_TIMEOUT` for that player.
- **FR-8.2** Reconnect uses `sessionId` + `gameId`. On success, the player rejoins their seat with full state rehydrated from the server.
- **FR-8.3** If the reconnect window expires, the game outcome depends on which phase the game was in (B10):
  - **If the game was `IN_PROGRESS`:** the remaining player wins by forfeit. The game transitions to `FINISHED` with `end_reason='FORFEIT'`. Both players receive a leaderboard entry (`FORFEIT_WIN` / `FORFEIT_LOSS`). The forfeit winner earns the +50 win bonus; their per-shot score from turns already played is preserved. The loser keeps every point earned up to disconnection.
  - **If the game was still in `PLACING`** (i.e., neither player had fired a single shot): the game transitions to `ABANDONED` with `end_reason='FORFEIT_PLACING'`. No leaderboard entries are written for either player. A game that never entered play is not worth logging.
- **FR-8.4** The opponent sees a clear "opponent disconnected — waiting 60s" indicator with a countdown.
- **FR-8.5 (v1 known limitation — B13).** Reconnect is keyed on `sessionId + gameId`. If a player loses their session cookie mid-game (device change, incognito tab close, corporate browser wipe), they cannot reclaim their seat — there is no fallback identity mechanism. The game will proceed to forfeit after the grace window expires. This is accepted as a known limitation in v1. A future version could add a "rejoin by nickname + gameId" fallback when no live session holds the nickname.
- **FR-8.6 (double forfeit — B9).** If both players disconnect simultaneously (or both grace windows expire before either reconnects), the game ends as a **draw** with `end_reason='DOUBLE_FORFEIT'`. No win bonus is awarded to either player. Both leaderboard entries receive `outcome='DRAW'` and carry the `end_reason='DOUBLE_FORFEIT'` on the game row for analytics.

### 2.9 Internationalization
- **FR-9.1** UI supports at least English and one other language (Spanish proposed) via a standard i18n library (e.g., `react-i18next`). All user-facing strings live in JSON resource files.
- **FR-9.2** Language is selectable from the lobby and persisted in localStorage. Default is browser locale if supported, else English.

### 2.10 Concurrency & Idempotency
- **FR-10.1** All mutating actions (create game, cancel game, join game, place ships, fire shot) carry a client-generated `actionId` (ULID). The server rejects duplicates per `(playerId, actionId)` and returns the cached response byte-identically on retry. `gameId` is not part of the key because pre-game commands (e.g. `CREATE_GAME`) have no `gameId` yet, and a player-scoped `actionId` is already unique (see `data-model.md` §3.10).
- **FR-10.2** Only the active player can fire. This is enforced in two places:
  - **Client:** the opponent's board is rendered in a non-interactive state whenever `turn.activePlayerId !== you.playerId` — cells are not focusable, click/tap/keyboard handlers are detached, the cursor is `not-allowed`, and the HUD shows "Opponent's turn". The board becomes interactive again on the `turn:started` event addressed to the local player. This is a UX requirement; correctness never relies on it.
  - **Server:** rejects shots from the non-active player or on already-fired cells with a precise error code (`NOT_YOUR_TURN`, `CELL_ALREADY_FIRED`). The server is the single source of truth (NFR-3.1); the client guard is defense in depth so that no valid user interaction can even produce an invalid shot.
- **FR-10.3** Concurrent joins for the same `gameId` are resolved atomically: at most one joiner is granted the opponent seat; all others receive `GAME_FULL`. The same atomicity guarantee applies to placement confirmation (only one transition to `IN_PROGRESS` per game) and to host-cancellation (only one `WAITING_FOR_OPPONENT → ABANDONED` transition). Implementation uses a conditional `UPDATE` inside a `BEGIN IMMEDIATE` transaction (checking the current state in the `WHERE` clause); the actor-like `GameRuntime` layer (`design-patterns.md` §9) adds a second line of defense by serializing commands per `gameId`.

### 2.11 Out of Scope for v1 (design-only)
These are referenced here so Section 4 can explain the seams that keep them cheap to add later: **spectators**, **tournament/queue mode**, **authenticated accounts**, **in-game chat**.

---

## 3. Non-Functional Requirements

### 3.1 Performance
- **NFR-1.1** Shot action round-trip (client → server → both clients) p95 ≤ 300ms on a single server instance with ≤ 100 concurrent games on a modern laptop.
- **NFR-1.2** Lobby list query returns in ≤ 100ms p95 for up to 1,000 waiting games.
- **NFR-1.3** Initial page load (lobby) ≤ 2s on a cold cache over a typical broadband connection.

### 3.2 Scalability (v1 target, with headroom)
- **NFR-2.1** Single Node process must support ≥ 100 concurrent games (≥ 200 connected players) on a **baseline machine of 4 vCPU / 8 GB RAM / SSD**. This is v1's ceiling; horizontal scaling is not a v1 goal, but state is kept in a form (authoritative in SQLite + in-memory game runtime keyed by `gameId`) that does not preclude a future move to Redis-backed pub/sub.
- **NFR-2.2** SQLite is sufficient for v1. The data layer is behind a repository interface so a future swap to Postgres is a contained change.

### 3.3 Reliability & Consistency
- **NFR-3.1** Server is the authoritative state machine. Clients render from server-pushed state and never compute hit/miss locally.
- **NFR-3.2** Every state-changing action is persisted before the acknowledgement is sent, so a server restart mid-match can restore games in `PLACING` or `IN_PROGRESS` state from disk.
- **NFR-3.3** Game state transitions are transactional within SQLite (single writer simplifies this).

### 3.4 Security
- **NFR-4.1** Ship positions are never sent to the opponent's client until revealed by a sink or game end. Enforced server-side; verified by a dedicated test.
- **NFR-4.2** All inputs validated server-side against a schema (zod or similar): nicknames, coordinates, configs.
- **NFR-4.3** Rate limits: max 10 shots/sec/session, max 5 game creations/min/session, max 60 lobby refreshes/min/session.
- **NFR-4.4** Standard web hygiene: HTTP-only cookies for session, CSRF protection on REST mutations, CORS locked to the app origin, HTML output escaped (React default), no user content rendered as HTML.
- **NFR-4.5** Nicknames sanitized and profanity-filtered against a simple wordlist (stretch, not blocking v1).

### 3.5 Observability
- **NFR-5.1** Structured JSON logs (pino) with `gameId`, `sessionId`, `actionId`, `latencyMs` on every action.
- **NFR-5.2** Metrics endpoint (Prometheus text format) exposing:
  - `games_active`, `games_completed_total`, `games_abandoned_total`
  - `players_connected`
  - `action_latency_seconds` histogram labeled by action type
  - `shots_total`, `hits_total`, `sinks_total`
  - `disconnects_total`, `reconnects_total`, `forfeits_total`
- **NFR-5.3** Health endpoints: `/healthz` (liveness), `/readyz` (DB reachable + migrations applied).
- **NFR-5.4** KPIs tracked for product: median game duration, disconnect rate, reconnect success rate, average shots-to-win, leaderboard submission rate.

### 3.6 Accessibility & UX
- **NFR-6.1** Keyboard-navigable board (arrow keys + enter) for placement and firing.
- **NFR-6.2** Color-blind-safe palette for hit/miss/sunk; shapes/icons carry state in addition to color.
- **NFR-6.3** All interactive elements have accessible labels; screen-reader announcements for key events (your turn, hit, sunk, game over).
- **NFR-6.4** Responsive layout down to 360px width.

### 3.7 Testing
- **NFR-7.1** Unit tests on: game state machine, ship-placement validator, hit/miss/sink resolver, scoring calculator (including streak logic), fleet-footprint constraint.
- **NFR-7.2** Integration tests on: REST endpoints, real-time event flows, disconnect/reconnect grace period, duplicate-action idempotency, concurrent-join race.
- **NFR-7.3** End-to-end smoke test (Playwright) covering: two browsers, full game from lobby → placement → play → leaderboard entry.
- **NFR-7.4** Property-based tests on ship placement generator (no overlaps, no out-of-bounds) and on hit resolution (a ship with N cells requires exactly N hits to sink).
- **NFR-7.5** Coverage floor: 80% lines on backend game logic.

### 3.8 Maintainability & Extensibility
- **NFR-8.1** Ship types are defined declaratively in a registry keyed by name and cell count, so new **straight-line** ships (e.g., 4-cell battleship, 5-cell carrier) are added by appending to the registry — no changes to placement or hit-resolution code. Non-linear shapes (L, T, 2×2) are **out of scope for v1**; supporting them later would loosen orientation from `{H,V}` to four rotations and generalize the validator to a list of relative cell offsets (mentioned here purely as a forward-compatibility note, not a v1 requirement).
- **NFR-8.2** Scoring rules expressed as a composable list of rule functions over game events, so tweaks to scoring don't require touching the engine.
- **NFR-8.3** Game state machine is a pure function `(state, event) → state` — easy to test and easy to replay from the event log.

---

## 4. Design Considerations for Post-v1 Features

These four are not built in v1 but the architecture must not box them out.

- **Spectators.** The real-time layer uses rooms per `gameId`. A spectator is simply a read-only subscriber to the room who receives the *opponent-view* state (no ship positions). The existing state-broadcast path already strips hidden info; spectator support is mostly a new route and a permissions flag.
- **Tournament / queued players.** The lobby service is split from the matchmaking service behind an interface. v1 implements `ManualMatchmaker` (host creates, opponent joins). A future `QueueMatchmaker` plugs into the same interface and pairs the head of a FIFO queue when a game slot opens.
- **Logged users.** Identity is accessed through an `IdentityProvider` interface. v1's implementation is `NicknameIdentityProvider`. A future `AccountIdentityProvider` (email/password, OAuth) implements the same interface; the rest of the system sees a stable `playerId`.
- **Chat.** The real-time room per `gameId` carries typed messages. A `chat` message type can be added without changing the transport. Chat is persisted to its own table keyed by `gameId` so it doesn't bloat game state.

---

## 5. Resolved Decisions

1. **Ship adjacency:** ships cannot overlap but **may** touch, edge-to-edge or corner-to-corner (see FR-4.3). Classic no-touch was considered and reverted because it makes the 30% footprint cap effectively unsatisfiable on small boards.
2. **Second language:** Spanish (`es-ES`).
3. **Sound effects:** in for v1, on by default, mute toggle in the HUD (see FR-5.7).
4. **Leaderboard:** all-time only. No seasons in v1.
5. **Win bonus scope:** applied at end of game regardless of how the win was reached (FR-6.1).
6. **Tiebreaker weighting:** full sinks outrank raw hits (FR-5.6 ladder).
7. **One active game per session** (FR-2.7).
8. **Host-cancellation** allowed during `WAITING_FOR_OPPONENT` (FR-2.5).
9. **Pause semantics:** both the per-turn timer and the overall game-time-limit clock pause together during a disconnect grace window (FR-3.6, FR-8.1).
10. **Timeout shots** count as shots and cost −1 (FR-5.5, FR-6.1).
11. **`random` first-move** rolled at `IN_PROGRESS` transition (FR-3.7).
12. **Nickname reclaim:** a nickname frees as soon as its holder's session ends, with no additional TTL (FR-1.1).
13. **Disconnect wins over timeout (B9):** when `PLAYER_DISCONNECTED` and `TURN_TIMEOUT` race for the same player, disconnect is processed first (FR-8.1).
14. **Fleet-sunk takes precedence over shots-exhausted (B9):** when both end-conditions fire on the same shot, fleet-sunk is evaluated first (FR-5.6).
15. **Double forfeit = draw (B9):** both grace windows expire → `end_reason='DOUBLE_FORFEIT'`, no win bonus, both entries `outcome='DRAW'` (FR-8.6).
16. **Forfeit during `PLACING` → `ABANDONED` (B10):** no leaderboard entry for either player; game never reached play (FR-8.3).
17. **Game time limit scales with board size (B11):** `gameTimeLimitSec = max(600, boardSize² × 10)` (FR-3.6). Max shots default clamped to `boardSize² × 0.4` (FR-3.4).
18. **Auto-cancel waiting game on join (B12):** if the joining player's only active game is `WAITING_FOR_OPPONENT`, the server cancels it transparently before joining the new game (FR-2.7).
19. **Cookie-loss reconnect is a v1 known limitation (B13):** no fallback identity mechanism; forfeit fires after grace window (FR-8.5).
20. **No placeability probe at creation time (S22):** randomizer returns `PLACEMENT_IMPOSSIBLE` after N backtracks; loose adjacency makes this rare (FR-4.4).

## 6. Companion Documents

The full design is split across the following sibling files in this folder:

- `data-model.md` — SQLite schema (tables, columns, indexes, migrations).
- `api-contracts.md` — REST endpoints and WebSocket event contracts.
- `component-architecture.md` — frontend and backend module/component layout.
- `design-patterns.md` — state machine, repository, strategy, and other patterns applied.
