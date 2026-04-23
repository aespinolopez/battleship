# Battleship — Component Architecture

Companion to `spec.md`, `data-model.md`, and `api-contracts.md`. Describes
the concrete module layout on both sides of the wire, and how requests flow
through them.

## 1. Repository Layout

```
battleship/
├── apps/
│   ├── web/              # React + Vite + TS frontend
│   └── server/           # Node + TS backend
├── packages/
│   └── shared/           # types + zod schemas shared by web and server
└── spec.md, data-model.md, api-contracts.md, design-patterns.md
```

A monorepo (pnpm or npm workspaces). `shared` is the seam that prevents
drift between client and server on payloads (api-contracts §8).

## 2. Shared Package (`packages/shared`)

Pure TypeScript, no runtime side effects. Everything here is imported by
both frontend and backend.

```
shared/
├── schemas/
│   ├── gameConfig.ts         # zod schema matching data-model §4.1
│   ├── events.ts             # zod schemas for WS events and REST bodies; actionId capped at 64 chars (N15)
│   └── shipRegistry.ts       # declarative ship definitions (NFR-8.1)
├── types/
│   ├── gameView.ts           # GameView, OwnBoard, OpponentBoard (api §4.1)
│   ├── lobby.ts              # LobbyGame
│   └── errors.ts             # ErrorCode union
└── util/
    ├── configHash.ts         # canonical-JSON sha256 for leaderboard filter; versioned 'v1:'+canonicalJson (S27)
    └── coord.ts              # coordinate helpers (in-bounds, chebyshev, etc.)
```

## 3. Backend (`apps/server`)

### 3.1 Layered View

```
          ┌────────────────────────────┐
 HTTP ───▶│      REST controllers      │
 WS   ───▶│     WS event handlers      │
          ├────────────────────────────┤
          │     Application services   │     ← orchestrate, call engine,
          │   (LobbyService, GameService,│      persist, broadcast
          │    LeaderboardService, …)    │
          ├────────────────────────────┤
          │        Game engine          │     ← pure (state, event) → state
          │  (state machine, rules)     │      + strategy modules
          ├────────────────────────────┤
          │      Repositories           │     ← only layer that talks SQL
          ├────────────────────────────┤
          │  Infrastructure (DB, Bus,   │
          │  Timers, Logger, Metrics)   │
          └────────────────────────────┘
```

The engine is **pure** — no I/O, no clock, no random. Time and randomness
are passed in as a `Clock` and an `Rng` so tests can pin them. This is the
enabler for NFR-8.3 (easy replay) and NFR-7.4 (property tests).

### 3.2 Directory Layout

```
apps/server/src/
├── main.ts                         # composition root: wire infra + services + HTTP + WS
├── config.ts                       # env → validated config
│
├── http/
│   ├── server.ts                   # express/fastify setup
│   ├── middleware/
│   │   ├── session.ts              # reads bs_sid cookie, attaches req.player
│   │   ├── csrf.ts
│   │   ├── rateLimit.ts            # token bucket per sessionId
│   │   ├── idempotency.ts          # consults idempotency_keys
│   │   └── errorMapper.ts          # AppError → envelope JSON
│   └── routes/
│       ├── sessionRoutes.ts
│       ├── gameRoutes.ts
│       ├── leaderboardRoutes.ts
│       ├── configRoutes.ts
│       └── healthRoutes.ts
│
├── ws/
│   ├── server.ts                   # Socket.IO attach, namespace /ws
│   ├── rooms.ts                    # RoomManager — lobby & game:<id>
│   ├── handlers/
│   │   ├── lobbyHandlers.ts        # lobby:subscribe/unsubscribe
│   │   ├── gameHandlers.ts         # game:join/leave, placement:*, shot:fire
│   │   └── disconnect.ts           # grace window + forfeit timer
│   └── broadcaster.ts              # renders per-recipient GameView and pushes
│
├── services/
│   ├── LobbyService.ts             # list waiting games; emits lobby:* events via bus
│   ├── GameService.ts              # create/join/place/fire/end orchestration
│   ├── IdentityService.ts          # FR-1.1, nickname validation, session issue
│   ├── LeaderboardService.ts       # read queries; write on game end
│   ├── MatchmakerService.ts        # interface with v1 ManualMatchmaker impl
│   └── JanitorService.ts           # sweeps expired sessions, idempotency keys
│
├── engine/
│   ├── stateMachine.ts             # pure (state, event) → state
│   ├── types.ts                    # GameState, GameEvent unions
│   ├── rules/
│   │   ├── placementValidator.ts   # overlap + bounds + classic adjacency
│   │   ├── shotResolver.ts         # MISS/HIT/SUNK decision
│   │   ├── scoring/
│   │   │   ├── index.ts            # composes rule list (NFR-8.2)
│   │   │   ├── hitRule.ts
│   │   │   ├── sinkRule.ts
│   │   │   ├── streakRule.ts
│   │   │   ├── shotCostRule.ts
│   │   │   └── winRule.ts
│   │   └── endConditions.ts        # FR-5.6 logic
│   ├── ships/
│   │   ├── registry.ts             # loads shared/schemas/shipRegistry.ts
│   │   └── placementRandomizer.ts  # FR-4.4; returns PLACEMENT_IMPOSSIBLE after N backtracks (S22)
│   └── view/
│       └── gameViewProjector.ts    # state → per-recipient GameView (redaction)
│
├── repositories/
│   ├── types.ts                    # interfaces (Repository ports)
│   ├── sqlite/
│   │   ├── db.ts                   # better-sqlite3 instance, WAL mode
│   │   ├── migrations/             # numbered *.sql
│   │   ├── PlayerRepo.ts
│   │   ├── SessionRepo.ts
│   │   ├── GameRepo.ts
│   │   ├── GamePlayerRepo.ts
│   │   ├── ShipRepo.ts
│   │   ├── ShotRepo.ts
│   │   ├── GameEventRepo.ts
│   │   ├── LeaderboardRepo.ts
│   │   └── IdempotencyRepo.ts
│   └── unitOfWork.ts               # BEGIN IMMEDIATE transaction wrapper
│
├── runtime/
│   ├── GameRuntime.ts              # in-memory per-game actor: owns timers + broadcast
│   ├── GameRuntimeRegistry.ts      # gameId → GameRuntime
│   ├── TurnTimer.ts
│   ├── DisconnectTimer.ts
│   └── EventBus.ts                 # local pub/sub; future Redis adapter behind interface
│
└── infra/
    ├── logger.ts                   # pino with gameId/sessionId/actionId/latencyMs
    ├── metrics.ts                  # prom-client registry (NFR-5.2)
    ├── clock.ts                    # Clock interface + system impl
    ├── rng.ts                      # Rng interface + seedable impl
    └── errors.ts                   # AppError hierarchy, ErrorCode enum
```

### 3.3 Responsibilities

**Controllers / handlers** do one job: validate input (via shared schemas),
resolve the caller (session), delegate to a service, map the result or
error to an envelope. No business logic.

**Application services** coordinate work across multiple repositories and
the engine, and own the unit-of-work boundary. Example: `GameService.fireShot`
opens a transaction, loads the game aggregate, runs the engine reducer,
writes `shots` + `game_events` + updated `game_players`, commits, then
asks the broadcaster to push.

**Engine** is deterministic and isolated. `(state, event) → { state, effects }`
where `effects` is a list of effect descriptions (`PERSIST_EVENT`,
`SCHEDULE_TURN_TIMER`, `BROADCAST`). The application service interprets
the effects. This keeps the engine reusable for tests, replay, and future
bots.

**Repositories** expose intention-revealing methods (`findWaitingGames`,
`markShotFired`, `sunkShip`) not raw SQL. Every method is one statement or
is wrapped in an explicit transaction handed in by the unit-of-work.

**Runtime** is the bridge between the database and the network: one
`GameRuntime` per active `gameId` owns its turn timer, disconnect timer,
and the set of `socket.io` rooms for this game. It subscribes to an internal
`EventBus` so the same broadcast path can later plug into Redis pub/sub
for horizontal scale (NFR-2.1).

### 3.4 Request Flow Examples

**Shot fired (WS).**

```
client: socket.emit('shot:fire', { actionId, gameId, x, y }, ack)
  ──▶ ws/handlers/gameHandlers.ts
       - validate zod schema
       - rateLimit + idempotency middleware (dedup check)
       - GameService.fireShot({ playerId, gameId, actionId, x, y })
          - unitOfWork.run(tx) {
              game = GameRepo.getAggregate(tx, gameId)     // game + players + ships + shots + turn
              engine.apply(game, { type: 'SHOT_FIRED', ... })
              → yields { nextState, effects: [persist, broadcast, schedule] }
              effects.forEach(apply)                        // persist inside same tx
              IdempotencyRepo.put(tx, …, response)
            }
          - runtime.scheduleTurnTimer(nextDeadline)
          - broadcaster.pushGameState(gameId)              // per-recipient projection
          - return response
       - ack(envelope)
```

**Lobby create (REST).**

```
POST /api/games
  ──▶ http/routes/gameRoutes.ts
       - validate body
       - csrf, rateLimit, idempotency
       - GameService.createGame({ hostPlayerId, config, actionId })
          - validate config (fleet footprint, shots minimum)
          - unitOfWork.run(tx) { insert games, game_players, game_events, idempotency }
          - EventBus.publish('lobby.gameCreated', { game })
       - return { gameId, state, joinUrl }
  ──▶ ws/rooms.ts
       - on 'lobby.gameCreated' event: io.to('lobby').emit('lobby:gameCreated', …)
```

### 3.5 Startup & Shutdown

`main.ts` performs, in order:

1. Load config, logger, metrics.
2. Open DB, run migrations.
3. Construct repositories, engine, services.
4. Rehydrate `GameRuntimeRegistry` from games in `PLACING` or `IN_PROGRESS`,
   re-arming timers from `turn_deadline_at` / `disconnected_at` columns.
5. Start HTTP server + Socket.IO.

Graceful shutdown on SIGTERM: stop accepting new connections, let in-flight
requests finish, flush metrics, close DB, exit.

## 4. Frontend (`apps/web`)

### 4.1 High-Level

React with Vite, TypeScript, React Router. Real-time state comes over
Socket.IO; REST is used for first-paint and one-shot actions. The app keeps
two state stores:

- **Session store** (Zustand) — tiny, holds `{ player, sessionId, locale,
  audioMuted }`. Persisted to localStorage.
- **Game store** (Zustand slices) — a per-game `GameView` plus lobby
  snapshot. Driven purely by server pushes (`game:state`, `lobby:*`). The
  UI never mutates game state locally.

React Query handles REST caching and invalidation where it pays off
(leaderboard, config/ship-registry, initial lobby list before WS
subscribes).

### 4.2 Directory Layout

```
apps/web/src/
├── main.tsx                       # app root
├── App.tsx                        # router
├── routes/
│   ├── NicknameRoute.tsx          # pre-lobby gate
│   ├── LobbyRoute.tsx
│   ├── GameRoute.tsx              # /game/:gameId
│   └── LeaderboardRoute.tsx
│
├── features/
│   ├── identity/
│   │   ├── NicknameForm.tsx
│   │   └── useSession.ts
│   ├── lobby/
│   │   ├── GameList.tsx
│   │   ├── CreateGameForm.tsx     # board size, fleet, timers, first move
│   │   ├── MyWaitingGameCard.tsx  # "Cancel" button → DELETE /api/games/:id (FR-2.5)
│   │   ├── useLobby.ts            # subscribes to lobby:* events
│   │   └── fleetValidator.ts      # shares footprint check with backend via shared pkg
│   ├── game/
│   │   ├── GameRoom.tsx           # switches UI by state (phase)
│   │   ├── placement/
│   │   │   ├── PlacementBoard.tsx
│   │   │   ├── ShipTray.tsx
│   │   │   ├── OrientationToggle.tsx
│   │   │   └── usePlacement.ts    # local draft + submit
│   │   │
│   │   │   # Placement UX model (N11, NFR-6.1):
│   │   │   #   Pointer: click ship in tray to select it → click board cell to
│   │   │   #     place anchor → ship previews along selected orientation →
│   │   │   #     click "Place" (or re-click anchor) to confirm; click "Rotate"
│   │   │   #     or press Space to toggle H/V before confirming.
│   │   │   #   Keyboard: Tab to focus ship tray → Enter to select ship →
│   │   │   #     arrow keys to move anchor on the board → Space to toggle
│   │   │   #     orientation → Enter to place → Escape to deselect/cancel.
│   │   │   #   Both pointer and keyboard flows share usePlacement state so
│   │   │   #     the draft fleet is always the single source of truth.
│   │   ├── play/
│   │   │   ├── OwnBoard.tsx
│   │   │   ├── OpponentBoard.tsx
│   │   │   ├── Hud.tsx            # score, shots left, streak, timer, mute
│   │   │   ├── TurnTimer.tsx
│   │   │   └── useShotAction.ts   # send shot:fire with actionId
│   │   ├── effects/
│   │   │   ├── HitFlash.tsx
│   │   │   ├── SinkAnim.tsx
│   │   │   ├── PauseBanner.tsx    # "Opponent disconnected — waiting XXs" (FR-8.4)
│   │   │   │                      # Dismissed immediately on receipt of game:ended (N13)
│   │   │   ├── GameOverOverlay.tsx
│   │   │   │                      # Rendered only after animationQueue is empty (S17)
│   │   │   ├── animationQueue.ts  # FIFO queue; turn-handoff UI and end-overlay wait on it (S16, S17)
│   │   │   └── sounds.ts          # preload, respects mute; audio context unlocked on first user gesture (S21)
│   │   └── useGameSocket.ts       # join room, dispatch game:state into store
│   └── leaderboard/
│       ├── LeaderboardTable.tsx
│       └── Filters.tsx
│
├── net/
│   ├── restClient.ts              # fetch wrapper; reads bs_csrf cookie and sends X-CSRF-Token on mutations; envelope parsing
│   ├── socketClient.ts            # Socket.IO singleton, reconnect strategy; relies on bs_sid cookie (no CSRF for WS)
│   └── actionId.ts                # ULID generator (scope: per player, not per game)
│
├── state/
│   ├── sessionStore.ts
│   ├── gameStore.ts
│   └── lobbyStore.ts
│
├── i18n/
│   ├── index.ts                   # react-i18next config
│   └── locales/
│       ├── en.json
│       └── es.json
│
├── ui/                            # shared primitives (Button, Dialog, etc.)
│
└── a11y/
    ├── boardKeyboardNav.ts        # NFR-6.1
    └── announcer.ts               # aria-live region helpers (NFR-6.3)
```

### 4.3 Screen-to-Server Map

| Screen | Mounts | REST | WS subscriptions |
|---|---|---|---|
| `/` (nickname) | `NicknameForm` | `POST /api/session` | — |
| `/lobby` | `GameList`, `CreateGameForm` | `GET /api/games` (first paint), `POST /api/games` | `lobby:*` |
| `/game/:id` (PLACING) | `PlacementBoard` | `GET /api/games/:id` (first paint) | `game:*`, `placement:*` |
| `/game/:id` (IN_PROGRESS) | `OwnBoard`, `OpponentBoard`, `Hud` | — | `game:state`, `turn:*` |
| `/game/:id` (FINISHED) | `GameOverOverlay` | `GET /api/leaderboard?...` | `game:ended` |
| `/leaderboard` | `LeaderboardTable` | `GET /api/leaderboard` | — |

### 4.4 Rendering Discipline

- Components are presentational where possible; the `game` store exposes
  selectors (`selectOwnBoard`, `selectTurn`, `selectActivePlayerIsMe`).
- The **only** path for game state mutation is `applyGameStatePush(view)`
  in `gameStore.ts`, called from `useGameSocket` when `game:state` arrives.
  There is no optimistic update for shots — FR-5.2 forbids computing
  hit/miss locally.
- Per-feature hooks (`useShotAction`, `usePlacement`) wrap the network
  call, generate `actionId`, and surface error codes the UI translates.
- **Turn gating (FR-10.2).** `OpponentBoard` is driven by a single selector
  `selectIsMyTurn(state): boolean`. When it's false the board renders with
  `aria-disabled="true"`, `pointer-events: none`, cells are removed from
  the tab order (`tabIndex={-1}`), keyboard handlers short-circuit, and a
  "Opponent's turn" badge replaces the crosshair cursor. `useShotAction`
  also guards: it refuses to emit `shot:fire` when `selectIsMyTurn` is
  false, so a stray programmatic call can't bypass the view. Transitions
  back to interactive are driven exclusively by `game:state` / `turn:started`
  — never by a local timer.

**Animation queue and event-ordering discipline (S16, S17).**

`animationQueue.ts` is a simple FIFO of `Promise`-returning animation
callbacks. Two rules govern its use:

1. **Turn-handoff UI (S16).** When `turn:started` arrives, `useGameSocket`
   does **not** immediately make the board interactive. Instead it enqueues
   a "wait for current animation" step. The board transitions to interactive
   only after `animationQueue.drain()` resolves (i.e., any in-flight
   `HitFlash` or `SinkAnim` has fired its completion callback). This
   prevents the new-turn UI from becoming active while a previous hit or
   sink animation is still playing.

2. **End-of-game overlay (S17).** When `game:ended` arrives, the
   `GameOverOverlay` is shown only after `animationQueue.drain()` resolves.
   The server guarantees that `game:ended` is always emitted *after* the
   `game:state` carrying the final `SUNK` outcome (api-contracts §3.7), so
   the sink animation is already queued before the overlay check runs.
   Receipt of `game:ended` also immediately dismisses the `PauseBanner`
   regardless of queue state (N13).

**Sound autoplay policy (S21).** FR-5.7 sets sound on by default, but
Chrome and Safari block audio playback until the first user gesture.
`sounds.ts` initializes an `AudioContext` in `suspended` state and calls
`audioCtx.resume()` inside the first `click` / `keydown` handler on the
game board (the natural first gesture of any game action). Until that
gesture occurs, all `play()` calls are silently no-ops — no error is
thrown, no phantom-bug symptoms appear. This is documented here so
implementers don't spend time debugging missing sounds before the first
interaction.

### 4.5 Internationalization

- `react-i18next` with two bundles (`en`, `es`) colocated with the app.
- Key shape is `feature.component.message` with ICU plural support.
- Language chosen via localStorage (`bs_locale`) → `navigator.language` →
  `en` (matches FR-9.2 exactly). Switchable from the lobby header; the
  selection writes to localStorage.

### 4.6 Accessibility Hooks

- `boardKeyboardNav` is a headless hook exposing `onKeyDown`, `focused`,
  `announce`, usable on both placement and play boards.
- `announcer` renders an `aria-live="polite"` node; game events (your
  turn / hit / sunk / game over) translate to short announcements.
- Color palette lives in CSS custom properties; state is also conveyed by
  icon (○ miss, ✕ hit, ⬛ sunk).

## 5. Deployment Shape (for reference)

- Single Node process (`apps/server`) serves REST, WS, and static
  frontend build.
- SQLite file on a persistent volume; backups out of scope for v1.
- Health endpoints for container orchestration.
- A future move to horizontal scale replaces `EventBus` with a Redis
  adapter and pins each game to one process by consistent hashing — no
  code outside `runtime/` should need to change.
