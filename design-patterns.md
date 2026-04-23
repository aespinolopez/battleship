# Battleship — Design Patterns

Companion to `spec.md`, `data-model.md`, `api-contracts.md`, and
`component-architecture.md`. Each pattern below names **what** we use,
**where** it lives, **why** it's the right fit for this system, and —
where useful — a small TypeScript sketch showing the shape.

## 1. Finite State Machine (Game Lifecycle)

**Where.** `apps/server/src/engine/stateMachine.ts`.
**Why.** Gameplay has a small, discrete set of phases and the rules about
what is legal in each phase are the most bug-prone part of the system.
Expressing it as an explicit FSM makes the legal transitions obvious in
one file and makes `WRONG_PHASE` a trivial, centrally-enforced error
(api-contracts §1.4).

**States** (matching `games.state` in data-model §3.3):

```
                     PLAYER_JOINED                 both PLACEMENT_SUBMITTED
WAITING_FOR_OPPONENT ─────────────▶ PLACING ──────────── (random first-move rolled) ──▶ IN_PROGRESS
        │                              │                                                   │
        │ HOST_CANCELLED_WAITING        │ RECONNECT_WINDOW_EXPIRED                          │ SHOT_FIRED → FLEET_SUNK
        │ (FR-2.5)                      │                                                   │ SHOTS_EXHAUSTED (both sides)
        │ 60-min janitor sweep          │ (opponent never shows before a retention cut)     │ GAME_TIME_LIMIT_REACHED
        │ (FR-2.6)                      │                                                   │ RECONNECT_WINDOW_EXPIRED (→ FORFEIT)
        ▼                               ▼                                                   ▼
                       ABANDONED                                                        FINISHED
```

Pause/resume do **not** change state. While paused, `games.paused_at` is
non-NULL and deadlines are cleared; the state remains `IN_PROGRESS` (or
`PLACING` — we pause `PLACING` too if a player disconnects mid-placement).

**Events** (union; see api-contracts §4 and data-model §4.2):

```ts
type GameEvent =
  | { type: 'GAME_CREATED';         hostPlayerId: string; config: GameConfig }
  | { type: 'PLAYER_JOINED';        playerId: string }
  | { type: 'HOST_CANCELLED_WAITING'; hostPlayerId: string }     // FR-2.5
  | { type: 'PLACEMENT_SUBMITTED';  playerId: string; ships: PlacedShip[] }  // may repeat until IN_PROGRESS (FR-4.5)
  | { type: 'SHOT_FIRED';           shooterPlayerId: string; x: number; y: number }
  | { type: 'TURN_TIMEOUT';         playerId: string }
  | { type: 'PLAYER_DISCONNECTED';  playerId: string }
  | { type: 'PLAYER_RECONNECTED';   playerId: string }
  | { type: 'RECONNECT_WINDOW_EXPIRED'; playerId: string }
  | { type: 'GAME_TIME_LIMIT_REACHED' };
```

**Reducer shape (pure; see NFR-8.3):**

```ts
type ReduceResult = {
  state: GameState;                // new aggregate
  effects: Effect[];               // intents the runtime must carry out
};

function reduce(state: GameState, event: GameEvent): ReduceResult;

type Effect =
  | { kind: 'PERSIST_EVENT'; event: GameEvent; seq: number }
  | { kind: 'BROADCAST'; recipients: 'ALL' | 'PLAYER'[]; payload: 'GAME_STATE' | 'TURN_STARTED' | 'GAME_ENDED' }
  | { kind: 'SCHEDULE_TURN_TIMER'; deadlineAt: number }
  | { kind: 'CANCEL_TURN_TIMER' }
  | { kind: 'SCHEDULE_FORFEIT_TIMER'; playerId: string; deadlineAt: number }
  | { kind: 'CANCEL_FORFEIT_TIMER'; playerId: string }
  | { kind: 'WRITE_LEADERBOARD_ENTRIES'; entries: LeaderboardEntry[] };
```

**Why effects-as-data.** Reducer stays pure → trivially testable and
replayable (we re-run every persisted input event from `game_events` and
assert we arrive at the same terminal state). The application service
interprets effects against real I/O — DB writes, timers, sockets — inside
the unit-of-work.

**Replay must filter to input events only (S23).** `game_events` stores
both input events (the reducer's `GameEvent` union) and derived events
(`SHOT_RESOLVED`, `SHIP_SUNK`, `GAME_PAUSED`, `GAME_RESUMED`, `GAME_ENDED`)
that are written as analytics side-effects. Feeding derived events back into
the reducer would either no-op or error. The replay test and the engine test
harness therefore filter to `event_type IN` the input-event set before
calling `reduce`. See data-model §4.2 for the definitive split.

## 2. Repository (Data Access)

**Where.** `apps/server/src/repositories/` and subfolder `sqlite/`.
**Why.** NFR-2.2 calls out a future swap to Postgres; we also want the
engine and services to be unit-testable without spinning up SQLite.
Repositories are **ports** (TypeScript interfaces); SQLite is one
**adapter**. An in-memory adapter is the second, used in tests.

```ts
// repositories/types.ts
export interface GameRepo {
  create(tx: Tx, g: NewGame): void;
  findWaiting(tx: Tx, limit: number): WaitingGame[];
  getAggregate(tx: Tx, gameId: string): GameAggregate | null;
  transitionState(tx: Tx, gameId: string, to: GameStateName, patch?: Partial<GameRow>): void;
  setTurn(tx: Tx, gameId: string, activePlayerId: string | null, deadlineAt: number | null, turnNumber: number): void;
  // ...
}
```

Every method takes a `Tx` so the service layer owns the boundary; a
repository never opens its own transaction. Methods are intention-revealing
(`transitionState`, `sunkShip`) and never leak `INSERT` / `UPDATE`
terminology.

## 3. Unit of Work

**Where.** `apps/server/src/repositories/unitOfWork.ts`.
**Why.** Every state change touches multiple tables (e.g. a shot updates
`shots`, `ship_cells`, `game_players`, `games`, `game_events`, and
`idempotency_keys`). We need them to succeed or fail together (NFR-3.3).

```ts
export interface UnitOfWork {
  run<T>(fn: (tx: Tx) => T): T;           // wraps BEGIN IMMEDIATE / COMMIT / ROLLBACK
}
```

A `Tx` is a thin handle over the driver's statement cache. Services look
like:

```ts
uow.run((tx) => {
  const game = gameRepo.getAggregate(tx, gameId);
  const { state, effects } = engine.apply(game, event);
  persistEffects(tx, effects);
  idempotencyRepo.put(tx, key, response);
  return response;
});
```

## 4. Strategy (Ships)

**Where.** `packages/shared/schemas/shipRegistry.ts` and
`apps/server/src/engine/ships/registry.ts`.
**Why.** NFR-8.1 demands new ship lengths be addable without editing
placement or hit-resolution code. In v1 all ships are **straight-line**
(S10) — the orientation set is `{'H','V'}` and the registry defines each
ship by its length.

```ts
export type ShipDefinition = {
  type: string;                 // 'SUBMARINE', 'DESTROYER', 'CRUISER', ...
  cellCount: number;            // 1, 2, 3, …
};

export const SHIP_REGISTRY: ShipDefinition[] = [
  { type: 'SUBMARINE', cellCount: 1 },
  { type: 'DESTROYER', cellCount: 2 },
  { type: 'CRUISER',   cellCount: 3 },
];
```

The placement validator materializes cells from `(anchor, orientation,
cellCount)`: for `H`, cells are `(x, y), (x+1, y), …`; for `V`, `(x, y),
(x, y+1), …`. Adding a `BATTLESHIP` (4 cells) or `CARRIER` (5 cells)
later is a one-line addition to the registry.

Non-linear shapes (L, T, square) are explicitly out of scope for v1 and
would require loosening the orientation set to all four rotations and
generalizing the validator to a list of relative offsets. This is
deliberately not done now.

## 5. Strategy + Composite (Scoring Rules)

**Where.** `apps/server/src/engine/rules/scoring/`.
**Why.** NFR-8.2 requires scoring rule tweaks to be additive. We model
scoring as a **composable pipeline** of small pure functions, each
deciding the delta for one dimension of play (hit, sink, streak, cost of
shot, win).

```ts
export type ScoringContext = {
  shooter: PlayerState;
  target:  PlayerState;
  outcome: 'MISS' | 'HIT' | 'SUNK' | 'TIMEOUT';
  sunkShipCellCount: number;     // 0 unless outcome == SUNK
  streakAfter: number;
};

export type ScoringRule = (ctx: ScoringContext) => number;   // returns delta

export const DEFAULT_RULES: ScoringRule[] = [
  hitRule,        // +10 if outcome in {HIT, SUNK}
  sinkRule,       // +25 if outcome == SUNK
  streakRule,     // +5 * (streak - 1) on continuation (HIT or SUNK)
  shotCostRule,   // -1 on every shot INCLUDING TIMEOUT (FR-5.5, FR-6.1)
];

export function scorePerShot(ctx: ScoringContext, rules = DEFAULT_RULES): number {
  return rules.reduce((acc, r) => acc + r(ctx), 0);
}

// Applied at end-of-game, NOT per-shot (B3, FR-6.1).
// Fires on any win path: fleet sunk, shots exhausted, time limit, forfeit.
// Does not fire on draw.
export function applyEndOfGameBonus(state: GameState): GameState {
  const winnerId = state.winnerPlayerId;
  if (!winnerId) return state;                   // draw or still live
  const winner = state.players[winnerId];
  return { ...state, players: { ...state.players, [winnerId]: { ...winner, score: winner.score + 50 } } };
}
```

Each rule is independently testable. Tournament mode can later inject a
different rule list without touching the engine.

**Why the split.** Earlier versions fused the `+50` win bonus into the
per-shot pipeline gated on `isGameWinningShot`. That missed wins that
never involved a shot (time limit, forfeit, mutual shot-exhaustion
decided by tiebreaker). Moving the bonus to end-of-game makes FR-6.1's
"+50 for winning the game" a single invariant with a single application
site.

## 6. Projector (Per-Recipient View / Redaction)

**Where.** `apps/server/src/engine/view/gameViewProjector.ts`.
**Why.** NFR-4.1 is a security property: a single place must produce the
client payload, and that place must prove it never includes the
opponent's un-sunk ship cells. Centralizing projection makes the "hidden
information" test (api-contracts §8) a one-liner.

```ts
export function projectGameView(
  state: GameState,
  forPlayerId: string,
): GameView {
  const you = state.players[forPlayerId];
  const opp = state.players[otherPlayer(state, forPlayerId)];

  return {
    /* ... */
    opponent: {
      /* ... */
      board: {
        size: state.config.boardSize,
        outgoingShots: you.outgoingShots,                          // shots YOU fired
        revealedSunkShips: opp.ships
          .filter((s) => s.sunk)
          .map((s) => ({ shipType: s.type, cells: s.cells })),     // ONLY sunk ships
      },
    },
  };
}
```

A projector test constructs a state where the opponent has un-sunk
ships, projects, and asserts every `cell` in the serialized payload is
either "no ship" or belongs to a ship whose `sunk=true`.

## 7. Command / Action with Idempotency Key

**Where.** `apps/server/src/http/middleware/idempotency.ts` +
`ws/handlers/*`.
**Why.** FR-10.1: flaky networks mean clients retry. We make retries
safe by keying a dedup table on `(gameId, playerId, actionId)` and
returning the cached response on hit.

```ts
type Command =
  | { actionId: string; kind: 'CREATE_GAME'; config: GameConfig }
  | { actionId: string; kind: 'JOIN_GAME'; gameId: string }
  | { actionId: string; kind: 'SUBMIT_PLACEMENT'; gameId: string; ships: PlacedShip[] }
  | { actionId: string; kind: 'FIRE_SHOT'; gameId: string; x: number; y: number };
```

Commands are the unit of rate-limiting (NFR-4.3) and idempotency. The
mapping from transport (REST/WS) to command is thin: each handler
constructs a `Command` and hands it to the service.

## 8. Observer / Pub-Sub (Real-Time Broadcast)

**Where.** `apps/server/src/runtime/EventBus.ts` + Socket.IO rooms.
**Why.** Multiple subscribers (two game seats, future spectators, lobby
list) react to the same events. A local pub/sub decouples the GameService
(publisher) from the broadcaster (subscriber). NFR-2.1 mentions a future
Redis adapter: `EventBus` is an interface with a v1 in-process impl and
an intentional seam for that swap.

```ts
export interface EventBus {
  publish(topic: string, payload: unknown): void;
  subscribe(topic: string, fn: (payload: unknown) => void): Unsubscribe;
}
```

Topics:
- `lobby.gameCreated`, `lobby.gameUpdated`, `lobby.gameRemoved`
- `game.<id>.stateChanged`, `game.<id>.turnStarted`, `game.<id>.ended`

## 9. Actor-Like Runtime (One Game, One Owner)

**Where.** `apps/server/src/runtime/GameRuntime.ts`.
**Why.** A game has mutable runtime state (timers, socket membership)
that is easiest to reason about if **exactly one code path** touches it at
a time per game. We model each active game as a lightweight actor: a
FIFO work queue, a single consumer, and exclusive ownership of its turn
timer, disconnect timer, and room membership. Two shots for the same
game can never interleave.

```ts
class GameRuntime {
  constructor(private gameId: string, /* deps */) {}
  private queue = new AsyncQueue<Command>();

  async enqueue(cmd: Command): Promise<Result> { /* ... */ }
  private async loop() {
    for await (const cmd of this.queue) {
      await this.handle(cmd);
    }
  }
  // owns: turnTimer, forfeitTimers, socketRoom
}
```

The `GameRuntimeRegistry` maps `gameId → GameRuntime`, instantiating on
first access and evicting when the game reaches a terminal state.

**Event-ordering rule for simultaneous triggers (B9).** The FIFO queue
serializes all commands, but two OS-level events can arrive in
non-deterministic order when they fire "at the same time":

- *`TURN_TIMEOUT` vs `PLAYER_DISCONNECTED` for the same player.* The
  disconnect handler MUST enqueue `PLAYER_DISCONNECTED` immediately on
  socket-close detection, ahead of any pending `TURN_TIMEOUT` for that
  player that may be sitting in the queue. Concretely: when
  `TurnTimer.onExpire` fires, it checks whether the player is already
  flagged as disconnected in the current `GameState`; if so, it
  discards the `TURN_TIMEOUT` event silently. Disconnect always wins
  (FR-8.1).

- *Last shot that simultaneously sinks the fleet and exhausts shots.*
  Both end-condition predicates fire in the same `reduce` call.
  `detectFleetWipe` is evaluated before `detectShotsExhausted` in the
  `PREDICATES` array (design-patterns §15), so the resolution is
  `endReason='FLEET_SUNK'`. No special runtime logic required — the
  ordering in the predicate list is the specification (FR-5.6).

- *Both players disconnect simultaneously.* Two `PLAYER_DISCONNECTED`
  events enter the queue; two `DisconnectTimer` handles are started.
  When the first grace window expires a `RECONNECT_WINDOW_EXPIRED`
  event is enqueued. The reducer checks whether the **other** player is
  also disconnected; if so, `endReason` is set to `'DOUBLE_FORFEIT'`,
  `winnerPlayerId` is `null`, and both leaderboard entries receive
  `outcome='DRAW'` (FR-8.6). The second timer is cancelled.

## 10. Factory (Matchmaker Strategy)

**Where.** `apps/server/src/services/MatchmakerService.ts`.
**Why.** Section 4 of `spec.md` promises tournament/queue mode without
rewrites. The lobby service depends on a `Matchmaker` interface; v1 wires
`ManualMatchmaker`; future v2 wires `QueueMatchmaker`.

```ts
export interface Matchmaker {
  createGame(host: PlayerId, config: GameConfig): Promise<GameId>;
  joinGame(gameId: GameId, player: PlayerId): Promise<SeatAssignment>;
  // future QueueMatchmaker adds: enqueue(player, preferences) → SeatAssignment
}
```

## 11. Strategy (Identity Provider)

**Where.** `apps/server/src/services/IdentityService.ts`.
**Why.** `spec.md` §4 keeps auth pluggable:

```ts
export interface IdentityProvider {
  resolveOrCreate(input: IdentityInput): Promise<Identity>;
  // v1 NicknameIdentityProvider: input = { nickname }
  // future AccountIdentityProvider: input = { email, password } or OAuth token
}
```

Everything downstream keyed on the stable `playerId`; the swap is
invisible outside this boundary.

## 12. Ports & Adapters (Clock & Rng)

**Where.** `apps/server/src/infra/clock.ts`, `infra/rng.ts`.
**Why.** Engine purity (§1) needs time and randomness to be injectable.

```ts
export interface Clock { now(): number; }
export interface Rng   { next(): number; pick<T>(xs: readonly T[]): T; }
```

Tests pass a frozen clock and a seeded RNG, so the "random first move"
(FR-3.7) and "randomize placement" (FR-4.4) are deterministic under test.

## 13. Aggregate (DDD)

**Where.** `GameAggregate` in `engine/types.ts`.
**Why.** A game is a natural transactional boundary: all of its
sub-entities (players, ships, ship cells, shots, events) are loaded and
mutated together. Treating it as an aggregate gives a single place to
enforce invariants and a single `GameRepo.getAggregate` loader.

```ts
type GameAggregate = {
  game: GameRow;
  players: Record<PlayerId, GamePlayerRow>;
  ships: ShipRow[];              // includes ship_cells
  shots: ShotRow[];
  nextEventSeq: number;
};
```

No other repo boundary crosses the aggregate; `LeaderboardRepo` is a
read model populated at game end and queried independently.

## 14. Builder (Placement Randomizer)

**Where.** `apps/server/src/engine/ships/placementRandomizer.ts`.
**Why.** FR-4.4 needs legal random placements; this is classic
backtracking. Encapsulating it as a builder that takes a board size, a
fleet, an adjacency rule, and an `Rng` keeps the rule changes localized.

## 15. Template Method (End-of-Game Resolution)

**Where.** `engine/rules/endConditions.ts`.
**Why.** FR-5.6 lists four termination predicates; three of them share the
same tiebreaker ladder (ships sunk → cells hit → fewer shots → draw). A
template method runs the shared tiebreaker while sub-cases provide the
termination predicate:

```ts
const PREDICATES: Array<(s: GameState) => EndCandidate | null> = [
  detectFleetWipe,       // FR-5.6 (a) — no tiebreaker needed
  detectShotsExhausted,  // FR-5.6 (b) & (c)
  detectTimeLimit,       // FR-5.6 (d)
  detectForfeit,         // FR-8.3 — winner set by disconnect, no tiebreaker
];

// FR-5.6 ladder: ships fully sunk desc → cells hit desc → fewer shots asc → draw.
function applyTiebreakers(cand: EndCandidate, s: GameState): Resolution {
  const [a, b] = Object.values(s.players);
  const cmp =
       sign(a.shipsSunk - b.shipsSunk)        // more sinks wins
    || sign(a.cellsHit  - b.cellsHit)         // more damage wins
    || sign(b.shotsTaken - a.shotsTaken);     // fewer shots wins
  if (cmp === 0) return { endReason: cand.endReason, winnerId: null };
  return { endReason: cand.endReason, winnerId: cmp > 0 ? a.id : b.id };
}

export function resolveEnd(state: GameState): Resolution | null {
  for (const p of PREDICATES) {
    const cand = p(state);
    if (cand) {
      const resolution = cand.skipTiebreakers ? cand : applyTiebreakers(cand, state);
      return resolution;
    }
  }
  return null;
}
```

**Win bonus application (B3).** Whenever `resolveEnd` returns a
`Resolution` with `winnerId != null`, the service layer calls
`applyEndOfGameBonus` (§5) to credit +50 to the winner. This runs on all
four termination paths (including forfeit), giving FR-6.1 a single
application site.

**Forfeit is not a shot (N8).** `detectForfeit` sets
`skipTiebreakers: true` because the winner is already determined by the
disconnect event; `shots_taken`, `hits`, etc. from the forfeit loser's
**unplayed** turns are never synthesized. Their counters reflect only
turns they actually took, which is exactly what FR-8.3 asks for.

## 16. Middleware / Chain of Responsibility (HTTP and WS)

**Where.** Express/Fastify middleware + Socket.IO middleware.
**Why.** Cross-cutting concerns (session resolution, CSRF, rate limit,
idempotency, error mapping, logging) compose cleanly as a chain. Each
link has one job. The same chain applies to both transports; the WS
chain is implemented as a `socket.use(fn)` stack with matching signatures.

## 17. Specification / Validator (zod schemas)

**Where.** `packages/shared/schemas/`.
**Why.** Shared zod schemas double as the REST/WS input validators
(NFR-4.2) and as generators for the TypeScript types used by both sides.
One source of truth; violations translate to `VALIDATION_ERROR` with
the zod issues in `details`.

## 18. Event Sourcing (Lightweight)

**Where.** `game_events` table + `engine/stateMachine.ts`.
**Why.** We don't commit to full event sourcing (the materialized
aggregate is still the live read model) but the append-only event log
gives us replay, audit, and a future "review this game" feature
essentially for free. NFR-8.3's "easy to replay from the event log" is
satisfied by one unit test:

```ts
test('replaying event log converges on the same terminal state', () => {
  // S23: filter to input events only; derived events (SHOT_RESOLVED, SHIP_SUNK, etc.)
  // are analytics side-effects and must NOT be fed back into the reducer.
  const allEvents = repo.loadAllEvents(gameId);
  const inputEvents = allEvents.filter(e => INPUT_EVENT_TYPES.has(e.event_type));
  const rebuilt = inputEvents.reduce(reduce, initialState);
  expect(rebuilt).toEqual(liveAggregate);
});
```

## 19. Null Object (Pre-Opponent Game)

**Where.** `GameView.opponent` while `state === 'WAITING_FOR_OPPONENT'`.
**Why.** Avoids branching in the UI. The projector emits a stable
"empty opponent" with `playerId: null, nickname: null, connected: false,
board: emptyBoard(size)`. The game screen's shape is identical across
states; only its contents change.

## 20. Retry with Backoff + Circuit (Client Socket)

**Where.** `apps/web/src/net/socketClient.ts`.
**Why.** FR-8 demands reconnect inside 60s. Socket.IO's built-in
exponential backoff is configured to cap at ~5s and emit a
`game:opponentDisconnected`-style UX state locally while reconnecting.
If the server returns `SESSION_REQUIRED` on reconnect, the client bails
out of retry and routes back to the nickname screen.

---

## Summary Matrix

| Pattern | Lives in | Serves requirement |
|---|---|---|
| State machine | `engine/stateMachine.ts` | FR-4.5, FR-5, NFR-8.3 |
| Repository | `repositories/*` | NFR-2.2 |
| Unit of Work | `repositories/unitOfWork.ts` | NFR-3.2, NFR-3.3 |
| Strategy (ships) | `shared/schemas/shipRegistry.ts` | NFR-8.1 |
| Strategy + Composite (per-shot scoring) | `engine/rules/scoring/` | FR-6.1 (per-shot rules), NFR-8.2 |
| Template method (end + win bonus) | `engine/rules/endConditions.ts` | FR-5.6, FR-6.1 (+50 bonus), FR-8.3 |
| Projector | `engine/view/gameViewProjector.ts` | NFR-4.1, FR-5.2 |
| Command + idempotency | `http/middleware/idempotency.ts` | FR-10.1 |
| Observer / pub-sub | `runtime/EventBus.ts` | FR-2.4, NFR-2.1 |
| Actor runtime | `runtime/GameRuntime.ts` | FR-10.3, NFR-3.3 |
| Matchmaker factory | `services/MatchmakerService.ts` | Spec §4 (tournaments) |
| Identity provider | `services/IdentityService.ts` | Spec §4 (accounts) |
| Clock / Rng ports | `infra/clock.ts`, `infra/rng.ts` | NFR-7.1, NFR-7.4 |
| Aggregate | `engine/types.ts` | NFR-3.3 |
| Builder (random placement) | `engine/ships/placementRandomizer.ts` | FR-4.4 |
| Middleware chain | `http/middleware/*`, `ws/handlers/*` | NFR-4.2, NFR-4.3, NFR-5.1 |
| zod validator | `shared/schemas/*` | NFR-4.2 |
| Event log | `game_events` | NFR-3.2, NFR-8.3 |
| Null object | `projectGameView` | UX simplicity |
| Retry/backoff | `web/src/net/socketClient.ts` | FR-8 |
