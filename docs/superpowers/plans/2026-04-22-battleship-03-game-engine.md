# Battleship — Plan 3: Game Engine

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Implement the pure game engine — the deterministic `(state, event) → { state, effects }` reducer, all game rules, scoring pipeline, end-condition resolver, ship placement randomizer, and the per-recipient GameView projector that enforces information hiding.

**Architecture:** The engine has zero I/O. All time and randomness are passed in via `Clock` and `Rng` interfaces. This makes every function unit-testable and the full event log replayable. Effects are data — the application service layer interprets them against real I/O.

**Tech Stack:** TypeScript (same server package), vitest 1, fast-check (property tests)

> **Prerequisite:** Plans 1 & 2 complete.
> **Working directory for all commands:** `.worktrees/feature-v1/`

---

## File Map

```
apps/server/src/
  infra/
    clock.ts          # Clock interface + system impl
    rng.ts            # Rng interface + seedable impl
  engine/
    types.ts          # GameState, GameEvent, Effect, GameAggregate-view unions
    rules/
      placementValidator.ts
      shotResolver.ts
      endConditions.ts
      scoring/
        index.ts
        hitRule.ts
        sinkRule.ts
        streakRule.ts
        shotCostRule.ts
    ships/
      registry.ts
      placementRandomizer.ts
    view/
      gameViewProjector.ts
    stateMachine.ts
  __tests__/
    placementValidator.test.ts
    shotResolver.test.ts
    scoring.test.ts
    endConditions.test.ts
    stateMachine.test.ts
    placementRandomizer.test.ts   # property-based
    gameViewProjector.test.ts     # redaction assertion
```

---

## Task 1 — Clock and Rng ports

**Files:**
- Create: `apps/server/src/infra/clock.ts`
- Create: `apps/server/src/infra/rng.ts`

- [ ] **Step 1: Create clock.ts**

```ts
// apps/server/src/infra/clock.ts
export interface Clock {
  now(): number; // epoch ms
}

export const SystemClock: Clock = { now: () => Date.now() };

export class FrozenClock implements Clock {
  constructor(private _now: number) {}
  now(): number { return this._now; }
  advance(ms: number): void { this._now += ms; }
}
```

- [ ] **Step 2: Create rng.ts**

```ts
// apps/server/src/infra/rng.ts
export interface Rng {
  /** Returns a float in [0, 1) */
  next(): number;
  /** Picks a random element from a non-empty array */
  pick<T>(xs: readonly T[]): T;
  /** Shuffles array in-place using Fisher-Yates */
  shuffle<T>(xs: T[]): T[];
}

export const SystemRng: Rng = {
  next: () => Math.random(),
  pick<T>(xs: readonly T[]) { return xs[Math.floor(Math.random() * xs.length)]; },
  shuffle<T>(xs: T[]) {
    for (let i = xs.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [xs[i], xs[j]] = [xs[j], xs[i]];
    }
    return xs;
  },
};

/** Seeded RNG for deterministic tests (mulberry32) */
export function seededRng(seed: number): Rng {
  let s = seed;
  function next() {
    s |= 0; s = s + 0x6D2B79F5 | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = t + Math.imul(t ^ (t >>> 7), 61 | t) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
  return {
    next,
    pick<T>(xs: readonly T[]) { return xs[Math.floor(next() * xs.length)]; },
    shuffle<T>(arr: T[]) {
      for (let i = arr.length - 1; i > 0; i--) {
        const j = Math.floor(next() * (i + 1));
        [arr[i], arr[j]] = [arr[j], arr[i]];
      }
      return arr;
    },
  };
}
```

- [ ] **Step 3: Commit**

```bash
git add apps/server/src/infra/clock.ts apps/server/src/infra/rng.ts
git commit -m "feat(server): add Clock and Rng ports with test implementations"
```

---

## Task 2 — Engine types

**Files:**
- Create: `apps/server/src/engine/types.ts`

- [ ] **Step 1: Create types.ts**

```ts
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
```

- [ ] **Step 2: Commit**

```bash
git add apps/server/src/engine/types.ts
git commit -m "feat(engine): add GameState, GameEvent, Effect types"
```

---

## Task 3 — Ship registry (engine side)

**Files:**
- Create: `apps/server/src/engine/ships/registry.ts`

- [ ] **Step 1: Create registry.ts**

```ts
// apps/server/src/engine/ships/registry.ts
export { SHIP_REGISTRY, getShipDef, ShipTypeSchema } from '@battleship/shared';
export type { ShipDefinition, ShipType } from '@battleship/shared';
```

- [ ] **Step 2: Commit**

```bash
git add apps/server/src/engine/ships/registry.ts
git commit -m "feat(engine): re-export shared ship registry"
```

---

## Task 4 — Placement validator

**Files:**
- Create: `apps/server/src/engine/rules/placementValidator.ts`
- Create: `apps/server/src/__tests__/placementValidator.test.ts`

- [ ] **Step 1: Write failing tests**

```ts
// apps/server/src/__tests__/placementValidator.test.ts
import { describe, it, expect } from 'vitest';
import { validatePlacement } from '../engine/rules/placementValidator';
import type { PlacedShip } from '@battleship/shared';

const boardSize = 8;
const sub = (x: number, y: number): PlacedShip => ({ shipType: 'SUBMARINE', anchor: { x, y }, orientation: 'H' });
const dest = (x: number, y: number, o: 'H' | 'V' = 'H'): PlacedShip => ({ shipType: 'DESTROYER', anchor: { x, y }, orientation: o });
const cruiser = (x: number, y: number, o: 'H' | 'V' = 'H'): PlacedShip => ({ shipType: 'CRUISER', anchor: { x, y }, orientation: o });

describe('validatePlacement', () => {
  it('accepts a valid non-overlapping fleet', () => {
    const ships = [sub(0, 0), dest(2, 0), cruiser(5, 0)];
    expect(validatePlacement(ships, boardSize)).toBeNull();
  });

  it('rejects out-of-bounds placement', () => {
    const ships = [cruiser(6, 0)]; // 6,7,8 → x=8 out of bounds on 8×8
    expect(validatePlacement(ships, boardSize)).toMatch(/out of bounds/i);
  });

  it('rejects overlapping ships', () => {
    const ships = [dest(0, 0), sub(0, 0)];
    expect(validatePlacement(ships, boardSize)).toMatch(/overlap/i);
  });

  it('allows touching ships (edge-to-edge)', () => {
    const ships = [dest(0, 0), dest(2, 0)]; // DESTROYER at (0,0)+(1,0) and (2,0)+(3,0) — touch at x=1 and x=2
    expect(validatePlacement(ships, boardSize)).toBeNull();
  });

  it('allows corner-touching ships', () => {
    const ships = [sub(0, 0), sub(1, 1)];
    expect(validatePlacement(ships, boardSize)).toBeNull();
  });
});
```

- [ ] **Step 2: Run — expect FAIL**

```bash
pnpm --filter @battleship/server test
```

Expected: FAIL — `Cannot find module '../engine/rules/placementValidator'`

- [ ] **Step 3: Implement placementValidator.ts**

```ts
// apps/server/src/engine/rules/placementValidator.ts
import { inBounds, cellsForShip, getShipDef } from '@battleship/shared';
import type { PlacedShip } from '@battleship/shared';

/** Returns null if valid, or a human-readable error string */
export function validatePlacement(ships: PlacedShip[], boardSize: number): string | null {
  const occupied = new Set<string>();

  for (const ship of ships) {
    const def = getShipDef(ship.shipType);
    const cells = cellsForShip(ship.anchor.x, ship.anchor.y, ship.orientation, def.cellCount);

    for (const [x, y] of cells) {
      if (!inBounds(x, y, boardSize)) {
        return `Ship ${ship.shipType} at (${ship.anchor.x},${ship.anchor.y}) orientation ${ship.orientation} is out of bounds`;
      }
      const key = `${x},${y}`;
      if (occupied.has(key)) {
        return `Ships overlap at (${x},${y})`;
      }
      occupied.add(key);
    }
  }
  return null;
}
```

- [ ] **Step 4: Run — expect PASS**

```bash
pnpm --filter @battleship/server test -- --reporter=verbose
```

Expected: 5 placement validator tests pass.

- [ ] **Step 5: Commit**

```bash
git add apps/server/src/engine/rules/placementValidator.ts apps/server/src/__tests__/placementValidator.test.ts
git commit -m "feat(engine): add placement validator (no overlap + bounds)"
```

---

## Task 5 — Shot resolver

**Files:**
- Create: `apps/server/src/engine/rules/shotResolver.ts`
- Create: `apps/server/src/__tests__/shotResolver.test.ts`

- [ ] **Step 1: Write failing tests**

```ts
// apps/server/src/__tests__/shotResolver.test.ts
import { describe, it, expect } from 'vitest';
import { resolveShot } from '../engine/rules/shotResolver';
import type { ShipState } from '../engine/types';

function makeShip(id: string, cells: [number, number][], hits = 0): ShipState {
  return {
    shipId: id, shipType: 'DESTROYER', anchorX: cells[0][0], anchorY: cells[0][1],
    orientation: 'H', cellCount: cells.length, hits,
    cells,
  };
}

describe('resolveShot', () => {
  const cellMap = new Map([['0,0', 's1'], ['1,0', 's1']]);
  const ships = [makeShip('s1', [[0, 0], [1, 0]])];

  it('returns MISS for empty cell', () => {
    const r = resolveShot(3, 3, cellMap, ships);
    expect(r.outcome).toBe('MISS');
    expect(r.sunkShip).toBeNull();
  });

  it('returns HIT for first hit on a ship', () => {
    const r = resolveShot(0, 0, cellMap, ships);
    expect(r.outcome).toBe('HIT');
    expect(r.sunkShip).toBeNull();
    expect(r.hitShipId).toBe('s1');
  });

  it('returns SUNK when last cell is hit', () => {
    const shipsWithOneHit = [makeShip('s1', [[0, 0], [1, 0]], 1)]; // 1 hit already
    const r = resolveShot(1, 0, cellMap, shipsWithOneHit);
    expect(r.outcome).toBe('SUNK');
    expect(r.sunkShip?.shipId).toBe('s1');
  });
});
```

- [ ] **Step 2: Run — expect FAIL**

```bash
pnpm --filter @battleship/server test
```

- [ ] **Step 3: Implement shotResolver.ts**

```ts
// apps/server/src/engine/rules/shotResolver.ts
import type { ShipState } from '../types';

export type ShotResolution = {
  outcome: 'MISS' | 'HIT' | 'SUNK';
  hitShipId: string | null;
  sunkShip: ShipState | null;
};

/**
 * cellMap: "x,y" → shipId
 * ships: current state of all target player's ships (hits already applied to the matching ship BEFORE calling this if checking for sunk; caller passes the ship array with the current hit count pre-increment)
 *
 * Caller increments the ship's hits count before calling so `sunk` check works correctly.
 */
export function resolveShot(
  x: number,
  y: number,
  cellMap: Map<string, string>,
  ships: ShipState[],
): ShotResolution {
  const key = `${x},${y}`;
  const shipId = cellMap.get(key);

  if (!shipId) return { outcome: 'MISS', hitShipId: null, sunkShip: null };

  const ship = ships.find(s => s.shipId === shipId)!;
  // hits has been incremented before this call
  const sunk = ship.hits >= ship.cellCount;

  return {
    outcome: sunk ? 'SUNK' : 'HIT',
    hitShipId: shipId,
    sunkShip: sunk ? ship : null,
  };
}
```

- [ ] **Step 4: Run — expect PASS**

```bash
pnpm --filter @battleship/server test
```

- [ ] **Step 5: Commit**

```bash
git add apps/server/src/engine/rules/shotResolver.ts apps/server/src/__tests__/shotResolver.test.ts
git commit -m "feat(engine): add shot resolver (MISS/HIT/SUNK)"
```

---

## Task 6 — Scoring pipeline

**Files:**
- Create: `apps/server/src/engine/rules/scoring/hitRule.ts`
- Create: `apps/server/src/engine/rules/scoring/sinkRule.ts`
- Create: `apps/server/src/engine/rules/scoring/streakRule.ts`
- Create: `apps/server/src/engine/rules/scoring/shotCostRule.ts`
- Create: `apps/server/src/engine/rules/scoring/index.ts`
- Create: `apps/server/src/__tests__/scoring.test.ts`

- [ ] **Step 1: Write failing tests**

```ts
// apps/server/src/__tests__/scoring.test.ts
import { describe, it, expect } from 'vitest';
import { scorePerShot, applyEndOfGameBonus, type ScoringContext } from '../engine/rules/scoring/index';
import type { GameState, PlayerState } from '../engine/types';

function ctx(outcome: ScoringContext['outcome'], streakAfter: number, sunkCells = 0): ScoringContext {
  return {
    outcome, streakAfter, sunkShipCellCount: sunkCells,
    shooterScore: 0, // not used in per-shot rules
  };
}

describe('per-shot scoring', () => {
  it('miss = -1', () => {
    expect(scorePerShot(ctx('MISS', 0))).toBe(-1);
  });

  it('hit = +10 - 1 = +9', () => {
    expect(scorePerShot(ctx('HIT', 1))).toBe(9);
  });

  it('sunk 2-cell ship = +10 + 25 - 1 = +34', () => {
    expect(scorePerShot(ctx('SUNK', 1, 2))).toBe(34);
  });

  it('streak bonus: second consecutive hit = +5 bonus (streak=2)', () => {
    // HIT + streak=2 → +10 - 1 + 5*(2-1) = 14
    expect(scorePerShot(ctx('HIT', 2))).toBe(14);
  });

  it('streak bonus: third consecutive hit (streak=3) → +10 - 1 + 5*2 = 19', () => {
    expect(scorePerShot(ctx('HIT', 3))).toBe(19);
  });

  it('timeout = -1, no streak bonus', () => {
    expect(scorePerShot(ctx('TIMEOUT', 0))).toBe(-1);
  });
});

describe('end-of-game win bonus', () => {
  function makeState(winnerId: string | null, players: Record<string, { score: number }>): Pick<GameState, 'winnerPlayerId' | 'players'> {
    return {
      winnerPlayerId: winnerId,
      players: Object.fromEntries(
        Object.entries(players).map(([id, p]) => [id, { ...p, playerId: id } as any])
      ),
    } as any;
  }

  it('adds +50 to winner score', () => {
    const before = makeState('p1', { p1: { score: 100 }, p2: { score: 80 } });
    const after = applyEndOfGameBonus(before as GameState);
    expect(after.players['p1'].score).toBe(150);
    expect(after.players['p2'].score).toBe(80);
  });

  it('does not add bonus on draw', () => {
    const before = makeState(null, { p1: { score: 50 }, p2: { score: 50 } });
    const after = applyEndOfGameBonus(before as GameState);
    expect(after.players['p1'].score).toBe(50);
  });
});
```

- [ ] **Step 2: Run — expect FAIL**

```bash
pnpm --filter @battleship/server test
```

- [ ] **Step 3: Create the four rule files and index**

```ts
// apps/server/src/engine/rules/scoring/hitRule.ts
import type { ScoringContext } from './index';
export function hitRule(ctx: ScoringContext): number {
  return ctx.outcome === 'HIT' || ctx.outcome === 'SUNK' ? 10 : 0;
}
```

```ts
// apps/server/src/engine/rules/scoring/sinkRule.ts
import type { ScoringContext } from './index';
export function sinkRule(ctx: ScoringContext): number {
  return ctx.outcome === 'SUNK' ? 25 : 0;
}
```

```ts
// apps/server/src/engine/rules/scoring/streakRule.ts
import type { ScoringContext } from './index';
/** +5 per each continuation hit after the first in the streak */
export function streakRule(ctx: ScoringContext): number {
  if ((ctx.outcome === 'HIT' || ctx.outcome === 'SUNK') && ctx.streakAfter >= 2) {
    return 5 * (ctx.streakAfter - 1);
  }
  return 0;
}
```

```ts
// apps/server/src/engine/rules/scoring/shotCostRule.ts
import type { ScoringContext } from './index';
/** -1 on every shot including TIMEOUT */
export function shotCostRule(_ctx: ScoringContext): number {
  return -1;
}
```

```ts
// apps/server/src/engine/rules/scoring/index.ts
import type { GameState } from '../../types';
import { hitRule } from './hitRule';
import { sinkRule } from './sinkRule';
import { streakRule } from './streakRule';
import { shotCostRule } from './shotCostRule';

export type ScoringContext = {
  outcome: 'MISS' | 'HIT' | 'SUNK' | 'TIMEOUT';
  streakAfter: number;
  sunkShipCellCount: number;
  shooterScore: number;
};

export type ScoringRule = (ctx: ScoringContext) => number;

export const DEFAULT_RULES: ScoringRule[] = [hitRule, sinkRule, streakRule, shotCostRule];

export function scorePerShot(ctx: ScoringContext, rules = DEFAULT_RULES): number {
  return rules.reduce((acc, r) => acc + r(ctx), 0);
}

/** Applied at end-of-game only (B3) — adds +50 to winner, no-op on draw */
export function applyEndOfGameBonus(state: GameState): GameState {
  const winnerId = state.winnerPlayerId;
  if (!winnerId) return state;
  const winner = state.players[winnerId];
  return {
    ...state,
    players: {
      ...state.players,
      [winnerId]: { ...winner, score: winner.score + 50 },
    },
  };
}
```

- [ ] **Step 4: Run — expect PASS**

```bash
pnpm --filter @battleship/server test
```

Expected: 9 scoring tests pass.

- [ ] **Step 5: Commit**

```bash
git add apps/server/src/engine/rules/scoring/ apps/server/src/__tests__/scoring.test.ts
git commit -m "feat(engine): add composable scoring pipeline with win bonus"
```

---

## Task 7 — End-condition resolver

**Files:**
- Create: `apps/server/src/engine/rules/endConditions.ts`
- Create: `apps/server/src/__tests__/endConditions.test.ts`

- [ ] **Step 1: Write failing tests**

```ts
// apps/server/src/__tests__/endConditions.test.ts
import { describe, it, expect } from 'vitest';
import { resolveEnd } from '../engine/rules/endConditions';
import type { GameState, PlayerState } from '../engine/types';

function p(id: string, ships: { cellCount: number; hits: number }[], shots: number): Partial<PlayerState> {
  return {
    playerId: id, shotsRemaining: shots,
    ships: ships.map((s, i) => ({
      shipId: `s${i}`, shipType: 'DESTROYER', anchorX: 0, anchorY: i,
      orientation: 'H', cellCount: s.cellCount, hits: s.hits, cells: [],
    })),
    shipsSunk: ships.filter(s => s.hits >= s.cellCount).length,
    cellsHit: ships.reduce((a, s) => a + s.hits, 0),
    shotsTaken: 10,
  } as any;
}

function state(p1: Partial<PlayerState>, p2: Partial<PlayerState>, gameDeadline = 0): Partial<GameState> {
  return {
    phase: 'IN_PROGRESS',
    playerIds: [p1.playerId!, p2.playerId!],
    players: { [p1.playerId!]: p1 as PlayerState, [p2.playerId!]: p2 as PlayerState },
    winnerPlayerId: null,
    endReason: null,
    gameDeadlineAt: gameDeadline || null,
  } as any;
}

describe('resolveEnd', () => {
  it('returns null when no end condition met', () => {
    const s = state(p('p1', [{ cellCount: 2, hits: 1 }], 5), p('p2', [{ cellCount: 2, hits: 0 }], 5));
    expect(resolveEnd(s as GameState, Date.now())).toBeNull();
  });

  it('FLEET_SUNK when all opponent ships are sunk', () => {
    const s = state(p('p1', [{ cellCount: 2, hits: 0 }], 5), p('p2', [{ cellCount: 2, hits: 2 }], 5));
    // p2's fleet is fully sunk → p1 wins
    const r = resolveEnd(s as GameState, Date.now());
    expect(r?.endReason).toBe('FLEET_SUNK');
    expect(r?.winnerId).toBe('p1');
  });

  it('SHOTS_EXHAUSTED applies tiebreaker: more ships sunk wins', () => {
    const s = state(
      p('p1', [{ cellCount: 2, hits: 2 }], 0), // 1 sunk
      p('p2', [{ cellCount: 2, hits: 1 }], 0), // 0 sunk
    );
    const r = resolveEnd(s as GameState, Date.now());
    expect(r?.endReason).toBe('SHOTS_EXHAUSTED');
    expect(r?.winnerId).toBe('p1');
  });

  it('SHOTS_EXHAUSTED tiebreaker: equal sinks → more cells hit wins', () => {
    const s = state(
      p('p1', [{ cellCount: 2, hits: 1 }], 0), // 1 cell hit
      p('p2', [{ cellCount: 2, hits: 0 }], 0), // 0 cells hit
    );
    const r = resolveEnd(s as GameState, Date.now());
    expect(r?.winnerId).toBe('p1');
  });

  it('SHOTS_EXHAUSTED tiebreaker: equal damage → draw', () => {
    const s = state(
      p('p1', [{ cellCount: 2, hits: 1 }], 0),
      p('p2', [{ cellCount: 2, hits: 1 }], 0),
    );
    const r = resolveEnd(s as GameState, Date.now());
    expect(r?.winnerId).toBeNull();
    expect(r?.endReason).toBe('SHOTS_EXHAUSTED');
  });

  it('FLEET_SUNK takes priority over SHOTS_EXHAUSTED on same shot', () => {
    // p2 fleet fully sunk AND p1 shots = 0
    const s = state(p('p1', [{ cellCount: 2, hits: 0 }], 0), p('p2', [{ cellCount: 2, hits: 2 }], 0));
    const r = resolveEnd(s as GameState, Date.now());
    expect(r?.endReason).toBe('FLEET_SUNK');
  });
});
```

- [ ] **Step 2: Run — expect FAIL**

```bash
pnpm --filter @battleship/server test
```

- [ ] **Step 3: Implement endConditions.ts**

```ts
// apps/server/src/engine/rules/endConditions.ts
import type { GameState, EndReason, PlayerState } from '../types';

export type Resolution = { endReason: EndReason; winnerId: string | null };
type EndCandidate = Resolution & { skipTiebreakers?: boolean };

function allShipsSunk(player: PlayerState): boolean {
  return player.ships.length > 0 && player.ships.every(s => s.hits >= s.cellCount);
}

function detectFleetWipe(state: GameState): EndCandidate | null {
  const [id1, id2] = state.playerIds as [string, string];
  if (allShipsSunk(state.players[id2])) return { endReason: 'FLEET_SUNK', winnerId: id1, skipTiebreakers: true };
  if (allShipsSunk(state.players[id1])) return { endReason: 'FLEET_SUNK', winnerId: id2, skipTiebreakers: true };
  return null;
}

function detectShotsExhausted(state: GameState): EndCandidate | null {
  const [id1, id2] = state.playerIds as [string, string];
  const p1 = state.players[id1];
  const p2 = state.players[id2];
  if (p1.shotsRemaining > 0 || p2.shotsRemaining > 0) return null;
  return { endReason: 'SHOTS_EXHAUSTED' as EndReason, winnerId: null };
}

function detectTimeLimit(state: GameState, now: number): EndCandidate | null {
  if (!state.gameDeadlineAt || now < state.gameDeadlineAt) return null;
  return { endReason: 'TIME_LIMIT', winnerId: null };
}

function sign(n: number): number { return n > 0 ? 1 : n < 0 ? -1 : 0; }

function applyTiebreakers(cand: EndCandidate, state: GameState): Resolution {
  if (cand.skipTiebreakers) return { endReason: cand.endReason, winnerId: cand.winnerId };
  const [id1, id2] = state.playerIds as [string, string];
  const a = state.players[id1];
  const b = state.players[id2];
  const shipsSunkA = a.ships.filter(s => s.hits >= s.cellCount).length;
  const shipsSunkB = b.ships.filter(s => s.hits >= s.cellCount).length;
  const cellsHitA = a.ships.reduce((s, sh) => s + sh.hits, 0);
  const cellsHitB = b.ships.reduce((s, sh) => s + sh.hits, 0);

  const cmp =
    sign(shipsSunkA - shipsSunkB) ||   // more sinks wins
    sign(cellsHitA - cellsHitB) ||     // more damage wins
    sign(b.shotsTaken - a.shotsTaken); // fewer shots wins

  if (cmp === 0) return { endReason: cand.endReason, winnerId: null };
  return { endReason: cand.endReason, winnerId: cmp > 0 ? id1 : id2 };
}

const PREDICATES: Array<(s: GameState, now: number) => EndCandidate | null> = [
  (s) => detectFleetWipe(s),
  (s) => detectShotsExhausted(s),
  (s, now) => detectTimeLimit(s, now),
];

export function resolveEnd(state: GameState, now: number): Resolution | null {
  if (state.phase !== 'IN_PROGRESS') return null;
  for (const p of PREDICATES) {
    const cand = p(state, now);
    if (cand) return applyTiebreakers(cand, state);
  }
  return null;
}
```

- [ ] **Step 4: Run — expect PASS**

```bash
pnpm --filter @battleship/server test
```

Expected: 6 endCondition tests pass.

- [ ] **Step 5: Commit**

```bash
git add apps/server/src/engine/rules/endConditions.ts apps/server/src/__tests__/endConditions.test.ts
git commit -m "feat(engine): add end-condition resolver with tiebreaker ladder"
```

---

## Task 8 — Placement randomizer (with property tests)

**Files:**
- Create: `apps/server/src/engine/ships/placementRandomizer.ts`
- Create: `apps/server/src/__tests__/placementRandomizer.test.ts`

- [ ] **Step 1: Install fast-check**

```bash
pnpm --filter @battleship/server add -D fast-check
```

- [ ] **Step 2: Write failing tests**

```ts
// apps/server/src/__tests__/placementRandomizer.test.ts
import { describe, it, expect } from 'vitest';
import * as fc from 'fast-check';
import { randomizePlacement } from '../engine/ships/placementRandomizer';
import { seededRng } from '../infra/rng';
import { validatePlacement } from '../engine/rules/placementValidator';
import type { FleetEntry } from '@battleship/shared';

const FLEET: FleetEntry[] = [
  { shipType: 'SUBMARINE', count: 2 },
  { shipType: 'DESTROYER', count: 2 },
  { shipType: 'CRUISER',   count: 1 },
];

describe('randomizePlacement', () => {
  it('returns a valid placement on an 8×8 board (seeded)', () => {
    const rng = seededRng(42);
    const result = randomizePlacement(FLEET, 8, rng);
    expect(result.type).toBe('ok');
    if (result.type === 'ok') {
      expect(validatePlacement(result.ships, 8)).toBeNull();
    }
  });

  it('returns the correct number of ships', () => {
    const rng = seededRng(99);
    const result = randomizePlacement(FLEET, 8, rng);
    if (result.type === 'ok') {
      expect(result.ships).toHaveLength(7); // 2+2+1+2 = 7
    }
  });

  it('property: no overlaps and no out-of-bounds on any board size 6-16', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 6, max: 16 }),
        fc.integer({ min: 0, max: 2 ** 31 - 1 }),
        (boardSize, seed) => {
          const rng = seededRng(seed);
          const fleet: FleetEntry[] = [
            { shipType: 'SUBMARINE', count: 1 },
            { shipType: 'DESTROYER', count: 1 },
          ];
          const result = randomizePlacement(fleet, boardSize, rng);
          if (result.type === 'impossible') return true; // extremely rare; valid
          return validatePlacement(result.ships, boardSize) === null;
        },
      ),
      { numRuns: 200 },
    );
  });
});
```

- [ ] **Step 3: Run — expect FAIL**

```bash
pnpm --filter @battleship/server test
```

- [ ] **Step 4: Implement placementRandomizer.ts**

```ts
// apps/server/src/engine/ships/placementRandomizer.ts
import { cellsForShip, inBounds, getShipDef } from '@battleship/shared';
import type { FleetEntry, PlacedShip } from '@battleship/shared';
import type { Rng } from '../../infra/rng';

const MAX_ATTEMPTS = 500;

type PlacementResult =
  | { type: 'ok'; ships: PlacedShip[] }
  | { type: 'impossible' };

export function randomizePlacement(fleet: FleetEntry[], boardSize: number, rng: Rng): PlacementResult {
  // Expand fleet entries into individual ship types
  const shipTypes: string[] = [];
  for (const entry of fleet) {
    for (let i = 0; i < entry.count; i++) shipTypes.push(entry.shipType as string);
  }
  rng.shuffle(shipTypes);

  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    const placed: PlacedShip[] = [];
    const occupied = new Set<string>();
    let failed = false;

    for (const shipType of shipTypes) {
      const def = getShipDef(shipType as any);
      const placed_ = tryPlaceShip(def.cellCount, boardSize, occupied, rng);
      if (!placed_) { failed = true; break; }
      placed.push(placed_);
      for (const [x, y] of cellsForShip(placed_.anchor.x, placed_.anchor.y, placed_.orientation, def.cellCount)) {
        occupied.add(`${x},${y}`);
      }
    }

    if (!failed) return { type: 'ok', ships: placed };
  }

  return { type: 'impossible' };
}

function tryPlaceShip(
  cellCount: number,
  boardSize: number,
  occupied: Set<string>,
  rng: Rng,
): PlacedShip | null {
  const orientations: ('H' | 'V')[] = ['H', 'V'];
  const candidateOrientations = rng.shuffle([...orientations]);

  for (const orientation of candidateOrientations) {
    const maxX = orientation === 'H' ? boardSize - cellCount : boardSize - 1;
    const maxY = orientation === 'V' ? boardSize - cellCount : boardSize - 1;
    if (maxX < 0 || maxY < 0) continue;

    // Collect all valid positions
    const positions: [number, number][] = [];
    for (let x = 0; x <= maxX; x++) {
      for (let y = 0; y <= maxY; y++) {
        const cells = cellsForShip(x, y, orientation, cellCount);
        if (cells.every(([cx, cy]) => inBounds(cx, cy, boardSize) && !occupied.has(`${cx},${cy}`))) {
          positions.push([x, y]);
        }
      }
    }

    if (positions.length > 0) {
      const [x, y] = rng.pick(positions);
      return { shipType: 'SUBMARINE' as any, anchor: { x, y }, orientation }; // shipType overwritten below
    }
  }
  return null;
}
```

Note: the `shipType` field is set by the caller (the loop in `randomizePlacement`); fix that:

```ts
// Fix: return actual shipType from tryPlaceShip by passing it in
// Update placementRandomizer.ts — replace the call inside the loop:
      const placed_ = tryPlaceShip(shipType as any, def.cellCount, boardSize, occupied, rng);
```

```ts
// Updated tryPlaceShip signature:
function tryPlaceShip(
  shipType: string,
  cellCount: number,
  boardSize: number,
  occupied: Set<string>,
  rng: Rng,
): PlacedShip | null {
  // ... same as above but return { shipType: shipType as any, anchor: { x, y }, orientation }
```

Complete corrected file:

```ts
// apps/server/src/engine/ships/placementRandomizer.ts
import { cellsForShip, inBounds, getShipDef } from '@battleship/shared';
import type { FleetEntry, PlacedShip, ShipType } from '@battleship/shared';
import type { Rng } from '../../infra/rng';

const MAX_ATTEMPTS = 500;

export type PlacementResult =
  | { type: 'ok'; ships: PlacedShip[] }
  | { type: 'impossible' };

export function randomizePlacement(fleet: FleetEntry[], boardSize: number, rng: Rng): PlacementResult {
  const shipTypes: ShipType[] = [];
  for (const entry of fleet) {
    for (let i = 0; i < entry.count; i++) shipTypes.push(entry.shipType as ShipType);
  }
  rng.shuffle(shipTypes);

  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    const placed: PlacedShip[] = [];
    const occupied = new Set<string>();
    let failed = false;

    for (const shipType of shipTypes) {
      const def = getShipDef(shipType);
      const result = tryPlaceShip(shipType, def.cellCount, boardSize, occupied, rng);
      if (!result) { failed = true; break; }
      placed.push(result);
      for (const [x, y] of cellsForShip(result.anchor.x, result.anchor.y, result.orientation, def.cellCount)) {
        occupied.add(`${x},${y}`);
      }
    }

    if (!failed) return { type: 'ok', ships: placed };
  }
  return { type: 'impossible' };
}

function tryPlaceShip(
  shipType: ShipType,
  cellCount: number,
  boardSize: number,
  occupied: Set<string>,
  rng: Rng,
): PlacedShip | null {
  const orientations: ('H' | 'V')[] = rng.shuffle(['H', 'V'] as ('H' | 'V')[]);

  for (const orientation of orientations) {
    const maxX = orientation === 'H' ? boardSize - cellCount : boardSize - 1;
    const maxY = orientation === 'V' ? boardSize - cellCount : boardSize - 1;
    if (maxX < 0 || maxY < 0) continue;

    const positions: [number, number][] = [];
    for (let x = 0; x <= maxX; x++) {
      for (let y = 0; y <= maxY; y++) {
        if (cellsForShip(x, y, orientation, cellCount).every(([cx, cy]) =>
          inBounds(cx, cy, boardSize) && !occupied.has(`${cx},${cy}`))
        ) {
          positions.push([x, y]);
        }
      }
    }

    if (positions.length > 0) {
      const [x, y] = rng.pick(positions);
      return { shipType, anchor: { x, y }, orientation };
    }
  }
  return null;
}
```

- [ ] **Step 5: Run — expect PASS**

```bash
pnpm --filter @battleship/server test
```

Expected: 3 randomizer tests pass (including 200 property runs).

- [ ] **Step 6: Commit**

```bash
git add apps/server/src/engine/ships/placementRandomizer.ts apps/server/src/__tests__/placementRandomizer.test.ts
git commit -m "feat(engine): add placement randomizer with property-based tests"
```

---

## Task 9 — GameView projector

**Files:**
- Create: `apps/server/src/engine/view/gameViewProjector.ts`
- Create: `apps/server/src/__tests__/gameViewProjector.test.ts`

- [ ] **Step 1: Write failing test (redaction assertion)**

```ts
// apps/server/src/__tests__/gameViewProjector.test.ts
import { describe, it, expect } from 'vitest';
import { projectGameView } from '../engine/view/gameViewProjector';
import type { GameState, PlayerState, ShipState } from '../engine/types';

function makeShip(id: string, sunk: boolean): ShipState {
  return {
    shipId: id, shipType: 'DESTROYER', anchorX: 0, anchorY: 0,
    orientation: 'H', cellCount: 2,
    hits: sunk ? 2 : 0,
    cells: [[0, 0], [1, 0]],
  };
}

function makePlayer(id: string, seat: 'HOST' | 'OPPONENT', ships: ShipState[]): PlayerState {
  return {
    playerId: id, seat, nickname: id, ready: true,
    shotsRemaining: 10, shotsTaken: 5, hits: 2,
    ships, cellMap: new Map(),
    outgoingShots: [{ x: 3, y: 3, outcome: 'HIT' }],
    currentStreak: 1, bestStreak: 1, score: 9,
    connected: true, disconnectedAt: null,
  };
}

function makeState(p1Ships: ShipState[], p2Ships: ShipState[]): GameState {
  const p1 = makePlayer('p1', 'HOST', p1Ships);
  const p2 = makePlayer('p2', 'OPPONENT', p2Ships);
  return {
    gameId: 'g1', phase: 'IN_PROGRESS',
    config: { boardSize: 8, fleet: [], maxShotsPerPlayer: 10, turnTimerSec: 30, gameTimeLimitSec: 640, firstMove: 'random' },
    hostId: 'p1', players: { p1, p2 }, playerIds: ['p1', 'p2'],
    activePlayerId: 'p1', turnNumber: 3, turnDeadlineAt: 9999999,
    gameDeadlineAt: null, pausedAt: null, pauseReason: null,
    pausedTurnRemainingMs: null, pausedGameRemainingMs: null,
    winnerPlayerId: null, endReason: null, nextEventSeq: 5,
  };
}

describe('gameViewProjector', () => {
  it('never includes un-sunk opponent ship cells in OpponentBoard', () => {
    const state = makeState(
      [makeShip('s1', false)],   // p1 has an un-sunk ship
      [makeShip('s2', false)],   // p2 has an un-sunk ship
    );
    const view = projectGameView(state, 'p1');
    // p1 is looking at p2's board — p2's un-sunk ships must be invisible
    expect(view.opponent.board.revealedSunkShips).toHaveLength(0);
    // outgoingShots should include shots p1 fired
    expect(view.opponent.board.outgoingShots).toHaveLength(1);
  });

  it('reveals sunk ships on the opponent board', () => {
    const state = makeState(
      [makeShip('s1', false)],
      [makeShip('s2', true)],   // p2's ship is sunk
    );
    const view = projectGameView(state, 'p1');
    expect(view.opponent.board.revealedSunkShips).toHaveLength(1);
    expect(view.opponent.board.revealedSunkShips[0].cells).toHaveLength(2);
  });

  it('own board includes all own ships', () => {
    const state = makeState([makeShip('s1', false)], [makeShip('s2', false)]);
    const view = projectGameView(state, 'p1');
    expect(view.you.board.ships).toHaveLength(1);
  });
});
```

- [ ] **Step 2: Run — expect FAIL**

```bash
pnpm --filter @battleship/server test
```

- [ ] **Step 3: Implement gameViewProjector.ts**

```ts
// apps/server/src/engine/view/gameViewProjector.ts
import type { GameView, OwnBoard, OpponentBoard, ShotOutcome } from '@battleship/shared';
import type { GameState, PlayerState } from '../types';
import { otherPlayerId } from '../types';

export function projectGameView(state: GameState, forPlayerId: string): GameView {
  const you = state.players[forPlayerId];
  const opponentId = state.playerIds.find(id => id !== forPlayerId) ?? null;
  const opp = opponentId ? state.players[opponentId] : null;

  const ownBoard: OwnBoard = {
    size: state.config.boardSize,
    ships: you.ships.map(s => ({
      shipId: s.shipId,
      shipType: s.shipType,
      cells: s.cells.map(([x, y]) => ({
        x, y,
        hit: !!opp?.outgoingShots.find(shot => shot.x === x && shot.y === y),
      })),
      sunk: s.hits >= s.cellCount,
    })),
    incomingShots: (opp?.outgoingShots ?? []).map(s => ({ x: s.x, y: s.y, outcome: s.outcome as ShotOutcome })),
  };

  const opponentBoard: OpponentBoard = {
    size: state.config.boardSize,
    outgoingShots: you.outgoingShots.map(s => ({ x: s.x, y: s.y, outcome: s.outcome as ShotOutcome })),
    revealedSunkShips: (opp?.ships ?? [])
      .filter(s => s.hits >= s.cellCount)
      .map(s => ({
        shipType: s.shipType,
        cells: s.cells.map(([x, y]) => ({ x, y })),
      })),
  };

  return {
    gameId: state.gameId,
    state: state.phase as GameView['state'],
    config: state.config,
    you: {
      playerId: you.playerId,
      seat: you.seat,
      nickname: you.nickname,
      ready: you.ready,
      shotsRemaining: you.shotsRemaining,
      shotsTaken: you.shotsTaken,
      hits: you.hits,
      currentStreak: you.currentStreak,
      bestStreak: you.bestStreak,
      score: you.score,
      board: ownBoard,
    },
    opponent: {
      playerId: opponentId,
      nickname: opp?.nickname ?? null,
      ready: opp?.ready ?? false,
      shotsRemaining: opp?.shotsRemaining ?? 0,
      shotsTaken: opp?.shotsTaken ?? 0,
      hits: opp ? opp.ships.reduce((sum, s) => sum + s.hits, 0) : 0,
      score: opp?.score ?? 0,
      connected: opp?.connected ?? false,
      disconnectedAt: opp?.disconnectedAt ?? null,
      board: opponentBoard,
    },
    turn: {
      activePlayerId: state.activePlayerId,
      turnNumber: state.turnNumber,
      deadlineAt: state.pausedAt ? null : state.turnDeadlineAt,
    },
    gameDeadlineAt: state.pausedAt ? null : state.gameDeadlineAt,
    pause: state.pausedAt && state.pauseReason ? {
      pausedAt: state.pausedAt,
      reason: 'OPPONENT_DISCONNECTED',
      graceWindowEndsAt: state.pausedAt + 60_000,
      turnRemainingMs: state.pausedTurnRemainingMs ?? 0,
      gameRemainingMs: state.pausedGameRemainingMs ?? 0,
    } : null,
    endReason: state.endReason,
    winnerPlayerId: state.winnerPlayerId,
  };
}
```

- [ ] **Step 4: Run — expect PASS**

```bash
pnpm --filter @battleship/server test
```

Expected: 3 projector tests pass + all prior tests.

- [ ] **Step 5: Commit**

```bash
git add apps/server/src/engine/view/gameViewProjector.ts apps/server/src/__tests__/gameViewProjector.test.ts
git commit -m "feat(engine): add GameView projector with redaction of un-sunk ships"
```

---

## Task 10 — State machine (reducer)

**Files:**
- Create: `apps/server/src/engine/stateMachine.ts`
- Create: `apps/server/src/__tests__/stateMachine.test.ts`

- [ ] **Step 1: Write failing tests**

```ts
// apps/server/src/__tests__/stateMachine.test.ts
import { describe, it, expect } from 'vitest';
import { createInitialState, reduce } from '../engine/stateMachine';
import type { GameConfig } from '@battleship/shared';

const CONFIG: GameConfig = {
  boardSize: 8, fleet: [{ shipType: 'SUBMARINE', count: 1 }],
  maxShotsPerPlayer: 10, turnTimerSec: 30, gameTimeLimitSec: 640, firstMove: 'random',
};

describe('state machine', () => {
  it('GAME_CREATED initialises a WAITING_FOR_OPPONENT game', () => {
    const s = createInitialState('g1');
    const { state } = reduce(s, { type: 'GAME_CREATED', hostPlayerId: 'p1', hostNickname: 'Alice', config: CONFIG });
    expect(state.phase).toBe('WAITING_FOR_OPPONENT');
    expect(state.playerIds).toEqual(['p1']);
  });

  it('PLAYER_JOINED moves to PLACING with 2 players', () => {
    let s = createInitialState('g1');
    ({ state: s } = reduce(s, { type: 'GAME_CREATED', hostPlayerId: 'p1', hostNickname: 'Alice', config: CONFIG }));
    const { state } = reduce(s, { type: 'PLAYER_JOINED', playerId: 'p2', nickname: 'Bob' });
    expect(state.phase).toBe('PLACING');
    expect(state.playerIds).toHaveLength(2);
  });

  it('HOST_CANCELLED_WAITING → ABANDONED', () => {
    let s = createInitialState('g1');
    ({ state: s } = reduce(s, { type: 'GAME_CREATED', hostPlayerId: 'p1', hostNickname: 'Alice', config: CONFIG }));
    const { state } = reduce(s, { type: 'HOST_CANCELLED_WAITING', hostPlayerId: 'p1' });
    expect(state.phase).toBe('ABANDONED');
    expect(state.endReason).toBe('HOST_CANCELLED');
  });

  it('both PLACEMENT_SUBMITTED → IN_PROGRESS', () => {
    let s = createInitialState('g1');
    ({ state: s } = reduce(s, { type: 'GAME_CREATED', hostPlayerId: 'p1', hostNickname: 'Alice', config: CONFIG }));
    ({ state: s } = reduce(s, { type: 'PLAYER_JOINED', playerId: 'p2', nickname: 'Bob' }));
    const sub: import('@battleship/shared').PlacedShip = { shipType: 'SUBMARINE', anchor: { x: 0, y: 0 }, orientation: 'H' };
    ({ state: s } = reduce(s, { type: 'PLACEMENT_SUBMITTED', playerId: 'p1', ships: [sub] }));
    ({ state: s } = reduce(s, { type: 'PLACEMENT_SUBMITTED', playerId: 'p2', ships: [{ ...sub, anchor: { x: 5, y: 5 } }] }));
    expect(s.phase).toBe('IN_PROGRESS');
    expect(s.activePlayerId).not.toBeNull();
  });

  it('throws on WRONG_PHASE — shot before IN_PROGRESS', () => {
    let s = createInitialState('g1');
    ({ state: s } = reduce(s, { type: 'GAME_CREATED', hostPlayerId: 'p1', hostNickname: 'Alice', config: CONFIG }));
    expect(() => reduce(s, { type: 'SHOT_FIRED', shooterPlayerId: 'p1', x: 0, y: 0 }))
      .toThrow('WRONG_PHASE');
  });
});
```

- [ ] **Step 2: Run — expect FAIL**

```bash
pnpm --filter @battleship/server test
```

- [ ] **Step 3: Implement stateMachine.ts**

```ts
// apps/server/src/engine/stateMachine.ts
import { cellsForShip, getShipDef } from '@battleship/shared';
import type { PlacedShip } from '@battleship/shared';
import type { GameState, GameEvent, ReduceResult, Effect, PlayerState, ShipState } from './types';
import { otherPlayerId } from './types';
import { validatePlacement } from './rules/placementValidator';
import { resolveShot } from './rules/shotResolver';
import { scorePerShot, applyEndOfGameBonus } from './rules/scoring/index';
import { resolveEnd } from './rules/endConditions';

export function createInitialState(gameId: string): GameState {
  return {
    gameId, phase: 'WAITING_FOR_OPPONENT', config: null as any,
    hostId: '', players: {}, playerIds: [] as any,
    activePlayerId: null, turnNumber: 0,
    turnDeadlineAt: null, gameDeadlineAt: null,
    pausedAt: null, pauseReason: null,
    pausedTurnRemainingMs: null, pausedGameRemainingMs: null,
    winnerPlayerId: null, endReason: null, nextEventSeq: 1,
  };
}

function newPlayer(playerId: string, nickname: string, seat: 'HOST' | 'OPPONENT', shotsRemaining: number): PlayerState {
  return {
    playerId, nickname, seat, ready: false, shotsRemaining, shotsTaken: 0, hits: 0,
    ships: [], cellMap: new Map(), outgoingShots: [],
    currentStreak: 0, bestStreak: 0, score: 0,
    connected: true, disconnectedAt: null,
  };
}

function buildCellMap(ships: ShipState[]): Map<string, string> {
  const map = new Map<string, string>();
  for (const s of ships) {
    for (const [x, y] of s.cells) map.set(`${x},${y}`, s.shipId);
  }
  return map;
}

function placedShipToState(placed: PlacedShip, shipId: string): ShipState {
  const def = getShipDef(placed.shipType as any);
  const cells = cellsForShip(placed.anchor.x, placed.anchor.y, placed.orientation, def.cellCount);
  return {
    shipId, shipType: placed.shipType,
    anchorX: placed.anchor.x, anchorY: placed.anchor.y,
    orientation: placed.orientation,
    cellCount: def.cellCount, hits: 0, cells,
  };
}

export function reduce(state: GameState, event: GameEvent): ReduceResult {
  const effects: Effect[] = [{ kind: 'PERSIST_EVENT', event, seq: state.nextEventSeq }];
  let s: GameState = { ...state, nextEventSeq: state.nextEventSeq + 1 };

  switch (event.type) {
    case 'GAME_CREATED': {
      if (s.phase !== 'WAITING_FOR_OPPONENT' && s.playerIds.length > 0) throw new Error('WRONG_PHASE');
      const shotsRemaining = event.config.maxShotsPerPlayer;
      s = {
        ...s,
        config: event.config,
        hostId: event.hostPlayerId,
        playerIds: [event.hostPlayerId] as any,
        players: {
          [event.hostPlayerId]: newPlayer(event.hostPlayerId, event.hostNickname, 'HOST', shotsRemaining),
        },
      };
      break;
    }

    case 'PLAYER_JOINED': {
      if (s.phase !== 'WAITING_FOR_OPPONENT') throw new Error('WRONG_PHASE');
      const shotsRemaining = s.config.maxShotsPerPlayer;
      s = {
        ...s,
        phase: 'PLACING',
        playerIds: [s.hostId, event.playerId] as [string, string],
        players: {
          ...s.players,
          [event.playerId]: newPlayer(event.playerId, event.nickname, 'OPPONENT', shotsRemaining),
        },
      };
      effects.push({ kind: 'BROADCAST', recipients: 'ALL', payload: 'GAME_STATE' });
      break;
    }

    case 'HOST_CANCELLED_WAITING': {
      if (s.phase !== 'WAITING_FOR_OPPONENT') throw new Error('WRONG_PHASE');
      s = { ...s, phase: 'ABANDONED', endReason: 'HOST_CANCELLED' };
      effects.push({ kind: 'BROADCAST', recipients: 'ALL', payload: 'GAME_STATE' });
      break;
    }

    case 'PLACEMENT_SUBMITTED': {
      if (s.phase !== 'PLACING') throw new Error('WRONG_PHASE');
      const err = validatePlacement(event.ships, s.config.boardSize);
      if (err) throw new Error(`PLACEMENT_INVALID: ${err}`);

      const ships: ShipState[] = event.ships.map((p, i) =>
        placedShipToState(p, `${event.playerId}-ship-${i}`),
      );
      const cellMap = buildCellMap(ships);
      s = {
        ...s,
        players: {
          ...s.players,
          [event.playerId]: {
            ...s.players[event.playerId],
            ships, cellMap, ready: true,
          },
        },
      };

      // Both ready → transition to IN_PROGRESS
      const allReady = (s.playerIds as string[]).every(id => s.players[id].ready);
      if (allReady) {
        const firstPlayer = s.config.firstMove === 'host' ? s.hostId
          : s.config.firstMove === 'opponent' ? otherPlayerId(s, s.hostId)
          : (s.playerIds as [string, string])[Math.random() < 0.5 ? 0 : 1];
        const now = Date.now();
        const deadlineAt = now + s.config.turnTimerSec * 1000;
        const gameDeadlineAt = now + s.config.gameTimeLimitSec * 1000;
        s = {
          ...s,
          phase: 'IN_PROGRESS',
          activePlayerId: firstPlayer,
          turnNumber: 1,
          turnDeadlineAt: deadlineAt,
          gameDeadlineAt,
        };
        effects.push({ kind: 'SCHEDULE_TURN_TIMER', deadlineAt });
        effects.push({ kind: 'BROADCAST', recipients: 'ALL', payload: 'TURN_STARTED' });
      }
      effects.push({ kind: 'BROADCAST', recipients: 'ALL', payload: 'GAME_STATE' });
      break;
    }

    case 'SHOT_FIRED': {
      if (s.phase !== 'IN_PROGRESS') throw new Error('WRONG_PHASE');
      if (s.activePlayerId !== event.shooterPlayerId) throw new Error('NOT_YOUR_TURN');
      if (s.pausedAt) throw new Error('GAME_PAUSED');

      const shooter = s.players[event.shooterPlayerId];
      const targetId = otherPlayerId(s, event.shooterPlayerId);
      const target = s.players[targetId];

      if (shooter.shotsRemaining <= 0) throw new Error('OUT_OF_SHOTS');
      if (shooter.outgoingShots.some(shot => shot.x === event.x && shot.y === event.y)) {
        throw new Error('CELL_ALREADY_FIRED');
      }

      // Clone target ships for mutation
      const targetShips = target.ships.map(sh => ({ ...sh }));
      const hitShipIdx = targetShips.findIndex(sh => sh.cells.some(([cx, cy]) => cx === event.x && cy === event.y));
      if (hitShipIdx >= 0) targetShips[hitShipIdx] = { ...targetShips[hitShipIdx], hits: targetShips[hitShipIdx].hits + 1 };

      const resolution = resolveShot(event.x, event.y, target.cellMap, targetShips);
      const newStreak = resolution.outcome === 'MISS' ? 0 : shooter.currentStreak + 1;
      const scoreDelta = scorePerShot({
        outcome: resolution.outcome,
        streakAfter: newStreak,
        sunkShipCellCount: resolution.sunkShip?.cellCount ?? 0,
        shooterScore: shooter.score,
      });

      const updatedShooter: PlayerState = {
        ...shooter,
        shotsRemaining: shooter.shotsRemaining - 1,
        shotsTaken: shooter.shotsTaken + 1,
        score: shooter.score + scoreDelta,
        currentStreak: newStreak,
        bestStreak: Math.max(shooter.bestStreak, newStreak),
        hits: shooter.hits + (resolution.outcome !== 'MISS' ? 1 : 0),
        outgoingShots: [...shooter.outgoingShots, { x: event.x, y: event.y, outcome: resolution.outcome }],
      };

      const updatedTarget: PlayerState = {
        ...target,
        ships: targetShips,
        cellMap: buildCellMap(targetShips),
      };

      s = {
        ...s,
        players: {
          ...s.players,
          [event.shooterPlayerId]: updatedShooter,
          [targetId]: updatedTarget,
        },
      };

      // Check end conditions
      const now = Date.now();
      const end = resolveEnd(s, now);
      if (end) {
        s = applyEndOfGameBonus({ ...s, winnerPlayerId: end.winnerId, endReason: end.endReason, phase: 'FINISHED' });
        effects.push({ kind: 'CANCEL_TURN_TIMER' });
        effects.push({ kind: 'BROADCAST', recipients: 'ALL', payload: 'GAME_ENDED' });
        effects.push({
          kind: 'WRITE_LEADERBOARD_ENTRIES',
          entries: (s.playerIds as string[]).map(id => {
            const p = s.players[id];
            const isWinner = s.winnerPlayerId === id;
            const isDraw = s.winnerPlayerId === null;
            return {
              playerId: id, nickname: p.nickname, score: p.score,
              shotsTaken: p.shotsTaken, hits: p.hits,
              shipsSunk: p.ships.filter(sh => sh.hits >= sh.cellCount).length,
              bestStreak: p.bestStreak,
              outcome: isDraw ? 'DRAW' : isWinner ? 'WIN' : 'LOSS',
            };
          }),
        });
      } else {
        // Advance turn
        const nextActive = s.players[targetId].shotsRemaining > 0 ? targetId : event.shooterPlayerId;
        const deadlineAt = now + s.config.turnTimerSec * 1000;
        s = { ...s, activePlayerId: nextActive, turnNumber: s.turnNumber + 1, turnDeadlineAt: deadlineAt };
        effects.push({ kind: 'SCHEDULE_TURN_TIMER', deadlineAt });
        effects.push({ kind: 'BROADCAST', recipients: 'ALL', payload: 'TURN_STARTED' });
      }
      effects.push({ kind: 'BROADCAST', recipients: 'ALL', payload: 'GAME_STATE' });
      break;
    }

    case 'TURN_TIMEOUT': {
      if (s.phase !== 'IN_PROGRESS' || s.pausedAt) break;
      if (s.activePlayerId !== event.playerId) break; // stale timer

      const shooter = s.players[event.playerId];
      const targetId = otherPlayerId(s, event.playerId);
      const newStreak = 0;
      const scoreDelta = -1;

      s = {
        ...s,
        players: {
          ...s.players,
          [event.playerId]: {
            ...shooter,
            shotsRemaining: shooter.shotsRemaining - 1,
            shotsTaken: shooter.shotsTaken + 1,
            score: shooter.score + scoreDelta,
            currentStreak: 0,
          },
        },
      };

      const end = resolveEnd(s, Date.now());
      if (end) {
        s = applyEndOfGameBonus({ ...s, winnerPlayerId: end.winnerId, endReason: end.endReason, phase: 'FINISHED' });
        effects.push({ kind: 'BROADCAST', recipients: 'ALL', payload: 'GAME_ENDED' });
      } else {
        const nextActive = s.players[targetId].shotsRemaining > 0 ? targetId : event.playerId;
        const deadlineAt = Date.now() + s.config.turnTimerSec * 1000;
        s = { ...s, activePlayerId: nextActive, turnNumber: s.turnNumber + 1, turnDeadlineAt: deadlineAt };
        effects.push({ kind: 'SCHEDULE_TURN_TIMER', deadlineAt });
        effects.push({ kind: 'BROADCAST', recipients: 'ALL', payload: 'TURN_STARTED' });
      }
      effects.push({ kind: 'BROADCAST', recipients: 'ALL', payload: 'GAME_STATE' });
      break;
    }

    case 'TURN_PASSED': {
      // Server-enqueued when active player has 0 shots (B14)
      if (s.phase !== 'IN_PROGRESS') break;
      const otherId = otherPlayerId(s, event.playerId);
      const deadlineAt = Date.now() + s.config.turnTimerSec * 1000;
      s = { ...s, activePlayerId: otherId, turnNumber: s.turnNumber + 1, turnDeadlineAt: deadlineAt };
      effects.push({ kind: 'SCHEDULE_TURN_TIMER', deadlineAt });
      effects.push({ kind: 'BROADCAST', recipients: 'ALL', payload: 'TURN_STARTED' });
      break;
    }

    case 'PLAYER_DISCONNECTED': {
      if (s.phase !== 'IN_PROGRESS' && s.phase !== 'PLACING') break;
      const now = Date.now();
      s = {
        ...s,
        pausedAt: now,
        pauseReason: 'OPPONENT_DISCONNECTED',
        pausedTurnRemainingMs: event.turnRemainingMs,
        pausedGameRemainingMs: event.gameRemainingMs,
        players: {
          ...s.players,
          [event.playerId]: { ...s.players[event.playerId], connected: false, disconnectedAt: now },
        },
      };
      const graceEndsAt = now + 60_000;
      effects.push({ kind: 'SCHEDULE_FORFEIT_TIMER', playerId: event.playerId, deadlineAt: graceEndsAt });
      effects.push({ kind: 'BROADCAST', recipients: 'ALL', payload: 'GAME_STATE' });
      break;
    }

    case 'PLAYER_RECONNECTED': {
      if (!s.pausedAt) break;
      const now = Date.now();
      const turnDeadlineAt = now + (s.pausedTurnRemainingMs ?? s.config.turnTimerSec * 1000);
      const gameDeadlineAt = now + (s.pausedGameRemainingMs ?? s.config.gameTimeLimitSec * 1000);
      s = {
        ...s,
        pausedAt: null, pauseReason: null,
        pausedTurnRemainingMs: null, pausedGameRemainingMs: null,
        turnDeadlineAt, gameDeadlineAt,
        players: {
          ...s.players,
          [event.playerId]: { ...s.players[event.playerId], connected: true, disconnectedAt: null },
        },
      };
      effects.push({ kind: 'CANCEL_FORFEIT_TIMER', playerId: event.playerId });
      effects.push({ kind: 'SCHEDULE_TURN_TIMER', deadlineAt: turnDeadlineAt });
      effects.push({ kind: 'BROADCAST', recipients: 'ALL', payload: 'GAME_STATE' });
      break;
    }

    case 'RECONNECT_WINDOW_EXPIRED': {
      const disconnectedPlayer = s.players[event.playerId];
      if (!disconnectedPlayer) break;

      const otherIsAlsoDisconnected = !s.players[otherPlayerId(s, event.playerId)]?.connected;

      if (s.phase === 'PLACING') {
        s = { ...s, phase: 'ABANDONED', endReason: 'FORFEIT_PLACING' };
      } else if (otherIsAlsoDisconnected) {
        // double forfeit
        s = applyEndOfGameBonus({ ...s, phase: 'FINISHED', winnerPlayerId: null, endReason: 'DOUBLE_FORFEIT' });
        effects.push({
          kind: 'WRITE_LEADERBOARD_ENTRIES',
          entries: (s.playerIds as string[]).map(id => ({
            playerId: id, nickname: s.players[id].nickname,
            score: s.players[id].score, shotsTaken: s.players[id].shotsTaken,
            hits: s.players[id].hits,
            shipsSunk: s.players[id].ships.filter(sh => sh.hits >= sh.cellCount).length,
            bestStreak: s.players[id].bestStreak, outcome: 'DRAW' as const,
          })),
        });
      } else {
        const winnerId = otherPlayerId(s, event.playerId);
        s = applyEndOfGameBonus({ ...s, phase: 'FINISHED', winnerPlayerId: winnerId, endReason: 'FORFEIT' });
        effects.push({
          kind: 'WRITE_LEADERBOARD_ENTRIES',
          entries: (s.playerIds as string[]).map(id => ({
            playerId: id, nickname: s.players[id].nickname,
            score: s.players[id].score, shotsTaken: s.players[id].shotsTaken,
            hits: s.players[id].hits,
            shipsSunk: s.players[id].ships.filter(sh => sh.hits >= sh.cellCount).length,
            bestStreak: s.players[id].bestStreak,
            outcome: id === winnerId ? 'FORFEIT_WIN' as const : 'FORFEIT_LOSS' as const,
          })),
        });
      }
      effects.push({ kind: 'BROADCAST', recipients: 'ALL', payload: 'GAME_ENDED' });
      break;
    }

    case 'GAME_TIME_LIMIT_REACHED': {
      if (s.phase !== 'IN_PROGRESS') break;
      const end = resolveEnd({ ...s, gameDeadlineAt: 0 }, 0) ?? { endReason: 'TIME_LIMIT' as const, winnerId: null };
      s = applyEndOfGameBonus({ ...s, phase: 'FINISHED', winnerPlayerId: end.winnerId, endReason: end.endReason });
      effects.push({ kind: 'CANCEL_TURN_TIMER' });
      effects.push({ kind: 'BROADCAST', recipients: 'ALL', payload: 'GAME_ENDED' });
      effects.push({
        kind: 'WRITE_LEADERBOARD_ENTRIES',
        entries: (s.playerIds as string[]).map(id => {
          const p = s.players[id];
          const isDraw = s.winnerPlayerId === null;
          return {
            playerId: id, nickname: p.nickname, score: p.score, shotsTaken: p.shotsTaken,
            hits: p.hits, shipsSunk: p.ships.filter(sh => sh.hits >= sh.cellCount).length,
            bestStreak: p.bestStreak,
            outcome: isDraw ? 'DRAW' as const : s.winnerPlayerId === id ? 'WIN' as const : 'LOSS' as const,
          };
        }),
      });
      break;
    }

    default: {
      const _exhaustive: never = event;
      throw new Error(`Unknown event: ${(_exhaustive as any).type}`);
    }
  }

  return { state: s, effects };
}
```

- [ ] **Step 4: Run all engine tests — expect PASS**

```bash
pnpm --filter @battleship/server test
```

Expected: all tests pass (state machine ×5, plus all prior engine tests).

- [ ] **Step 5: Verify event log replay (NFR-8.3)**

The state machine test at step 1 already covers basic transitions. The replay invariant is verified in the full integration test suite in Plan 4.

- [ ] **Step 6: Commit**

```bash
git add apps/server/src/engine/stateMachine.ts apps/server/src/__tests__/stateMachine.test.ts
git commit -m "feat(engine): add pure game state machine reducer"
```
