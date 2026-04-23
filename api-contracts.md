# Battleship — API & Event Contracts

Companion to `spec.md` and `data-model.md`. Defines the two transport
surfaces:

- **REST** (HTTP/JSON) for actions that are convenient as request/response:
  identity, lobby reads, game creation, leaderboard, health. Cacheable and
  easy to curl.
- **WebSocket** (Socket.IO, one namespace `/ws`) for real-time, bidirectional
  gameplay: lobby updates, placement, shots, state broadcasts, disconnect
  signalling.

## 1. Cross-Cutting Rules

### 1.1 Envelopes

**REST success**

```json
{ "ok": true, "data": { /* endpoint-specific */ } }
```

**REST error**

```json
{
  "ok": false,
  "error": {
    "code": "GAME_FULL",
    "message": "Esta partida ya tiene dos jugadores.",
    "details": { "gameId": "01HW..." }
  }
}
```

HTTP status mirrors the class of error (400 validation, 401 auth, 403
forbidden, 404 not found, 409 conflict, 429 rate-limited, 500 server).

**WebSocket event**

Socket.IO events carry a single JSON argument with the same envelope shape
for server→client push, and an ack callback for client→server requests:

```ts
socket.emit('shot:fire', { gameId, actionId, x, y }, (resp) => {
  // resp is { ok: true, data: {...} } or { ok: false, error: {...} }
});
```

### 1.2 Idempotency (FR-10.1)

Every mutating action (REST or WS) carries a client-generated `actionId`
(ULID). The server keys dedup on **`(playerId, actionId)`** via
`idempotency_keys` — the same scheme for both pre-game commands
(`CREATE_GAME`, `CANCEL_WAITING_GAME`) and in-game commands
(`SUBMIT_PLACEMENT`, `FIRE_SHOT`). A retry with the same `actionId` returns
the cached response byte-identically, with `X-Idempotent-Replay: true` as a
response header. For REST, clients may pass the header
`Idempotency-Key: <actionId>` instead of an `actionId` body field.

**`actionId` length constraint (N15).** The zod schema caps `actionId` at
**64 characters** (a ULID is exactly 26 chars; the cap provides a safe
margin while preventing maliciously large payloads from abusing the
idempotency dedup table). Values exceeding 64 chars are rejected with
`VALIDATION_ERROR` before reaching the idempotency middleware.

### 1.3 Authentication

Every authenticated request carries the session via the **HttpOnly cookie**
`bs_sid`. REST picks it up from the `Cookie` header; Socket.IO picks it up
from the WS upgrade request. Since the app is served same-origin, this
cookie works for both transports — no `Authorization` header or localStorage
fallback is needed.

The server resolves `sessionId → playerId` via `sessions` and attaches
`req.player` / `socket.data.player`. Anonymous reads (leaderboard, lobby
snapshot, health) don't require a session.

### 1.4 Error Codes

Stable, machine-readable. Translations live client-side.

| Code | HTTP | Meaning |
|---|---|---|
| `VALIDATION_ERROR` | 400 | Schema validation failed (details carry the zod issues). |
| `NICKNAME_TAKEN` | 409 | Nickname currently held by another **connected** user (FR-1.1). |
| `NICKNAME_INVALID` | 400 | Length/charset rule failed. |
| `SESSION_REQUIRED` | 401 | Missing / expired session. |
| `CSRF_INVALID` | 401 | Missing or mismatched `X-CSRF-Token` header (see §1.5). |
| `NOT_PLAYER_IN_GAME` | 403 | Session holder isn't a seat in this game. |
| `NOT_GAME_HOST` | 403 | Action requires the host seat (e.g., `DELETE /api/games/:id`). |
| `WRONG_PHASE` | 409 | Action not valid for the game's current state. |
| `NOT_YOUR_TURN` | 409 | Shot from a non-active player. |
| `CELL_ALREADY_FIRED` | 409 | Duplicate coordinate. |
| `OUT_OF_SHOTS` | 409 | Shooter has no shots remaining. |
| `GAME_FULL` | 409 | Joining a game that already has two players. |
| `GAME_NOT_FOUND` | 404 | Unknown `gameId`. |
| `CANNOT_JOIN_OWN_GAME` | 409 | Host attempted to join their own waiting game (FR-2.8). |
| `ALREADY_IN_GAME` | 409 | Session already holds an active game (FR-2.7). |
| `FLEET_TOO_LARGE` | 400 | Fleet exceeds 30% footprint (FR-3.3). |
| `SHOTS_BELOW_MIN` | 400 | `maxShotsPerPlayer` below the hard minimum (FR-3.4). |
| `CONFIG_INVALID` | 400 | Any other config rule broke. |
| `PLACEMENT_INVALID` | 400 | Ship overlap or out-of-bounds. |
| `GAME_PAUSED` | 409 | Shot rejected because game is currently paused (disconnect grace window active — S19). |
| `RATE_LIMITED` | 429 | Per-session rate limit hit (NFR-4.3). |
| `INTERNAL` | 500 | Unhandled; correlation id in details. |

**Informational response (not an error).** An idempotent replay returns the
original cached response with `ok: true` and its unchanged `data` payload,
plus a header `X-Idempotent-Replay: true` so observability can distinguish
first executions from retries.

### 1.5 CSRF (for REST mutations)

**Double-submit cookie**, the standard stateless pattern for same-origin
SPAs:

- On `POST /api/session` the server issues two cookies **with identical `Max-Age` / `Expires` values, both tied to `sessions.expires_at` (N10)**:
  - `bs_sid=<opaque>; HttpOnly; Secure; SameSite=Lax; Path=/; Expires=<sessions.expires_at>`
  - `bs_csrf=<256-bit random>; Secure; SameSite=Lax; Path=/; Expires=<sessions.expires_at>`   (**not** HttpOnly — JS reads it)

  Keeping both expiries in sync prevents the CSRF cookie from outliving its session (which would produce confusing `SESSION_REQUIRED` + `CSRF_INVALID` double errors on the next request).
- On every mutating REST request (`POST`, `PUT`, `PATCH`, `DELETE`), the
  client sends `X-CSRF-Token: <bs_csrf value>`. Middleware verifies header
  equals cookie; unequal / missing → `401 CSRF_INVALID`.
- `GET` / `HEAD` requests require no token.
- WebSocket is exempt: the Socket.IO handshake is a same-origin upgrade with
  the session cookie attached; CORS (`io.origins()`) is locked to the app
  origin (NFR-4.4). Classic "GET-triggered CSRF" does not apply.
- `bs_csrf` rotates on logout or explicit rotation; it's not single-use.

## 2. REST Endpoints

Base path: `/api`. JSON only. CSRF token required for mutations (NFR-4.4).

### 2.1 Identity

#### `POST /api/session`

Create or refresh a session for a nickname (FR-1.1). First step any client
takes.

Request:

```json
{ "nickname": "Andres" }
```

Response (201 on new, 200 on refresh of existing):

```json
{
  "ok": true,
  "data": {
    "playerId": "01HW8N...",
    "sessionId": "sess_5b3f...",
    "nickname": "Andres",
    "expiresAt": 1761012345000
  }
}
```

Side-effect: sets `Set-Cookie: bs_sid=sess_5b3f…; HttpOnly; SameSite=Lax; Secure`.

Errors: `NICKNAME_TAKEN`, `NICKNAME_INVALID`.

#### `GET /api/session`

Returns the current session if valid. Used on app boot to decide whether to
show the nickname screen.

#### `DELETE /api/session`

Logs out (clears cookie, deletes row). Also broadcast by the server when the
corresponding WS disconnects past the grace window.

### 2.2 Lobby

#### `GET /api/games?status=waiting&limit=200`

Returns open games. Satisfies the initial render of `/lobby`; subsequent
updates come over WS (§3.3).

```json
{
  "ok": true,
  "data": {
    "games": [
      {
        "gameId": "01HW...",
        "hostNickname": "Andres",
        "boardSize": 8,
        "fleet": [{ "shipType": "SUBMARINE", "count": 2 }, ...],
        "maxShotsPerPlayer": 30,
        "turnTimerSec": 30,
        "createdAt": 1761010000000
      }
    ]
  }
}
```

#### `POST /api/games`

Create a new game (FR-2.2). Host seat is assigned to the caller.

Request:

```json
{
  "actionId": "01HW...",
  "config": {
    "boardSize": 8,
    "fleet": [{ "shipType": "SUBMARINE", "count": 2 }, { "shipType": "DESTROYER", "count": 2 }, { "shipType": "CRUISER", "count": 1 }],
    "maxShotsPerPlayer": 30,
    "turnTimerSec": 30,
    "gameTimeLimitSec": 900,
    "firstMove": "random"
  }
}
```

Response:

```json
{ "ok": true, "data": { "gameId": "01HW...", "state": "WAITING_FOR_OPPONENT", "joinUrl": "/game/01HW..." } }
```

Errors: `VALIDATION_ERROR`, `FLEET_TOO_LARGE`, `SHOTS_BELOW_MIN`,
`CONFIG_INVALID`, `ALREADY_IN_GAME` (FR-2.7), `RATE_LIMITED`.

#### `POST /api/games/:gameId/join`

Take the opponent seat (FR-2.3). Atomic per `gameId` (FR-10.3).

**Auto-cancel waiting game (B12 / FR-2.7).** If the caller already holds a
`WAITING_FOR_OPPONENT` game, the server automatically cancels it (identical
effect to `DELETE /api/games/:id`) before completing the join. The lobby room
receives a standard `lobby:gameRemoved { reason:'HOST_CANCELLED' }` push; the
caller receives no separate notification. If the caller's active game is in
`PLACING` or `IN_PROGRESS`, the request is rejected with `ALREADY_IN_GAME`
as usual.

Request:

```json
{ "actionId": "01HW..." }
```

Response:

```json
{
  "ok": true,
  "data": {
    "gameId": "01HW...",
    "seat": "OPPONENT",
    "state": "PLACING",
    "autoCancelledGameId": "01HW..."   // present only if a waiting game was auto-cancelled
  }
}
```

Errors: `GAME_NOT_FOUND`, `GAME_FULL`, `WRONG_PHASE`, `CANNOT_JOIN_OWN_GAME`
(FR-2.8), `ALREADY_IN_GAME` (FR-2.7).

#### `DELETE /api/games/:gameId`

Cancel a waiting game (FR-2.5). Only the **host** may call; only allowed
while the game is in `WAITING_FOR_OPPONENT`. The game transitions to
`ABANDONED` with `end_reason='HOST_CANCELLED'` and disappears from the
lobby.

**Multi-tab broadcast (S25).** On success the server emits:
- `lobby:gameRemoved { gameId, reason:'HOST_CANCELLED' }` → to the `lobby` room (all lobby subscribers).
- `game:state { state:'ABANDONED', endReason:'HOST_CANCELLED' }` → to the `game:<gameId>` room.

The second push handles the case where the host has navigated to `/game/:id`
in a second tab (or another connected client holds the game room) — that
tab/client receives the state change without polling.

Request: headers only (`X-CSRF-Token`, `Idempotency-Key`).

Response:

```json
{ "ok": true, "data": { "gameId": "01HW...", "state": "ABANDONED" } }
```

Errors: `GAME_NOT_FOUND`, `NOT_GAME_HOST`, `WRONG_PHASE`.

#### `GET /api/games/:gameId`

Fetch a game's public metadata (used when deep-linking `/game/:gameId` from
a cold client, before the WS handshake completes). Returns only what the
caller is entitled to see — i.e., no ship positions for the opponent.

### 2.3 Leaderboard

#### `GET /api/leaderboard?boardSize=&configHash=&limit=100`

Unauthenticated (FR-7.3). All filters optional.

```json
{
  "ok": true,
  "data": {
    "entries": [
      {
        "rank": 1,
        "nickname": "Andres",
        "score": 412,
        "shotsTaken": 41,
        "hits": 20,
        "shipsSunk": 3,
        "bestStreak": 7,
        "outcome": "WIN",           // 'WIN'|'LOSS'|'DRAW'|'FORFEIT_WIN'|'FORFEIT_LOSS'
        "endReason": "FLEET_SUNK",  // games.end_reason — lets analytics distinguish draw types (N12)
        "boardSize": 8,
        "configHash": "ab12...",
        "endedAt": 1761000000000,
        "gameId": "01HW..."
      }
    ],
    "total": 100,
    "filters": { "boardSize": null, "configHash": null }
  }
}
```

### 2.4 Config Helpers

#### `GET /api/config/ship-registry`

Exposes the declarative ship registry (NFR-8.1) so the client renders
placement UI without hardcoding ship lengths.

```json
{
  "ok": true,
  "data": {
    "ships": [
      { "type": "SUBMARINE", "cellCount": 1, "shape": [[0,0]] },
      { "type": "DESTROYER", "cellCount": 2, "shape": [[0,0],[1,0]] },
      { "type": "CRUISER",   "cellCount": 3, "shape": [[0,0],[1,0],[2,0]] }
    ],
    "maxFootprintRatio": 0.30
  }
}
```

### 2.5 Health / Observability

- `GET /healthz` → `200 OK` plain text.
- `GET /readyz` → checks DB reachable + migrations up-to-date.
- `GET /metrics` → Prometheus text (NFR-5.2).

### 2.6 Rate Limits (NFR-4.3)

Enforced by a middleware keyed on `sessionId`:

- `POST /api/session`: 10/min
- `POST /api/games`: 5/min
- `POST /api/games/:id/join`: 20/min
- `DELETE /api/games/:id`: 20/min
- `GET /api/games?...`: 60/min (manual refresh only; lobby updates arrive by WS push, which has no rate limit)
- `shot:fire` (WS): 10/sec per session (defensive — normal play is gated by the 30s turn timer)
- `placement:submit` (WS): 10/min per session (re-submittable but not a hot path — S24)
- `placement:randomize` (WS): 30/min per session (cheap compute but a DoS vector — S24)
- `game:join` / `lobby:subscribe` (WS): 30/min per session (prevents tab-spam noise — S24)

429 responses carry `Retry-After` and `details.retryAfterMs`.
WS rate-limit violations are ack'd with `{ ok: false, error: { code: 'RATE_LIMITED', ... } }`; the socket is not closed.

## 3. WebSocket Contracts (Socket.IO)

Single namespace `/ws`. Rooms keyed by:

- `lobby` — everyone on `/lobby`.
- `game:<gameId>` — the two seated players (and, later, spectators).

### 3.1 Handshake

Client opens WS with the session cookie present. The server reads `bs_sid`
from the handshake, looks up the session, and attaches `socket.data.player`.
If the session is invalid the server closes with a `connect_error` whose
payload is `{ code: 'SESSION_REQUIRED' }`.

Immediately after authenticating, the server emits:

- **S→C** `server:hello`
  - Payload: `{ protocolVersion: 1, serverTimeMs: 1761012345000, playerId: "01HW..." }`
  - The client refuses to proceed on `protocolVersion` mismatch and prompts
    the user to refresh. `serverTimeMs` lets the client estimate clock skew
    for deadline countdowns.

On open, the client explicitly joins the rooms it cares about:

```ts
socket.emit('lobby:subscribe');               // client → server
socket.emit('game:join', { gameId }, ack);    // client → server
```

### 3.2 Event Naming

Colon-namespaced, always `<domain>:<verb>`. Client → server verbs are
imperatives (`fire`, `place`, `ready`). Server → client events are past-
tense or pushes (`state`, `updated`, `ended`).

### 3.3 Lobby Events

- **C→S** `lobby:subscribe` — join the `lobby` room. Ack returns the current
  waiting list (same shape as `GET /api/games`).
- **C→S** `lobby:unsubscribe` — leave the room.
- **S→C** `lobby:gameCreated` — `{ game: LobbyGame }`
- **S→C** `lobby:gameUpdated` — `{ gameId, patch: Partial<LobbyGame> }`
- **S→C** `lobby:gameRemoved` — `{ gameId, reason: 'JOINED'|'HOST_CANCELLED'|'ABANDONED_WAITING'|'ENDED' }`
- **S→C** `notice:gameAbandoned` — `{ gameId, reason: 'ABANDONED_WAITING' }` (N14)
  - Sent directly to the host's socket when the 60-minute janitor sweep
    (FR-2.6) abandons a game the host created. The host may have navigated
    away from the lobby and is not subscribed to the `lobby` room, so the
    standard `lobby:gameRemoved` would not reach them. This targeted push
    lets the client reset its "my waiting game" UI state regardless of
    which page the host is on. Clients that are not the game host should
    ignore this event.

### 3.4 Game Lifecycle Events

- **C→S** `game:join`
  - Request: `{ gameId }`
  - Ack: `{ ok: true, data: { state: GameView } }`
  - Errors: `GAME_NOT_FOUND`, `NOT_PLAYER_IN_GAME`, `GAME_FULL`.
- **C→S** `game:leave`
  - Request: `{ gameId }`. The server treats this as an intentional
    disconnect — no grace window.

- **S→C** `game:state` — **the one authoritative state broadcast**
  - Payload: `GameView` (see §4.1) — the recipient's personalized view.
  - Emitted on every state transition and after reconnect.

- **S→C** `game:opponentDisconnected`
  - `{ playerId, gracePeriodMs, willEndAt }` (FR-8.4)
  - Accompanied by a `game:state` whose `pause` field is populated.
- **S→C** `game:opponentReconnected`
  - `{ playerId }`
  - Accompanied by a `game:state` whose `pause` field is cleared; turn and
    game deadlines are recomputed and the client re-arms its timers from
    them.

### 3.5 Placement Events (Phase `PLACING`)

- **C→S** `placement:submit`
  - Request:

    ```json
    {
      "actionId": "01HW...",
      "gameId": "01HW...",
      "ships": [
        { "shipType": "SUBMARINE", "anchor": { "x": 0, "y": 0 }, "orientation": "H" },
        { "shipType": "DESTROYER", "anchor": { "x": 2, "y": 0 }, "orientation": "V" }
      ]
    }
    ```
  - Ack: `{ ok: true, data: { ready: true } }`
  - Errors: `PLACEMENT_INVALID`, `WRONG_PHASE`.
  - Effect: marks this player `ready=1`. When both are ready the server
    transitions to `IN_PROGRESS` and broadcasts `game:state`.

- **C→S** `placement:randomize` (convenience, server-side randomization
  FR-4.4)
  - Request: `{ gameId }`
  - Ack: `{ ok: true, data: { ships: [...] } }` — client can accept-and-
    submit or keep editing.

### 3.6 Gameplay Events (Phase `IN_PROGRESS`)

- **C→S** `shot:fire`
  - Request: `{ actionId, gameId, x, y }`
  - Ack:

    ```json
    {
      "ok": true,
      "data": {
        "outcome": "HIT",
        "sunkShip": null,
        "scoreDelta": 10,
        "streakAfter": 3
      }
    }
    ```
    On sink: `"outcome": "SUNK"` and `sunkShip` contains the ship's cells
    so the client reveals it.
  - **Shot-validation error priority (S19).** When a single shot request
    fails multiple checks, the server returns the **first** failure in this
    ordered list (subsequent checks are not evaluated):
    1. `SESSION_REQUIRED` — no valid session
    2. `NOT_PLAYER_IN_GAME` — caller is not a seat in this game
    3. `WRONG_PHASE` — game is not `IN_PROGRESS`
    4. `GAME_PAUSED` — game is currently paused (disconnect grace window active)
    5. `NOT_YOUR_TURN` — caller is not the active player
    6. `OUT_OF_SHOTS` — caller has no shots remaining
    7. `VALIDATION_ERROR` — coordinates outside board bounds (x or y < 0 or ≥ boardSize)
    8. `CELL_ALREADY_FIRED` — that cell was already fired upon

    Consistent ordering matters for client UX: "why did this fail?" should
    have a single, deterministic answer.
  - Errors: `SESSION_REQUIRED`, `NOT_PLAYER_IN_GAME`, `WRONG_PHASE`,
    `GAME_PAUSED` (new — see §1.4), `NOT_YOUR_TURN`, `OUT_OF_SHOTS`,
    `VALIDATION_ERROR`, `CELL_ALREADY_FIRED`.
  - Side-effect: server broadcasts `game:state` to both seats, each with
    their personalized view (NFR-4.1).

- **S→C** `turn:started` — `{ playerId, turnNumber, deadlineAt }` (a
  convenience event so clients can start the timer UI without recomputing
  from `game:state`).
- **S→C** `turn:timedOut` — `{ playerId, turnNumber }` (emitted alongside
  the `game:state` that reflects the auto-miss, FR-5.5).

### 3.7 End-of-Game Events

- **S→C** `game:ended`
  - Payload:

    ```json
    {
      "gameId": "01HW...",
      "endReason": "FLEET_SUNK",
      "winnerPlayerId": "01HW...",    // null on any draw (DOUBLE_FORFEIT or tiebreaker draw)
      "finalBoards": {
        "<playerId>": { "ships": [{ "cells": [[0,0],[1,0]] }, ...] }
      },
      "scores": { "<playerId>": 412, "<otherPlayerId>": 150 },
      "leaderboardEntryIds": ["01HW...", "01HW..."]
      // leaderboardEntryIds is [] for ABANDONED outcomes (FORFEIT_PLACING, DOUBLE_FORFEIT
      // that fired during PLACING, etc.) per FR-6.3 / FR-8.3.
    }
    ```

  - `endReason` values: `'FLEET_SUNK' | 'SHOTS_EXHAUSTED' | 'TIME_LIMIT' | 'FORFEIT' | 'FORFEIT_PLACING' | 'DOUBLE_FORFEIT' | 'DRAW' | 'HOST_CANCELLED' | 'ABANDONED_WAITING'`

  - **Ordering guarantee (S17).** `game:ended` is always emitted *after* the
    `game:state` that carries the final `SUNK` outcome. The client MUST
    delay rendering the end-of-game overlay until any in-progress `SHIP_SUNK`
    animation in its queue has completed (see component-architecture §4).

  - **Pause-clearing semantics (N13).** Receipt of `game:ended` implicitly
    clears any pause state — the client MUST dismiss the `PauseBanner` and
    show the end-of-game overlay, never both simultaneously.

  - Emitted once. Ship positions for both sides are included (NFR-4.1
    permits this only at end of game).

## 4. Shared Payload Shapes

### 4.1 `GameView` (per-recipient, redacted)

This is what every client renders off of. The server materializes one
`GameView` per recipient on every state transition.

```ts
type GameView = {
  gameId: string;
  state: 'WAITING_FOR_OPPONENT' | 'PLACING' | 'IN_PROGRESS' | 'FINISHED' | 'ABANDONED';
  config: GameConfig;                   // same shape as data-model §4.1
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
    board: OwnBoard;                    // full own board including ship positions
  };
  opponent: {
    playerId: string | null;            // null while WAITING_FOR_OPPONENT
    nickname: string | null;
    ready: boolean;
    shotsRemaining: number;
    shotsTaken: number;
    hits: number;                       // visible (derived from their outgoing shots on you)
    score: number;
    connected: boolean;
    disconnectedAt: number | null;
    board: OpponentBoard;               // redacted — see below
  };
  turn: {
    activePlayerId: string | null;
    turnNumber: number;
    deadlineAt: number | null;          // null while paused
  };
  gameDeadlineAt: number | null;        // overall game-time-limit deadline (FR-3.6); null while paused
  pause: {
    pausedAt: number;
    reason: 'OPPONENT_DISCONNECTED';
    graceWindowEndsAt: number;          // when the forfeit timer will fire
    turnRemainingMs: number;            // preserved for countdown display
    gameRemainingMs: number;
  } | null;
  endReason: EndReason | null;
  winnerPlayerId: string | null;
};

type OwnBoard = {
  size: number;
  ships: Array<{
    shipId: string;
    shipType: string;
    cells: Array<{ x: number; y: number; hit: boolean }>;
    sunk: boolean;
  }>;
  incomingShots: Array<{ x: number; y: number; outcome: 'MISS' | 'HIT' | 'SUNK' }>;
};

type OpponentBoard = {
  size: number;
  outgoingShots: Array<{ x: number; y: number; outcome: 'MISS' | 'HIT' | 'SUNK' }>;
  revealedSunkShips: Array<{           // only ships the recipient has sunk
    shipType: string;
    cells: Array<{ x: number; y: number }>;
  }>;
};
```

The server NEVER includes the opponent's un-sunk ship cells in an
`OpponentBoard` — a dedicated test (NFR-4.1) asserts this by inspecting the
emitted payload.

### 4.2 `LobbyGame`

```ts
type LobbyGame = {
  gameId: string;
  hostPlayerId: string;
  hostNickname: string;
  boardSize: number;
  fleet: Array<{ shipType: string; count: number }>;
  maxShotsPerPlayer: number;
  turnTimerSec: number;
  createdAt: number;
};
```

## 5. Sequence Diagrams

### 5.1 Joining & Starting a Game

```
Host                  Server                Opponent
 │── POST /games ────▶│
 │◀── gameId ─────────│
 │                    │── lobby:gameCreated ▶ (all in lobby room)
 │                    │
 │                    │◀── POST /games/:id/join ──── Opponent
 │                    │──── ack ──────────────────▶
 │                    │── lobby:gameRemoved ▶
 │◀── game:state (PLACING) ─── ───────────────▶│
 │── placement:submit ▶│
 │                    │◀── placement:submit ─────── Opponent
 │                    │── game:state (IN_PROGRESS, turn set) ─▶ both
 │                    │── turn:started ──────────────────────▶ both
```

### 5.2 Firing a Shot

```
Shooter            Server                Target
   │── shot:fire ──▶│
   │                │ (validate, resolve, persist, score)
   │◀── ack ────────│
   │                │── game:state (redacted for shooter) ──▶
   │                │── game:state (redacted for target)  ──▶
   │                │── turn:started (next player) ────────▶ both
```

### 5.3 Disconnect / Reconnect

```
Both            Server
 │ A drops  ─────▶│ (detect close) start 60s grace; pause A's turn timer
 │◀── game:opponentDisconnected { gracePeriodMs: 60000 } ─── B
 │                │
 A reconnects ───▶│ (match sessionId + gameId) rejoin room
 │                │── game:state (full rehydration) ──▶ A
 │                │── game:opponentReconnected ──────▶ B
 │                │ resume turn timer where it paused
```

If the grace window elapses, the server emits `game:ended` with
`endReason='FORFEIT'` and `winnerPlayerId=B`.

## 6. Reconnect Protocol

1. Client holds `sessionId` (cookie). On load of `/game/:gameId` it opens
   WS, then emits `game:join` with the gameId.
2. Server matches `sessionId → playerId` and verifies `playerId` is in
   `game_players` for this `gameId`.
3. If the game is still live (`PLACING` or `IN_PROGRESS`):
   a. Server cancels the pending forfeit timer if any.
   b. Server recomputes `turn_deadline_at` and `game_deadline_at` as
      `now + remaining_ms` (remaining durations were stashed on the
      `PLAYER_DISCONNECTED` event), clears `paused_at`.
   c. Server sends `game:state` with the full (personalized) `GameView`.
   d. Server broadcasts `game:opponentReconnected` to the other seat.
4. If the game is already `FINISHED` or `ABANDONED` (e.g. the grace window
   expired while the client was offline, or the host cancelled while the
   client was offline):
   - Server still sends `game:state` with `state='FINISHED'|'ABANDONED'`,
     `endReason`, `winnerPlayerId`, final `scores`, and — if the game
     reached `IN_PROGRESS` — the full `finalBoards` block from `game:ended`
     so the client can render the post-game screen without a second round
     trip.
   - Server does **not** emit a fresh `game:ended` (that event was emitted
     at the original end-of-game moment).
5. If `playerId` is not in `game_players` for this `gameId`:
   `ack` with `NOT_PLAYER_IN_GAME`.

## 7. Versioning

- REST URL is unversioned in v1; breaking changes will move to `/api/v2`.
- WS events carry an implicit protocol version. The server emits `server:hello`
  (§3.1) as the first event after handshake, carrying `{ protocolVersion: 1 }`.
  The client refuses to proceed on mismatch and asks the user to refresh.

## 8. Test Vectors

A companion file `contracts/fixtures/` (populated during implementation)
will hold JSON fixtures for every payload shape above. These drive:

- Schema tests — every fixture round-trips through the `zod` schema
  without error.
- Contract tests — server integration tests assert the exact payloads
  against the fixtures so a schema drift fails CI.
- Redaction test — the shot-outcome fixture is computed from a
  known ship layout, and the test asserts the target's `OpponentBoard`
  contains no un-sunk ship cells.
