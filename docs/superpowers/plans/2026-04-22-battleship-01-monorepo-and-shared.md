# Battleship — Plan 1: Monorepo & Shared Package

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Bootstrap the pnpm monorepo and the `@battleship/shared` package — the single source of truth for all zod schemas, TypeScript types, and utility functions used by both server and client.

**Architecture:** pnpm workspace with three packages: `packages/shared` (pure TS, no runtime I/O), `apps/server`, `apps/web`. Shared is built with `tsup` to emit both ESM and CJS so it works in Vite (ESM) and Node (CJS). All cross-package contracts (GameConfig, GameView, event schemas, error codes) live here.

**Tech Stack:** Node 20, pnpm 9, TypeScript 5.4, zod 3, tsup 8, vitest 1

> **Working directory for all commands:** `.worktrees/feature-v1/`

---

## File Map

```
package.json                          # workspace root
pnpm-workspace.yaml
tsconfig.base.json
.gitignore  (additions)

packages/shared/
  package.json
  tsconfig.json
  vitest.config.ts
  src/
    schemas/
      shipRegistry.ts                 # declarative ship definitions
      gameConfig.ts                   # GameConfig zod schema + defaults
      events.ts                       # WS event zod schemas
    types/
      gameView.ts                     # GameView, OwnBoard, OpponentBoard
      lobby.ts                        # LobbyGame
      errors.ts                       # ErrorCode union
    util/
      configHash.ts                   # sha256('v1:' + canonicalJson)
      coord.ts                        # inBounds, cellsForShip
    __tests__/
      configHash.test.ts
      coord.test.ts
      gameConfig.test.ts
    index.ts                          # barrel re-export
```

---

## Task 1 — Monorepo root files

**Files:**
- Create: `package.json`
- Create: `pnpm-workspace.yaml`
- Create: `tsconfig.base.json`

- [ ] **Step 1: Create root package.json**

```json
{
  "name": "battleship",
  "private": true,
  "version": "1.0.0",
  "engines": {
    "node": ">=20.0.0",
    "pnpm": ">=9.0.0"
  },
  "scripts": {
    "build": "pnpm -r build",
    "test": "pnpm -r test",
    "typecheck": "pnpm -r typecheck",
    "dev:server": "pnpm --filter @battleship/server dev",
    "dev:web": "pnpm --filter @battleship/web dev"
  },
  "devDependencies": {
    "typescript": "^5.4.5"
  }
}
```

- [ ] **Step 2: Create pnpm-workspace.yaml**

```yaml
packages:
  - 'apps/*'
  - 'packages/*'
```

- [ ] **Step 3: Create tsconfig.base.json**

```json
{
  "compilerOptions": {
    "target": "ES2022",
    "lib": ["ES2022"],
    "strict": true,
    "esModuleInterop": true,
    "skipLibCheck": true,
    "forceConsistentCasingInFileNames": true,
    "resolveJsonModule": true,
    "declaration": true,
    "declarationMap": true,
    "sourceMap": true
  }
}
```

- [ ] **Step 4: Add to .gitignore**

Append to the existing `.gitignore`:

```
node_modules
dist
*.tsbuildinfo
.env
.env.local
```

- [ ] **Step 5: Commit**

```bash
git add package.json pnpm-workspace.yaml tsconfig.base.json .gitignore
git commit -m "chore: initialize monorepo root"
```

---

## Task 2 — Shared package scaffold

**Files:**
- Create: `packages/shared/package.json`
- Create: `packages/shared/tsconfig.json`
- Create: `packages/shared/vitest.config.ts`

- [ ] **Step 1: Create packages/shared/package.json**

```json
{
  "name": "@battleship/shared",
  "version": "1.0.0",
  "main": "./dist/index.cjs",
  "module": "./dist/index.js",
  "types": "./dist/index.d.ts",
  "exports": {
    ".": {
      "import": "./dist/index.js",
      "require": "./dist/index.cjs",
      "types": "./dist/index.d.ts"
    }
  },
  "scripts": {
    "build": "tsup src/index.ts --format esm,cjs --dts --clean",
    "test": "vitest run",
    "test:watch": "vitest",
    "typecheck": "tsc --noEmit"
  },
  "dependencies": {
    "zod": "^3.22.4"
  },
  "devDependencies": {
    "@types/node": "^20.12.0",
    "tsup": "^8.0.2",
    "typescript": "^5.4.5",
    "vitest": "^1.5.0"
  }
}
```

- [ ] **Step 2: Create packages/shared/tsconfig.json**

```json
{
  "extends": "../../tsconfig.base.json",
  "compilerOptions": {
    "module": "Node16",
    "moduleResolution": "Node16",
    "outDir": "dist",
    "rootDir": "src"
  },
  "include": ["src"],
  "exclude": ["dist", "node_modules"]
}
```

- [ ] **Step 3: Create packages/shared/vitest.config.ts**

```ts
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    globals: false,
    environment: 'node',
  },
});
```

- [ ] **Step 4: Install shared dependencies**

```bash
pnpm install
```

Expected: pnpm creates lockfile, installs workspace deps.

- [ ] **Step 5: Commit**

```bash
git add packages/shared/package.json packages/shared/tsconfig.json packages/shared/vitest.config.ts pnpm-lock.yaml
git commit -m "chore: add @battleship/shared package scaffold"
```

---

## Task 3 — Ship registry

**Files:**
- Create: `packages/shared/src/schemas/shipRegistry.ts`

- [ ] **Step 1: Create shipRegistry.ts**

```ts
import { z } from 'zod';

export const ShipTypeSchema = z.enum(['SUBMARINE', 'DESTROYER', 'CRUISER']);
export type ShipType = z.infer<typeof ShipTypeSchema>;

export type ShipDefinition = {
  type: ShipType;
  cellCount: number;
  /** Relative cell offsets for horizontal orientation; [[0,0],[1,0],...] */
  shape: [number, number][];
};

export const SHIP_REGISTRY: readonly ShipDefinition[] = [
  { type: 'SUBMARINE', cellCount: 1, shape: [[0, 0]] },
  { type: 'DESTROYER',  cellCount: 2, shape: [[0, 0], [1, 0]] },
  { type: 'CRUISER',    cellCount: 3, shape: [[0, 0], [1, 0], [2, 0]] },
] as const;

export function getShipDef(type: ShipType): ShipDefinition {
  const def = SHIP_REGISTRY.find(s => s.type === type);
  if (!def) throw new Error(`Unknown ship type: ${type}`);
  return def;
}

export const MAX_FOOTPRINT_RATIO = 0.30;
```

- [ ] **Step 2: Commit**

```bash
git add packages/shared/src/schemas/shipRegistry.ts
git commit -m "feat(shared): add ship registry"
```

---

## Task 4 — Game config schema

**Files:**
- Create: `packages/shared/src/schemas/gameConfig.ts`
- Create: `packages/shared/src/__tests__/gameConfig.test.ts`

- [ ] **Step 1: Write the failing tests**

```ts
// packages/shared/src/__tests__/gameConfig.test.ts
import { describe, it, expect } from 'vitest';
import { GameConfigSchema, defaultGameConfig } from '../schemas/gameConfig';

const BASE_FLEET = [
  { shipType: 'SUBMARINE' as const, count: 2 },
  { shipType: 'DESTROYER' as const, count: 2 },
  { shipType: 'CRUISER'   as const, count: 1 },
];
// totalShipCells = 2*1 + 2*2 + 1*3 = 9

describe('GameConfigSchema', () => {
  it('accepts a valid config', () => {
    const result = GameConfigSchema.safeParse({
      boardSize: 8,
      fleet: BASE_FLEET,
      maxShotsPerPlayer: 20,
      turnTimerSec: 30,
      gameTimeLimitSec: 640,
      firstMove: 'random',
    });
    expect(result.success).toBe(true);
  });

  it('rejects boardSize below 6', () => {
    const result = GameConfigSchema.safeParse({
      boardSize: 5,
      fleet: BASE_FLEET,
      maxShotsPerPlayer: 20,
      turnTimerSec: 30,
      gameTimeLimitSec: 640,
    });
    expect(result.success).toBe(false);
  });

  it('rejects fleet exceeding 30% footprint', () => {
    // boardSize=6 → 36 cells → max 10 cells fleet
    // 11 submarines would be 11 cells > 10
    const bigFleet = [{ shipType: 'SUBMARINE' as const, count: 11 }];
    const result = GameConfigSchema.safeParse({
      boardSize: 6,
      fleet: bigFleet,
      maxShotsPerPlayer: 11,
      turnTimerSec: 30,
      gameTimeLimitSec: 200,
    });
    expect(result.success).toBe(false);
    expect(JSON.stringify(result.error?.issues)).toContain('FLEET_TOO_LARGE');
  });

  it('rejects maxShotsPerPlayer below totalShipCells', () => {
    const result = GameConfigSchema.safeParse({
      boardSize: 8,
      fleet: BASE_FLEET,   // 9 cells
      maxShotsPerPlayer: 8, // below 9
      turnTimerSec: 30,
      gameTimeLimitSec: 640,
    });
    expect(result.success).toBe(false);
    expect(JSON.stringify(result.error?.issues)).toContain('SHOTS_BELOW_MIN');
  });

  it('rejects maxShotsPerPlayer above boardSize²', () => {
    const result = GameConfigSchema.safeParse({
      boardSize: 8,
      fleet: BASE_FLEET,
      maxShotsPerPlayer: 65, // > 64
      turnTimerSec: 30,
      gameTimeLimitSec: 640,
    });
    expect(result.success).toBe(false);
  });

  it('rejects gameTimeLimitSec below minimum for board size', () => {
    // boardSize=8 → min = max(120, 64*2)=128
    const result = GameConfigSchema.safeParse({
      boardSize: 8,
      fleet: BASE_FLEET,
      maxShotsPerPlayer: 20,
      turnTimerSec: 30,
      gameTimeLimitSec: 100, // below 128
    });
    expect(result.success).toBe(false);
  });

  it('rejects gameTimeLimitSec above 7200', () => {
    const result = GameConfigSchema.safeParse({
      boardSize: 8,
      fleet: BASE_FLEET,
      maxShotsPerPlayer: 20,
      turnTimerSec: 30,
      gameTimeLimitSec: 7201,
    });
    expect(result.success).toBe(false);
  });
});

describe('defaultGameConfig', () => {
  it('generates valid default config for 8×8', () => {
    const cfg = defaultGameConfig(8, BASE_FLEET);
    expect(cfg.boardSize).toBe(8);
    // maxShots = floor(min(2*9, 64*0.4)) = floor(min(18, 25.6)) = 18
    expect(cfg.maxShotsPerPlayer).toBe(18);
    // gameTimeLimitSec = max(600, 640) = 640
    expect(cfg.gameTimeLimitSec).toBe(640);
    expect(GameConfigSchema.safeParse(cfg).success).toBe(true);
  });
});
```

- [ ] **Step 2: Run tests — expect FAIL (file not created yet)**

```bash
pnpm --filter @battleship/shared test
```

Expected: FAIL — `Cannot find module '../schemas/gameConfig'`

- [ ] **Step 3: Create gameConfig.ts**

```ts
// packages/shared/src/schemas/gameConfig.ts
import { z } from 'zod';
import { ShipTypeSchema, SHIP_REGISTRY, MAX_FOOTPRINT_RATIO } from './shipRegistry';

export const FleetEntrySchema = z.object({
  shipType: ShipTypeSchema,
  count: z.number().int().min(0).max(10),
});
export type FleetEntry = z.infer<typeof FleetEntrySchema>;

function calcTotalShipCells(fleet: FleetEntry[]): number {
  return fleet.reduce((sum, e) => {
    const def = SHIP_REGISTRY.find(s => s.type === e.shipType);
    return sum + (def?.cellCount ?? 0) * e.count;
  }, 0);
}

export const GameConfigSchema = z
  .object({
    boardSize: z.number().int().min(6).max(16),
    fleet: z.array(FleetEntrySchema).min(1),
    maxShotsPerPlayer: z.number().int().positive(),
    turnTimerSec: z.number().int().min(10).max(120),
    gameTimeLimitSec: z.number().int().positive(),
    firstMove: z.enum(['host', 'opponent', 'random']).default('random'),
  })
  .superRefine((d, ctx) => {
    const totalCells = d.boardSize * d.boardSize;
    const shipCells = calcTotalShipCells(d.fleet);
    const maxFootprint = Math.floor(totalCells * MAX_FOOTPRINT_RATIO);

    if (shipCells > maxFootprint) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['fleet'],
        message: `Fleet footprint (${shipCells}) exceeds 30% of board (${maxFootprint}). FLEET_TOO_LARGE`,
      });
    }
    if (d.maxShotsPerPlayer < shipCells) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['maxShotsPerPlayer'],
        message: `maxShotsPerPlayer must be ≥ ${shipCells} (total ship cells). SHOTS_BELOW_MIN`,
      });
    }
    if (d.maxShotsPerPlayer > totalCells) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['maxShotsPerPlayer'],
        message: `maxShotsPerPlayer cannot exceed boardSize² (${totalCells}). CONFIG_INVALID`,
      });
    }
    const minTime = Math.max(120, d.boardSize * d.boardSize * 2);
    if (d.gameTimeLimitSec < minTime || d.gameTimeLimitSec > 7200) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['gameTimeLimitSec'],
        message: `gameTimeLimitSec must be between ${minTime} and 7200. CONFIG_INVALID`,
      });
    }
  });

export type GameConfig = z.infer<typeof GameConfigSchema>;

export function defaultGameConfig(boardSize: number, fleet: FleetEntry[]): GameConfig {
  const shipCells = calcTotalShipCells(fleet);
  return GameConfigSchema.parse({
    boardSize,
    fleet,
    maxShotsPerPlayer: Math.floor(Math.min(2 * shipCells, boardSize * boardSize * 0.4)),
    turnTimerSec: 30,
    gameTimeLimitSec: Math.max(600, boardSize * boardSize * 10),
    firstMove: 'random',
  });
}
```

- [ ] **Step 4: Run tests — expect PASS**

```bash
pnpm --filter @battleship/shared test
```

Expected: all 8 tests pass.

- [ ] **Step 5: Commit**

```bash
git add packages/shared/src/schemas/gameConfig.ts packages/shared/src/__tests__/gameConfig.test.ts
git commit -m "feat(shared): add GameConfig zod schema with validation"
```

---

## Task 5 — Events schema

**Files:**
- Create: `packages/shared/src/schemas/events.ts`

- [ ] **Step 1: Create events.ts**

```ts
// packages/shared/src/schemas/events.ts
import { z } from 'zod';
import { ShipTypeSchema } from './shipRegistry';

export const ActionIdSchema = z.string().min(1).max(64);

export const PlacedShipSchema = z.object({
  shipType: ShipTypeSchema,
  anchor: z.object({
    x: z.number().int().min(0),
    y: z.number().int().min(0),
  }),
  orientation: z.enum(['H', 'V']),
});
export type PlacedShip = z.infer<typeof PlacedShipSchema>;

export const PlacementSubmitSchema = z.object({
  actionId: ActionIdSchema,
  gameId: z.string().min(1),
  ships: z.array(PlacedShipSchema).min(1),
});
export type PlacementSubmitPayload = z.infer<typeof PlacementSubmitSchema>;

export const ShotFireSchema = z.object({
  actionId: ActionIdSchema,
  gameId: z.string().min(1),
  x: z.number().int().min(0),
  y: z.number().int().min(0),
});
export type ShotFirePayload = z.infer<typeof ShotFireSchema>;

export const GameJoinSchema = z.object({
  gameId: z.string().min(1),
});

export const CreateGameBodySchema = z.object({
  actionId: ActionIdSchema,
  config: z.object({
    boardSize: z.number().int().min(6).max(16),
    fleet: z.array(z.object({
      shipType: ShipTypeSchema,
      count: z.number().int().min(0).max(10),
    })).min(1),
    maxShotsPerPlayer: z.number().int().positive(),
    turnTimerSec: z.number().int().min(10).max(120),
    gameTimeLimitSec: z.number().int().positive(),
    firstMove: z.enum(['host', 'opponent', 'random']).default('random'),
  }),
});
export type CreateGameBody = z.infer<typeof CreateGameBodySchema>;

export const JoinGameBodySchema = z.object({
  actionId: ActionIdSchema,
});

export const NicknameBodySchema = z.object({
  nickname: z.string()
    .min(2).max(20)
    .regex(/^[a-zA-Z0-9_-]+$/, 'Nickname must be alphanumeric with _ or -'),
});
export type NicknameBody = z.infer<typeof NicknameBodySchema>;
```

- [ ] **Step 2: Commit**

```bash
git add packages/shared/src/schemas/events.ts
git commit -m "feat(shared): add WebSocket and REST event zod schemas"
```

---

## Task 6 — Shared types

**Files:**
- Create: `packages/shared/src/types/errors.ts`
- Create: `packages/shared/src/types/lobby.ts`
- Create: `packages/shared/src/types/gameView.ts`

- [ ] **Step 1: Create errors.ts**

```ts
// packages/shared/src/types/errors.ts
export const ERROR_CODES = [
  'VALIDATION_ERROR',
  'NICKNAME_TAKEN',
  'NICKNAME_INVALID',
  'SESSION_REQUIRED',
  'CSRF_INVALID',
  'NOT_PLAYER_IN_GAME',
  'NOT_GAME_HOST',
  'WRONG_PHASE',
  'NOT_YOUR_TURN',
  'CELL_ALREADY_FIRED',
  'OUT_OF_SHOTS',
  'GAME_FULL',
  'GAME_NOT_FOUND',
  'CANNOT_JOIN_OWN_GAME',
  'ALREADY_IN_GAME',
  'FLEET_TOO_LARGE',
  'SHOTS_BELOW_MIN',
  'CONFIG_INVALID',
  'PLACEMENT_INVALID',
  'PLACEMENT_IMPOSSIBLE',
  'GAME_PAUSED',
  'RATE_LIMITED',
  'INTERNAL',
] as const;

export type ErrorCode = (typeof ERROR_CODES)[number];

export type ApiError = {
  code: ErrorCode;
  message: string;
  details?: Record<string, unknown>;
};

export type ApiResponse<T> =
  | { ok: true; data: T }
  | { ok: false; error: ApiError };
```

- [ ] **Step 2: Create lobby.ts**

```ts
// packages/shared/src/types/lobby.ts
export type LobbyGame = {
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

- [ ] **Step 3: Create gameView.ts**

```ts
// packages/shared/src/types/gameView.ts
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
```

- [ ] **Step 4: Commit**

```bash
git add packages/shared/src/types/
git commit -m "feat(shared): add GameView, LobbyGame, ErrorCode types"
```

---

## Task 7 — Utilities: configHash

**Files:**
- Create: `packages/shared/src/util/configHash.ts`
- Create: `packages/shared/src/__tests__/configHash.test.ts`

- [ ] **Step 1: Write failing test**

```ts
// packages/shared/src/__tests__/configHash.test.ts
import { describe, it, expect } from 'vitest';
import { computeConfigHash } from '../util/configHash';

const cfg = {
  boardSize: 8,
  fleet: [
    { shipType: 'CRUISER'   as const, count: 1 },
    { shipType: 'SUBMARINE' as const, count: 2 },
    { shipType: 'DESTROYER' as const, count: 2 },
  ],
  maxShotsPerPlayer: 18,
};

describe('computeConfigHash', () => {
  it('returns a 64-char hex string', () => {
    const hash = computeConfigHash(cfg);
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
  });

  it('is deterministic', () => {
    expect(computeConfigHash(cfg)).toBe(computeConfigHash(cfg));
  });

  it('normalises fleet order (same hash regardless of input order)', () => {
    const reordered = {
      ...cfg,
      fleet: [...cfg.fleet].reverse(),
    };
    expect(computeConfigHash(cfg)).toBe(computeConfigHash(reordered));
  });

  it('produces different hash when boardSize changes', () => {
    expect(computeConfigHash(cfg)).not.toBe(
      computeConfigHash({ ...cfg, boardSize: 10 }),
    );
  });

  it('produces different hash when maxShots changes', () => {
    expect(computeConfigHash(cfg)).not.toBe(
      computeConfigHash({ ...cfg, maxShotsPerPlayer: 25 }),
    );
  });
});
```

- [ ] **Step 2: Run — expect FAIL**

```bash
pnpm --filter @battleship/shared test
```

Expected: FAIL — `Cannot find module '../util/configHash'`

- [ ] **Step 3: Implement configHash.ts**

```ts
// packages/shared/src/util/configHash.ts
import { createHash } from 'crypto';
import type { GameConfig } from '../schemas/gameConfig';

type HashInput = Pick<GameConfig, 'boardSize' | 'fleet' | 'maxShotsPerPlayer'>;

export function computeConfigHash(config: HashInput): string {
  const normalised = {
    boardSize: config.boardSize,
    fleet: [...config.fleet]
      .sort((a, b) => a.shipType.localeCompare(b.shipType))
      .map(e => ({ shipType: e.shipType, count: e.count })),
    maxShotsPerPlayer: config.maxShotsPerPlayer,
  };
  return createHash('sha256')
    .update(`v1:${JSON.stringify(normalised)}`)
    .digest('hex');
}
```

- [ ] **Step 4: Run — expect PASS**

```bash
pnpm --filter @battleship/shared test
```

Expected: 5 configHash tests pass.

- [ ] **Step 5: Commit**

```bash
git add packages/shared/src/util/configHash.ts packages/shared/src/__tests__/configHash.test.ts
git commit -m "feat(shared): add computeConfigHash utility"
```

---

## Task 8 — Utilities: coord

**Files:**
- Create: `packages/shared/src/util/coord.ts`
- Create: `packages/shared/src/__tests__/coord.test.ts`

- [ ] **Step 1: Write failing test**

```ts
// packages/shared/src/__tests__/coord.test.ts
import { describe, it, expect } from 'vitest';
import { inBounds, cellsForShip } from '../util/coord';

describe('inBounds', () => {
  it('accepts cells within the board', () => {
    expect(inBounds(0, 0, 8)).toBe(true);
    expect(inBounds(7, 7, 8)).toBe(true);
  });
  it('rejects cells outside the board', () => {
    expect(inBounds(-1, 0, 8)).toBe(false);
    expect(inBounds(8, 0, 8)).toBe(false);
    expect(inBounds(0, 8, 8)).toBe(false);
  });
  it('rejects non-integer coords', () => {
    expect(inBounds(1.5, 0, 8)).toBe(false);
  });
});

describe('cellsForShip', () => {
  it('generates horizontal cells for a 3-cell cruiser', () => {
    expect(cellsForShip(2, 3, 'H', 3)).toEqual([
      [2, 3], [3, 3], [4, 3],
    ]);
  });
  it('generates vertical cells for a 2-cell destroyer', () => {
    expect(cellsForShip(5, 1, 'V', 2)).toEqual([
      [5, 1], [5, 2],
    ]);
  });
  it('generates single cell for submarine', () => {
    expect(cellsForShip(0, 0, 'H', 1)).toEqual([[0, 0]]);
  });
});
```

- [ ] **Step 2: Run — expect FAIL**

```bash
pnpm --filter @battleship/shared test
```

Expected: FAIL — `Cannot find module '../util/coord'`

- [ ] **Step 3: Implement coord.ts**

```ts
// packages/shared/src/util/coord.ts
export function inBounds(x: number, y: number, boardSize: number): boolean {
  return (
    Number.isInteger(x) && Number.isInteger(y) &&
    x >= 0 && x < boardSize &&
    y >= 0 && y < boardSize
  );
}

export function cellsForShip(
  anchorX: number,
  anchorY: number,
  orientation: 'H' | 'V',
  cellCount: number,
): [number, number][] {
  return Array.from({ length: cellCount }, (_, i) =>
    orientation === 'H'
      ? [anchorX + i, anchorY] as [number, number]
      : [anchorX, anchorY + i] as [number, number],
  );
}
```

- [ ] **Step 4: Run all shared tests — expect PASS**

```bash
pnpm --filter @battleship/shared test
```

Expected: all tests pass (configHash ×5, coord ×5, gameConfig ×8 = 18 total).

- [ ] **Step 5: Commit**

```bash
git add packages/shared/src/util/coord.ts packages/shared/src/__tests__/coord.test.ts
git commit -m "feat(shared): add inBounds and cellsForShip coord utilities"
```

---

## Task 9 — Barrel export and build

**Files:**
- Create: `packages/shared/src/index.ts`

- [ ] **Step 1: Create index.ts barrel**

```ts
// packages/shared/src/index.ts
export * from './schemas/shipRegistry';
export * from './schemas/gameConfig';
export * from './schemas/events';
export * from './types/errors';
export * from './types/lobby';
export * from './types/gameView';
export * from './util/configHash';
export * from './util/coord';
```

- [ ] **Step 2: Build and verify types compile**

```bash
pnpm --filter @battleship/shared build
```

Expected: `dist/index.js`, `dist/index.cjs`, `dist/index.d.ts` created with no errors.

- [ ] **Step 3: Verify typecheck**

```bash
pnpm --filter @battleship/shared typecheck
```

Expected: no TypeScript errors.

- [ ] **Step 4: Commit**

```bash
git add packages/shared/src/index.ts
git commit -m "feat(shared): add barrel export and verify build"
```
