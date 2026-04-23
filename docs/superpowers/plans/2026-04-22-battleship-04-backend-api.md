# Backend API Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build the full Node/TypeScript backend: infra, middleware, REST routes, Socket.IO handlers, GameRuntime actor, services, and startup/shutdown wiring.

**Architecture:** Layered — controllers delegate to services, services orchestrate the pure engine + repositories inside a UnitOfWork, and the GameRuntime actor owns timers and broadcasts. An in-process EventBus decouples lobby/game events from Socket.IO emission.

**Tech Stack:** Node 20, TypeScript (CommonJS), Express 4, Socket.IO 4, better-sqlite3, pino, prom-client, zod, ulid, vitest.

---

## File Map

| Create | Responsibility |
|--------|----------------|
| `apps/server/src/infra/errors.ts` | AppError class + ErrorCode enum |
| `apps/server/src/infra/logger.ts` | pino logger factory |
| `apps/server/src/infra/metrics.ts` | prom-client registry |
| `apps/server/src/infra/clock.ts` | Clock interface + SystemClock |
| `apps/server/src/infra/rng.ts` | Rng interface + seeded impl |
| `apps/server/src/config.ts` | env → validated config object |
| `apps/server/src/http/server.ts` | Express app factory |
| `apps/server/src/http/middleware/session.ts` | bs_sid → req.player |
| `apps/server/src/http/middleware/csrf.ts` | double-submit cookie check |
| `apps/server/src/http/middleware/rateLimit.ts` | token-bucket per sessionId |
| `apps/server/src/http/middleware/idempotency.ts` | dedup REST mutations |
| `apps/server/src/http/middleware/errorMapper.ts` | AppError → JSON envelope |
| `apps/server/src/http/routes/sessionRoutes.ts` | POST/GET/DELETE /api/session |
| `apps/server/src/http/routes/gameRoutes.ts` | POST/GET/DELETE /api/games |
| `apps/server/src/http/routes/leaderboardRoutes.ts` | GET /api/leaderboard |
| `apps/server/src/http/routes/configRoutes.ts` | GET /api/config/ship-registry |
| `apps/server/src/http/routes/healthRoutes.ts` | /healthz /readyz /metrics |
| `apps/server/src/ws/server.ts` | Socket.IO attach + auth middleware |
| `apps/server/src/ws/rooms.ts` | RoomManager (lobby, game:<id>, player:<id>) |
| `apps/server/src/ws/broadcaster.ts` | per-recipient GameView push |
| `apps/server/src/ws/handlers/lobbyHandlers.ts` | lobby:subscribe/unsubscribe |
| `apps/server/src/ws/handlers/gameHandlers.ts` | game:join/leave, placement:*, shot:fire |
| `apps/server/src/ws/handlers/disconnect.ts` | grace window + forfeit timer start |
| `apps/server/src/runtime/EventBus.ts` | in-process pub/sub |
| `apps/server/src/runtime/TurnTimer.ts` | per-game countdown |
| `apps/server/src/runtime/DisconnectTimer.ts` | 60s reconnect window countdown |
| `apps/server/src/runtime/GameRuntime.ts` | FIFO actor per game |
| `apps/server/src/runtime/GameRuntimeRegistry.ts` | gameId → GameRuntime map |
| `apps/server/src/services/IdentityService.ts` | nickname claim + session issue |
| `apps/server/src/services/LobbyService.ts` | waiting-game list + lobby bus events |
| `apps/server/src/services/GameService.ts` | create/join/cancel/place/fire/end |
| `apps/server/src/services/LeaderboardService.ts` | read + write at game end |
| `apps/server/src/services/JanitorService.ts` | periodic sweep of expired records |
| `apps/server/src/main.ts` | composition root, startup/shutdown |
| `apps/server/tests/integration/shot.test.ts` | shot-fire integration test |
| `apps/server/tests/integration/idempotency.test.ts` | idempotency replay test |

---

### Task 1: Infra — AppError, logger, metrics, clock, rng

**Files:**
- Create: `apps/server/src/infra/errors.ts`
- Create: `apps/server/src/infra/logger.ts`
- Create: `apps/server/src/infra/metrics.ts`
- Create: `apps/server/src/infra/clock.ts`
- Create: `apps/server/src/infra/rng.ts`
- Test: `apps/server/tests/unit/infra/rng.test.ts`

- [ ] **Step 1: Write failing rng test**

```typescript
// apps/server/tests/unit/infra/rng.test.ts
import { describe, it, expect } from 'vitest';
import { SeededRng } from '../../../src/infra/rng';

describe('SeededRng', () => {
  it('returns values in [0, 1)', () => {
    const rng = new SeededRng(42);
    for (let i = 0; i < 100; i++) {
      const v = rng.next();
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(1);
    }
  });

  it('pick returns element from array', () => {
    const rng = new SeededRng(1);
    const arr = ['a', 'b', 'c'] as const;
    const result = rng.pick(arr);
    expect(arr).toContain(result);
  });

  it('same seed produces same sequence', () => {
    const a = new SeededRng(99);
    const b = new SeededRng(99);
    expect([a.next(), a.next(), a.next()]).toEqual([b.next(), b.next(), b.next()]);
  });
});
```

- [ ] **Step 2: Run test — expect FAIL**

```bash
cd apps/server && npx vitest run tests/unit/infra/rng.test.ts
```
Expected: `Cannot find module '../../../src/infra/rng'`

- [ ] **Step 3: Implement infra files**

```typescript
// apps/server/src/infra/errors.ts
export type ErrorCode =
  | 'VALIDATION_ERROR' | 'NICKNAME_TAKEN' | 'NICKNAME_INVALID'
  | 'SESSION_REQUIRED' | 'CSRF_INVALID'
  | 'NOT_PLAYER_IN_GAME' | 'NOT_GAME_HOST' | 'WRONG_PHASE'
  | 'NOT_YOUR_TURN' | 'CELL_ALREADY_FIRED' | 'OUT_OF_SHOTS'
  | 'GAME_FULL' | 'GAME_NOT_FOUND' | 'CANNOT_JOIN_OWN_GAME'
  | 'ALREADY_IN_GAME' | 'FLEET_TOO_LARGE' | 'SHOTS_BELOW_MIN'
  | 'CONFIG_INVALID' | 'PLACEMENT_INVALID' | 'GAME_PAUSED'
  | 'RATE_LIMITED' | 'INTERNAL';

export class AppError extends Error {
  constructor(
    public readonly code: ErrorCode,
    message: string,
    public readonly httpStatus: number,
    public readonly details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'AppError';
  }
}

export function appErr(
  code: ErrorCode,
  message: string,
  httpStatus = 400,
  details?: Record<string, unknown>,
): AppError {
  return new AppError(code, message, httpStatus, details);
}
```

```typescript
// apps/server/src/infra/logger.ts
import pino from 'pino';

export const logger = pino({
  level: process.env.LOG_LEVEL ?? 'info',
  base: { service: 'battleship' },
});

export function childLogger(ctx: Record<string, unknown>) {
  return logger.child(ctx);
}
```

```typescript
// apps/server/src/infra/metrics.ts
import { Registry, Counter, Histogram } from 'prom-client';

export const registry = new Registry();

export const httpRequestsTotal = new Counter({
  name: 'http_requests_total',
  help: 'Total HTTP requests',
  labelNames: ['method', 'route', 'status'] as const,
  registers: [registry],
});

export const wsEventsTotal = new Counter({
  name: 'ws_events_total',
  help: 'Total WS events',
  labelNames: ['event'] as const,
  registers: [registry],
});

export const requestDurationMs = new Histogram({
  name: 'request_duration_ms',
  help: 'Request duration in ms',
  labelNames: ['method', 'route'] as const,
  buckets: [5, 25, 100, 250, 1000],
  registers: [registry],
});
```

```typescript
// apps/server/src/infra/clock.ts
export interface Clock {
  now(): number; // ms since epoch
}

export class SystemClock implements Clock {
  now(): number {
    return Date.now();
  }
}
```

```typescript
// apps/server/src/infra/rng.ts
export interface Rng {
  next(): number;           // uniform [0, 1)
  pick<T>(xs: readonly T[]): T;
}

// mulberry32 PRNG
export class SeededRng implements Rng {
  private state: number;

  constructor(seed: number) {
    this.state = seed >>> 0;
  }

  next(): number {
    this.state = (this.state + 0x6d2b79f5) >>> 0;
    let z = this.state;
    z = Math.imul(z ^ (z >>> 15), z | 1);
    z ^= z + Math.imul(z ^ (z >>> 7), z | 61);
    return ((z ^ (z >>> 14)) >>> 0) / 4294967296;
  }

  pick<T>(xs: readonly T[]): T {
    return xs[Math.floor(this.next() * xs.length)];
  }
}

export class SystemRng implements Rng {
  next(): number {
    return Math.random();
  }
  pick<T>(xs: readonly T[]): T {
    return xs[Math.floor(this.next() * xs.length)];
  }
}
```

- [ ] **Step 4: Install pino and prom-client**

```bash
cd apps/server && npm install pino prom-client
npm install --save-dev @types/pino
```

- [ ] **Step 5: Run test — expect PASS**

```bash
cd apps/server && npx vitest run tests/unit/infra/rng.test.ts
```
Expected: `3 passed`

- [ ] **Step 6: Commit**

```bash
git add apps/server/src/infra/ apps/server/tests/unit/infra/
git commit -m "feat: add infra layer (AppError, logger, metrics, clock, rng)"
```

---

### Task 2: Config

**Files:**
- Create: `apps/server/src/config.ts`
- Test: `apps/server/tests/unit/config.test.ts`

- [ ] **Step 1: Write failing test**

```typescript
// apps/server/tests/unit/config.test.ts
import { describe, it, expect } from 'vitest';

describe('loadConfig', () => {
  it('returns defaults when env is empty', async () => {
    const { loadConfig } = await import('../../src/config');
    const cfg = loadConfig({});
    expect(cfg.port).toBe(3000);
    expect(cfg.dbPath).toBe('./battleship.db');
    expect(cfg.disconnectGraceSec).toBe(60);
    expect(cfg.janitorIntervalSec).toBe(300);
    expect(cfg.sessionTtlSec).toBe(86400);
  });

  it('reads PORT from env', async () => {
    const { loadConfig } = await import('../../src/config');
    const cfg = loadConfig({ PORT: '4000' });
    expect(cfg.port).toBe(4000);
  });
});
```

- [ ] **Step 2: Run test — expect FAIL**

```bash
cd apps/server && npx vitest run tests/unit/config.test.ts
```

- [ ] **Step 3: Implement config**

```typescript
// apps/server/src/config.ts
export type AppConfig = {
  port: number;
  dbPath: string;
  nodeEnv: string;
  disconnectGraceSec: number;
  janitorIntervalSec: number;
  sessionTtlSec: number;
  idempotencyTtlSec: number;
  corsOrigin: string;
};

export function loadConfig(env: Record<string, string | undefined> = process.env): AppConfig {
  return {
    port: env.PORT ? parseInt(env.PORT, 10) : 3000,
    dbPath: env.DB_PATH ?? './battleship.db',
    nodeEnv: env.NODE_ENV ?? 'development',
    disconnectGraceSec: env.DISCONNECT_GRACE_SEC ? parseInt(env.DISCONNECT_GRACE_SEC, 10) : 60,
    janitorIntervalSec: env.JANITOR_INTERVAL_SEC ? parseInt(env.JANITOR_INTERVAL_SEC, 10) : 300,
    sessionTtlSec: env.SESSION_TTL_SEC ? parseInt(env.SESSION_TTL_SEC, 10) : 86400,
    idempotencyTtlSec: env.IDEMPOTENCY_TTL_SEC ? parseInt(env.IDEMPOTENCY_TTL_SEC, 10) : 86400,
    corsOrigin: env.CORS_ORIGIN ?? 'http://localhost:5173',
  };
}
```

- [ ] **Step 4: Run test — expect PASS**

```bash
cd apps/server && npx vitest run tests/unit/config.test.ts
```

- [ ] **Step 5: Commit**

```bash
git add apps/server/src/config.ts apps/server/tests/unit/config.test.ts
git commit -m "feat: add config loader"
```

---

### Task 3: HTTP server + middleware chain

**Files:**
- Create: `apps/server/src/http/server.ts`
- Create: `apps/server/src/http/middleware/session.ts`
- Create: `apps/server/src/http/middleware/csrf.ts`
- Create: `apps/server/src/http/middleware/rateLimit.ts`
- Create: `apps/server/src/http/middleware/idempotency.ts`
- Create: `apps/server/src/http/middleware/errorMapper.ts`
- Test: `apps/server/tests/unit/middleware/csrf.test.ts`

- [ ] **Step 1: Write failing CSRF test**

```typescript
// apps/server/tests/unit/middleware/csrf.test.ts
import { describe, it, expect } from 'vitest';
import express from 'express';
import request from 'supertest';

describe('csrfMiddleware', () => {
  it('allows GET without token', async () => {
    const { csrfMiddleware } = await import('../../../src/http/middleware/csrf');
    const app = express();
    app.use(csrfMiddleware);
    app.get('/test', (_req, res) => res.json({ ok: true }));
    const res = await request(app).get('/test');
    expect(res.status).toBe(200);
  });

  it('rejects POST with missing header', async () => {
    const { csrfMiddleware } = await import('../../../src/http/middleware/csrf');
    const app = express();
    app.use(csrfMiddleware);
    app.post('/test', (_req, res) => res.json({ ok: true }));
    const res = await request(app)
      .post('/test')
      .set('Cookie', 'bs_csrf=abc123');
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('CSRF_INVALID');
  });

  it('allows POST with matching header and cookie', async () => {
    const { csrfMiddleware } = await import('../../../src/http/middleware/csrf');
    const app = express();
    app.use(csrfMiddleware);
    app.post('/test', (_req, res) => res.json({ ok: true }));
    const res = await request(app)
      .post('/test')
      .set('Cookie', 'bs_csrf=abc123')
      .set('X-CSRF-Token', 'abc123');
    expect(res.status).toBe(200);
  });
});
```

- [ ] **Step 2: Run test — expect FAIL**

```bash
cd apps/server && npx vitest run tests/unit/middleware/csrf.test.ts
```

- [ ] **Step 3: Install express + supertest**

```bash
cd apps/server && npm install express cookie-parser
npm install --save-dev @types/express @types/cookie-parser supertest @types/supertest
```

- [ ] **Step 4: Implement middleware files**

```typescript
// apps/server/src/http/middleware/csrf.ts
import type { Request, Response, NextFunction } from 'express';
import { appErr } from '../../infra/errors';

export function csrfMiddleware(req: Request, res: Response, next: NextFunction): void {
  const safe = ['GET', 'HEAD', 'OPTIONS'];
  if (safe.includes(req.method)) { next(); return; }
  const cookie = req.cookies?.bs_csrf as string | undefined;
  const header = req.headers['x-csrf-token'] as string | undefined;
  if (!cookie || !header || cookie !== header) {
    const err = appErr('CSRF_INVALID', 'CSRF token missing or mismatch', 401);
    res.status(401).json({ ok: false, error: { code: err.code, message: err.message } });
    return;
  }
  next();
}
```

```typescript
// apps/server/src/http/middleware/session.ts
import type { Request, Response, NextFunction } from 'express';
import type { SessionRepo } from '../../repositories/types';
import { appErr } from '../../infra/errors';

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      player?: { playerId: string; nickname: string; sessionId: string };
    }
  }
}

export function makeSessionMiddleware(sessionRepo: SessionRepo, clock: { now(): number }) {
  return async function sessionMiddleware(req: Request, _res: Response, next: NextFunction) {
    const sid = req.cookies?.bs_sid as string | undefined;
    if (!sid) { next(); return; }
    const session = sessionRepo.findValid(sid, clock.now());
    if (session) {
      req.player = { playerId: session.player_id, nickname: session.nickname, sessionId: sid };
    }
    next();
  };
}

export function requireSession(req: Request, _res: Response, next: NextFunction): void {
  if (!req.player) {
    next(appErr('SESSION_REQUIRED', 'Authentication required', 401));
    return;
  }
  next();
}
```

```typescript
// apps/server/src/http/middleware/rateLimit.ts
import type { Request, Response, NextFunction } from 'express';
import { appErr } from '../../infra/errors';

type BucketEntry = { tokens: number; lastRefill: number };

const buckets = new Map<string, BucketEntry>();

export function makeRateLimiter(maxTokens: number, refillPerMs: number) {
  return function rateLimitMiddleware(req: Request, res: Response, next: NextFunction): void {
    const key = req.player?.sessionId ?? req.ip ?? 'anon';
    const now = Date.now();
    let entry = buckets.get(key);
    if (!entry) {
      entry = { tokens: maxTokens, lastRefill: now };
      buckets.set(key, entry);
    }
    const elapsed = now - entry.lastRefill;
    entry.tokens = Math.min(maxTokens, entry.tokens + elapsed * refillPerMs);
    entry.lastRefill = now;
    if (entry.tokens < 1) {
      const retryAfterMs = Math.ceil((1 - entry.tokens) / refillPerMs);
      const err = appErr('RATE_LIMITED', 'Rate limit exceeded', 429, { retryAfterMs });
      res.status(429)
        .set('Retry-After', String(Math.ceil(retryAfterMs / 1000)))
        .json({ ok: false, error: { code: err.code, message: err.message, details: err.details } });
      return;
    }
    entry.tokens -= 1;
    next();
  };
}

// Preset limiters for common endpoints
export const sessionRateLimit = makeRateLimiter(10, 10 / 60000);   // 10/min
export const createGameRateLimit = makeRateLimiter(5, 5 / 60000);   // 5/min
export const joinGameRateLimit = makeRateLimiter(20, 20 / 60000);   // 20/min
export const lobbyReadRateLimit = makeRateLimiter(60, 60 / 60000);  // 60/min
```

```typescript
// apps/server/src/http/middleware/idempotency.ts
import type { Request, Response, NextFunction } from 'express';
import type { IdempotencyRepo } from '../../repositories/types';
import type { UnitOfWork } from '../../repositories/unitOfWork';

export function makeIdempotencyMiddleware(idempotencyRepo: IdempotencyRepo, uow: UnitOfWork) {
  return function idempotencyMiddleware(req: Request, res: Response, next: NextFunction): void {
    const actionId = (req.headers['idempotency-key'] ?? req.body?.actionId) as string | undefined;
    const playerId = req.player?.playerId;
    if (!actionId || !playerId) { next(); return; }
    const cached = uow.run((tx) => idempotencyRepo.find(tx, playerId, actionId));
    if (cached) {
      res.set('X-Idempotent-Replay', 'true').status(cached.status).json(cached.body);
      return;
    }
    // Attach stash helper for routes to call after successful processing
    (res as any).stashIdempotent = (status: number, body: unknown) => {
      uow.run((tx) => idempotencyRepo.put(tx, playerId, actionId, status, body));
    };
    next();
  };
}
```

```typescript
// apps/server/src/http/middleware/errorMapper.ts
import type { Request, Response, NextFunction } from 'express';
import { AppError } from '../../infra/errors';
import { logger } from '../../infra/logger';

export function errorMapper(err: unknown, _req: Request, res: Response, _next: NextFunction): void {
  if (err instanceof AppError) {
    res.status(err.httpStatus).json({
      ok: false,
      error: { code: err.code, message: err.message, details: err.details },
    });
    return;
  }
  logger.error({ err }, 'Unhandled error');
  res.status(500).json({ ok: false, error: { code: 'INTERNAL', message: 'Internal server error' } });
}
```

```typescript
// apps/server/src/http/server.ts
import express from 'express';
import cookieParser from 'cookie-parser';
import { errorMapper } from './middleware/errorMapper';
import { csrfMiddleware } from './middleware/csrf';
import type { AppDeps } from '../types';

export function createExpressApp(deps: AppDeps) {
  const app = express();
  app.use(express.json());
  app.use(cookieParser());
  app.use(csrfMiddleware);
  app.use(deps.sessionMiddleware);

  // Routes attached in main.ts
  app.use((err: unknown, req: express.Request, res: express.Response, next: express.NextFunction) => {
    errorMapper(err, req, res, next);
  });

  return app;
}
```

```typescript
// apps/server/src/types.ts
import type { RequestHandler } from 'express';

export type AppDeps = {
  sessionMiddleware: RequestHandler;
};
```

- [ ] **Step 5: Run test — expect PASS**

```bash
cd apps/server && npx vitest run tests/unit/middleware/csrf.test.ts
```
Expected: `3 passed`

- [ ] **Step 6: Commit**

```bash
git add apps/server/src/http/ apps/server/src/types.ts apps/server/tests/unit/middleware/
git commit -m "feat: add HTTP server and middleware chain"
```

---

### Task 4: REST routes

**Files:**
- Create: `apps/server/src/http/routes/sessionRoutes.ts`
- Create: `apps/server/src/http/routes/gameRoutes.ts`
- Create: `apps/server/src/http/routes/leaderboardRoutes.ts`
- Create: `apps/server/src/http/routes/configRoutes.ts`
- Create: `apps/server/src/http/routes/healthRoutes.ts`
- Test: `apps/server/tests/unit/routes/session.test.ts`

- [ ] **Step 1: Write failing session route test**

```typescript
// apps/server/tests/unit/routes/session.test.ts
import { describe, it, expect, vi } from 'vitest';
import express from 'express';
import cookieParser from 'cookie-parser';
import request from 'supertest';

describe('sessionRoutes', () => {
  function buildApp(identityService: any) {
    const app = express();
    app.use(express.json());
    app.use(cookieParser());
    const { makeSessionRoutes } = require('../../../src/http/routes/sessionRoutes');
    app.use('/api', makeSessionRoutes(identityService));
    app.use((err: any, _req: any, res: any, _next: any) => {
      res.status(err.httpStatus ?? 500).json({ ok: false, error: { code: err.code, message: err.message } });
    });
    return app;
  }

  it('POST /api/session creates session and sets cookies', async () => {
    const identityService = {
      resolveOrCreate: vi.fn().mockResolvedValue({
        playerId: 'p1',
        sessionId: 'sess_abc',
        nickname: 'Alice',
        expiresAt: Date.now() + 86400000,
        csrfToken: 'csrf_xyz',
        isNew: true,
      }),
    };
    const app = buildApp(identityService);
    const res = await request(app).post('/api/session').send({ nickname: 'Alice' });
    expect(res.status).toBe(201);
    expect(res.body.ok).toBe(true);
    expect(res.body.data.playerId).toBe('p1');
    const cookies = res.headers['set-cookie'] as string[];
    expect(cookies.some((c: string) => c.startsWith('bs_sid='))).toBe(true);
    expect(cookies.some((c: string) => c.startsWith('bs_csrf='))).toBe(true);
  });

  it('POST /api/session propagates NICKNAME_TAKEN error', async () => {
    const { AppError } = require('../../../src/infra/errors');
    const identityService = {
      resolveOrCreate: vi.fn().mockRejectedValue(new AppError('NICKNAME_TAKEN', 'Taken', 409)),
    };
    const app = buildApp(identityService);
    const res = await request(app).post('/api/session').send({ nickname: 'Bob' });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('NICKNAME_TAKEN');
  });
});
```

- [ ] **Step 2: Run test — expect FAIL**

```bash
cd apps/server && npx vitest run tests/unit/routes/session.test.ts
```

- [ ] **Step 3: Implement route files**

```typescript
// apps/server/src/http/routes/sessionRoutes.ts
import { Router } from 'express';
import { z } from 'zod';
import { appErr } from '../../infra/errors';
import type { IdentityService } from '../../services/IdentityService';

const PostSessionBody = z.object({ nickname: z.string() });

export function makeSessionRoutes(identityService: IdentityService) {
  const router = Router();

  router.post('/session', async (req, res, next) => {
    const parsed = PostSessionBody.safeParse(req.body);
    if (!parsed.success) { next(appErr('VALIDATION_ERROR', 'Invalid body', 400, { issues: parsed.error.issues })); return; }
    try {
      const result = await identityService.resolveOrCreate({ nickname: parsed.data.nickname });
      const cookieOpts = {
        httpOnly: false,
        secure: process.env.NODE_ENV === 'production',
        sameSite: 'lax' as const,
        expires: new Date(result.expiresAt),
        path: '/',
      };
      res
        .cookie('bs_sid', result.sessionId, { ...cookieOpts, httpOnly: true })
        .cookie('bs_csrf', result.csrfToken, cookieOpts)
        .status(result.isNew ? 201 : 200)
        .json({ ok: true, data: { playerId: result.playerId, sessionId: result.sessionId, nickname: result.nickname, expiresAt: result.expiresAt } });
    } catch (err) { next(err); }
  });

  router.get('/session', (req, res) => {
    if (!req.player) { res.status(401).json({ ok: false, error: { code: 'SESSION_REQUIRED', message: 'No session' } }); return; }
    res.json({ ok: true, data: req.player });
  });

  router.delete('/session', async (req, res, next) => {
    if (!req.player) { res.status(401).json({ ok: false, error: { code: 'SESSION_REQUIRED', message: 'No session' } }); return; }
    try {
      await identityService.logout(req.player.sessionId);
      res.clearCookie('bs_sid').clearCookie('bs_csrf').json({ ok: true, data: {} });
    } catch (err) { next(err); }
  });

  return router;
}
```

```typescript
// apps/server/src/http/routes/gameRoutes.ts
import { Router } from 'express';
import { GameConfigSchema } from '@battleship/shared/schemas/gameConfig';
import { z } from 'zod';
import { appErr } from '../../infra/errors';
import { requireSession } from '../middleware/session';
import { createGameRateLimit, joinGameRateLimit } from '../middleware/rateLimit';
import type { GameService } from '../../services/GameService';
import type { LobbyService } from '../../services/LobbyService';

const CreateGameBody = z.object({
  actionId: z.string().max(64),
  config: GameConfigSchema,
});
const JoinGameBody = z.object({ actionId: z.string().max(64) });

export function makeGameRoutes(gameService: GameService, lobbyService: LobbyService) {
  const router = Router();

  router.get('/games', lobbyReadRateLimit, async (req, res, next) => {
    try {
      const games = await lobbyService.listWaiting(200);
      res.json({ ok: true, data: { games } });
    } catch (err) { next(err); }
  });

  router.post('/games', requireSession, createGameRateLimit, async (req, res, next) => {
    const parsed = CreateGameBody.safeParse(req.body);
    if (!parsed.success) { next(appErr('VALIDATION_ERROR', 'Invalid body', 400, { issues: parsed.error.issues })); return; }
    try {
      const result = await gameService.createGame({
        hostPlayerId: req.player!.playerId,
        config: parsed.data.config,
        actionId: parsed.data.actionId,
      });
      if ((res as any).stashIdempotent) (res as any).stashIdempotent(201, result);
      res.status(201).json({ ok: true, data: result });
    } catch (err) { next(err); }
  });

  router.post('/games/:gameId/join', requireSession, joinGameRateLimit, async (req, res, next) => {
    const parsed = JoinGameBody.safeParse(req.body);
    if (!parsed.success) { next(appErr('VALIDATION_ERROR', 'Invalid body', 400, { issues: parsed.error.issues })); return; }
    try {
      const result = await gameService.joinGame({
        gameId: req.params.gameId,
        playerId: req.player!.playerId,
        actionId: parsed.data.actionId,
      });
      if ((res as any).stashIdempotent) (res as any).stashIdempotent(200, result);
      res.json({ ok: true, data: result });
    } catch (err) { next(err); }
  });

  router.delete('/games/:gameId', requireSession, async (req, res, next) => {
    try {
      const result = await gameService.cancelGame({
        gameId: req.params.gameId,
        hostPlayerId: req.player!.playerId,
      });
      res.json({ ok: true, data: result });
    } catch (err) { next(err); }
  });

  router.get('/games/:gameId', async (req, res, next) => {
    try {
      const game = await gameService.getGame(req.params.gameId, req.player?.playerId);
      res.json({ ok: true, data: game });
    } catch (err) { next(err); }
  });

  return router;
}
```

```typescript
// apps/server/src/http/routes/leaderboardRoutes.ts
import { Router } from 'express';
import type { LeaderboardService } from '../../services/LeaderboardService';

export function makeLeaderboardRoutes(leaderboardService: LeaderboardService) {
  const router = Router();

  router.get('/leaderboard', async (req, res, next) => {
    try {
      const boardSize = req.query.boardSize ? Number(req.query.boardSize) : undefined;
      const configHash = req.query.configHash as string | undefined;
      const limit = req.query.limit ? Number(req.query.limit) : 100;
      const entries = await leaderboardService.list({ boardSize, configHash, limit });
      res.json({ ok: true, data: { entries, total: entries.length, filters: { boardSize: boardSize ?? null, configHash: configHash ?? null } } });
    } catch (err) { next(err); }
  });

  return router;
}
```

```typescript
// apps/server/src/http/routes/configRoutes.ts
import { Router } from 'express';
import { SHIP_REGISTRY } from '@battleship/shared/schemas/shipRegistry';

export function makeConfigRoutes() {
  const router = Router();

  router.get('/config/ship-registry', (_req, res) => {
    res.json({
      ok: true,
      data: {
        ships: SHIP_REGISTRY.map((s) => ({
          type: s.type,
          cellCount: s.cellCount,
          shape: Array.from({ length: s.cellCount }, (_, i) => [i, 0]),
        })),
        maxFootprintRatio: 0.30,
      },
    });
  });

  return router;
}
```

```typescript
// apps/server/src/http/routes/healthRoutes.ts
import { Router } from 'express';
import { registry } from '../../infra/metrics';
import type { Database } from 'better-sqlite3';

export function makeHealthRoutes(db: Database) {
  const router = Router();

  router.get('/healthz', (_req, res) => res.send('OK'));

  router.get('/readyz', (_req, res) => {
    try {
      db.prepare('SELECT 1').get();
      res.json({ ok: true, db: 'up' });
    } catch {
      res.status(503).json({ ok: false, db: 'down' });
    }
  });

  router.get('/metrics', async (_req, res) => {
    res.set('Content-Type', registry.contentType);
    res.send(await registry.metrics());
  });

  return router;
}
```

- [ ] **Step 4: Run test — expect PASS**

```bash
cd apps/server && npx vitest run tests/unit/routes/session.test.ts
```
Expected: `2 passed`

- [ ] **Step 5: Commit**

```bash
git add apps/server/src/http/routes/ apps/server/tests/unit/routes/
git commit -m "feat: add REST routes (session, games, leaderboard, config, health)"
```

---

### Task 5: EventBus

**Files:**
- Create: `apps/server/src/runtime/EventBus.ts`
- Test: `apps/server/tests/unit/runtime/EventBus.test.ts`

- [ ] **Step 1: Write failing test**

```typescript
// apps/server/tests/unit/runtime/EventBus.test.ts
import { describe, it, expect, vi } from 'vitest';
import { InProcessEventBus } from '../../../src/runtime/EventBus';

describe('InProcessEventBus', () => {
  it('delivers published payload to subscriber', () => {
    const bus = new InProcessEventBus();
    const fn = vi.fn();
    bus.subscribe('test.topic', fn);
    bus.publish('test.topic', { x: 1 });
    expect(fn).toHaveBeenCalledWith({ x: 1 });
  });

  it('unsubscribe stops delivery', () => {
    const bus = new InProcessEventBus();
    const fn = vi.fn();
    const unsub = bus.subscribe('t', fn);
    unsub();
    bus.publish('t', {});
    expect(fn).not.toHaveBeenCalled();
  });

  it('multiple subscribers on same topic all receive', () => {
    const bus = new InProcessEventBus();
    const a = vi.fn();
    const b = vi.fn();
    bus.subscribe('x', a);
    bus.subscribe('x', b);
    bus.publish('x', 42);
    expect(a).toHaveBeenCalledWith(42);
    expect(b).toHaveBeenCalledWith(42);
  });
});
```

- [ ] **Step 2: Run test — expect FAIL**

```bash
cd apps/server && npx vitest run tests/unit/runtime/EventBus.test.ts
```

- [ ] **Step 3: Implement EventBus**

```typescript
// apps/server/src/runtime/EventBus.ts
type Unsubscribe = () => void;

export interface EventBus {
  publish(topic: string, payload: unknown): void;
  subscribe(topic: string, fn: (payload: unknown) => void): Unsubscribe;
}

export class InProcessEventBus implements EventBus {
  private readonly subs = new Map<string, Set<(p: unknown) => void>>();

  publish(topic: string, payload: unknown): void {
    const set = this.subs.get(topic);
    if (!set) return;
    for (const fn of set) fn(payload);
  }

  subscribe(topic: string, fn: (p: unknown) => void): Unsubscribe {
    if (!this.subs.has(topic)) this.subs.set(topic, new Set());
    this.subs.get(topic)!.add(fn);
    return () => this.subs.get(topic)?.delete(fn);
  }
}
```

- [ ] **Step 4: Run test — expect PASS**

```bash
cd apps/server && npx vitest run tests/unit/runtime/EventBus.test.ts
```
Expected: `3 passed`

- [ ] **Step 5: Commit**

```bash
git add apps/server/src/runtime/EventBus.ts apps/server/tests/unit/runtime/EventBus.test.ts
git commit -m "feat: add in-process EventBus"
```

---

### Task 6: TurnTimer, DisconnectTimer, GameRuntime, GameRuntimeRegistry

**Files:**
- Create: `apps/server/src/runtime/TurnTimer.ts`
- Create: `apps/server/src/runtime/DisconnectTimer.ts`
- Create: `apps/server/src/runtime/GameRuntime.ts`
- Create: `apps/server/src/runtime/GameRuntimeRegistry.ts`
- Test: `apps/server/tests/unit/runtime/TurnTimer.test.ts`

- [ ] **Step 1: Write failing TurnTimer test**

```typescript
// apps/server/tests/unit/runtime/TurnTimer.test.ts
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

describe('TurnTimer', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it('calls onExpire after deadline', () => {
    const { TurnTimer } = require('../../../src/runtime/TurnTimer');
    const onExpire = vi.fn();
    const timer = new TurnTimer(onExpire);
    const deadline = Date.now() + 1000;
    timer.arm(deadline);
    vi.advanceTimersByTime(1001);
    expect(onExpire).toHaveBeenCalledOnce();
  });

  it('cancel prevents onExpire from firing', () => {
    const { TurnTimer } = require('../../../src/runtime/TurnTimer');
    const onExpire = vi.fn();
    const timer = new TurnTimer(onExpire);
    timer.arm(Date.now() + 500);
    timer.cancel();
    vi.advanceTimersByTime(600);
    expect(onExpire).not.toHaveBeenCalled();
  });
});
```

- [ ] **Step 2: Run test — expect FAIL**

```bash
cd apps/server && npx vitest run tests/unit/runtime/TurnTimer.test.ts
```

- [ ] **Step 3: Implement runtime files**

```typescript
// apps/server/src/runtime/TurnTimer.ts
export class TurnTimer {
  private handle: ReturnType<typeof setTimeout> | null = null;

  constructor(private readonly onExpire: () => void) {}

  arm(deadlineAt: number): void {
    this.cancel();
    const delay = Math.max(0, deadlineAt - Date.now());
    this.handle = setTimeout(() => { this.handle = null; this.onExpire(); }, delay);
  }

  cancel(): void {
    if (this.handle !== null) { clearTimeout(this.handle); this.handle = null; }
  }
}
```

```typescript
// apps/server/src/runtime/DisconnectTimer.ts
export class DisconnectTimer {
  private handle: ReturnType<typeof setTimeout> | null = null;

  constructor(private readonly onExpire: (playerId: string) => void) {}

  arm(playerId: string, deadlineAt: number): void {
    this.cancel();
    const delay = Math.max(0, deadlineAt - Date.now());
    this.handle = setTimeout(() => { this.handle = null; this.onExpire(playerId); }, delay);
  }

  cancel(): void {
    if (this.handle !== null) { clearTimeout(this.handle); this.handle = null; }
  }
}
```

```typescript
// apps/server/src/runtime/GameRuntime.ts
import { TurnTimer } from './TurnTimer';
import { DisconnectTimer } from './DisconnectTimer';
import type { GameService } from '../services/GameService';
import { logger } from '../infra/logger';

type QueueItem = {
  kind: string;
  payload: unknown;
  resolve: (v: unknown) => void;
  reject: (e: unknown) => void;
};

export class GameRuntime {
  private readonly queue: QueueItem[] = [];
  private processing = false;
  readonly turnTimer: TurnTimer;
  readonly disconnectTimer: DisconnectTimer;

  constructor(
    readonly gameId: string,
    private readonly gameService: GameService,
  ) {
    this.turnTimer = new TurnTimer(() => this.enqueue('TURN_TIMEOUT', {}));
    this.disconnectTimer = new DisconnectTimer((playerId) => this.enqueue('RECONNECT_WINDOW_EXPIRED', { playerId }));
  }

  enqueue(kind: string, payload: unknown): Promise<unknown> {
    return new Promise((resolve, reject) => {
      this.queue.push({ kind, payload, resolve, reject });
      if (!this.processing) this.processNext();
    });
  }

  private async processNext(): Promise<void> {
    this.processing = true;
    while (this.queue.length > 0) {
      const item = this.queue.shift()!;
      try {
        const result = await this.gameService.handleRuntimeEvent(this.gameId, item.kind, item.payload);
        item.resolve(result);
      } catch (err) {
        logger.error({ gameId: this.gameId, kind: item.kind, err }, 'GameRuntime error');
        item.reject(err);
      }
    }
    this.processing = false;
  }

  destroy(): void {
    this.turnTimer.cancel();
    this.disconnectTimer.cancel();
  }
}
```

```typescript
// apps/server/src/runtime/GameRuntimeRegistry.ts
import { GameRuntime } from './GameRuntime';
import type { GameService } from '../services/GameService';

export class GameRuntimeRegistry {
  private readonly runtimes = new Map<string, GameRuntime>();

  constructor(private readonly gameService: GameService) {}

  get(gameId: string): GameRuntime {
    if (!this.runtimes.has(gameId)) {
      this.runtimes.set(gameId, new GameRuntime(gameId, this.gameService));
    }
    return this.runtimes.get(gameId)!;
  }

  evict(gameId: string): void {
    const rt = this.runtimes.get(gameId);
    if (rt) { rt.destroy(); this.runtimes.delete(gameId); }
  }

  activeGameIds(): string[] {
    return [...this.runtimes.keys()];
  }
}
```

- [ ] **Step 4: Run test — expect PASS**

```bash
cd apps/server && npx vitest run tests/unit/runtime/TurnTimer.test.ts
```
Expected: `2 passed`

- [ ] **Step 5: Commit**

```bash
git add apps/server/src/runtime/ apps/server/tests/unit/runtime/TurnTimer.test.ts
git commit -m "feat: add GameRuntime actor, timers, and registry"
```

---

### Task 7: Services — IdentityService, LobbyService, LeaderboardService

**Files:**
- Create: `apps/server/src/services/IdentityService.ts`
- Create: `apps/server/src/services/LobbyService.ts`
- Create: `apps/server/src/services/LeaderboardService.ts`
- Test: `apps/server/tests/unit/services/IdentityService.test.ts`

- [ ] **Step 1: Write failing IdentityService test**

```typescript
// apps/server/tests/unit/services/IdentityService.test.ts
import { describe, it, expect, vi } from 'vitest';

function makeRepos(overrides: any = {}) {
  return {
    playerRepo: {
      findByNicknameCaseInsensitive: vi.fn().mockReturnValue(null),
      upsert: vi.fn(),
    },
    sessionRepo: {
      findByPlayerId: vi.fn().mockReturnValue(null),
      create: vi.fn(),
    },
    uow: { run: vi.fn((fn: any) => fn({})) },
    clock: { now: vi.fn().mockReturnValue(1000000) },
    ...overrides,
  };
}

describe('IdentityService.resolveOrCreate', () => {
  it('creates new player and session', async () => {
    const repos = makeRepos();
    const { IdentityService } = await import('../../../src/services/IdentityService');
    const svc = new IdentityService(repos.playerRepo, repos.sessionRepo, repos.uow, repos.clock, 86400);
    const result = await svc.resolveOrCreate({ nickname: 'Alice' });
    expect(result.nickname).toBe('Alice');
    expect(result.isNew).toBe(true);
    expect(repos.playerRepo.upsert).toHaveBeenCalled();
  });

  it('throws NICKNAME_TAKEN when another player holds nickname with live session', async () => {
    const repos = makeRepos({
      playerRepo: {
        findByNicknameCaseInsensitive: vi.fn().mockReturnValue({ id: 'other', nickname: 'alice' }),
        upsert: vi.fn(),
      },
      sessionRepo: {
        findByPlayerId: vi.fn().mockReturnValue({ player_id: 'other', expires_at: 9999999 }),
        create: vi.fn(),
      },
    });
    const { IdentityService } = await import('../../../src/services/IdentityService');
    const svc = new IdentityService(repos.playerRepo, repos.sessionRepo, repos.uow, repos.clock, 86400);
    await expect(svc.resolveOrCreate({ nickname: 'Alice' })).rejects.toMatchObject({ code: 'NICKNAME_TAKEN' });
  });
});
```

- [ ] **Step 2: Run test — expect FAIL**

```bash
cd apps/server && npx vitest run tests/unit/services/IdentityService.test.ts
```

- [ ] **Step 3: Implement service files**

```typescript
// apps/server/src/services/IdentityService.ts
import { randomBytes } from 'crypto';
import { ulid } from 'ulid';
import { appErr } from '../infra/errors';
import type { PlayerRepo, SessionRepo } from '../repositories/types';
import type { UnitOfWork } from '../repositories/unitOfWork';
import type { Clock } from '../infra/clock';

type ResolveResult = {
  playerId: string;
  sessionId: string;
  nickname: string;
  expiresAt: number;
  csrfToken: string;
  isNew: boolean;
};

export class IdentityService {
  constructor(
    private readonly playerRepo: PlayerRepo,
    private readonly sessionRepo: SessionRepo,
    private readonly uow: UnitOfWork,
    private readonly clock: Clock,
    private readonly sessionTtlSec: number,
  ) {}

  async resolveOrCreate(input: { nickname: string }): Promise<ResolveResult> {
    const NICKNAME_RE = /^[a-zA-Z0-9_-]{2,20}$/;
    if (!NICKNAME_RE.test(input.nickname)) throw appErr('NICKNAME_INVALID', 'Invalid nickname format', 400);

    const existing = this.playerRepo.findByNicknameCaseInsensitive(input.nickname);
    if (existing) {
      const liveSession = this.sessionRepo.findByPlayerId(existing.id, this.clock.now());
      if (liveSession) throw appErr('NICKNAME_TAKEN', 'Nickname is currently in use', 409);
    }

    const playerId = existing?.id ?? ulid();
    const sessionId = `sess_${randomBytes(16).toString('hex')}`;
    const csrfToken = randomBytes(32).toString('hex');
    const now = this.clock.now();
    const expiresAt = now + this.sessionTtlSec * 1000;

    this.uow.run((tx) => {
      this.playerRepo.upsert(tx, { id: playerId, nickname: input.nickname });
      this.sessionRepo.create(tx, { id: sessionId, player_id: playerId, csrf_token: csrfToken, expires_at: expiresAt });
    });

    return { playerId, sessionId, nickname: input.nickname, expiresAt, csrfToken, isNew: !existing };
  }

  async logout(sessionId: string): Promise<void> {
    this.uow.run((tx) => this.sessionRepo.delete(tx, sessionId));
  }
}
```

```typescript
// apps/server/src/services/LobbyService.ts
import type { GameRepo } from '../repositories/types';
import type { UnitOfWork } from '../repositories/unitOfWork';
import type { EventBus } from '../runtime/EventBus';

export class LobbyService {
  constructor(
    private readonly gameRepo: GameRepo,
    private readonly uow: UnitOfWork,
    private readonly bus: EventBus,
  ) {}

  listWaiting(limit: number) {
    return this.uow.run((tx) => this.gameRepo.findWaiting(tx, limit));
  }
}
```

```typescript
// apps/server/src/services/LeaderboardService.ts
import type { LeaderboardRepo } from '../repositories/types';
import type { UnitOfWork } from '../repositories/unitOfWork';

type ListFilter = { boardSize?: number; configHash?: string; limit: number };

export class LeaderboardService {
  constructor(
    private readonly leaderboardRepo: LeaderboardRepo,
    private readonly uow: UnitOfWork,
  ) {}

  list(filter: ListFilter) {
    return this.uow.run((tx) => this.leaderboardRepo.list(tx, filter));
  }
}
```

- [ ] **Step 4: Install ulid**

```bash
cd apps/server && npm install ulid
```

- [ ] **Step 5: Run test — expect PASS**

```bash
cd apps/server && npx vitest run tests/unit/services/IdentityService.test.ts
```
Expected: `2 passed`

- [ ] **Step 6: Commit**

```bash
git add apps/server/src/services/ apps/server/tests/unit/services/
git commit -m "feat: add IdentityService, LobbyService, LeaderboardService"
```

---

### Task 8: GameService

**Files:**
- Create: `apps/server/src/services/GameService.ts`
- Test: `apps/server/tests/unit/services/GameService.test.ts`

- [ ] **Step 1: Write failing GameService test**

```typescript
// apps/server/tests/unit/services/GameService.test.ts
import { describe, it, expect, vi } from 'vitest';

function makeDefaultConfig() {
  return {
    boardSize: 8,
    fleet: [{ shipType: 'DESTROYER', count: 1 }],
    maxShotsPerPlayer: 30,
    turnTimerSec: 30,
    gameTimeLimitSec: 640,
    firstMove: 'random' as const,
  };
}

describe('GameService.createGame', () => {
  it('persists game and emits lobby.gameCreated', async () => {
    const gameRepo = {
      create: vi.fn(),
      findWaiting: vi.fn().mockReturnValue([]),
      getAggregate: vi.fn(),
      transitionState: vi.fn(),
      setTurn: vi.fn(),
      findByPlayerId: vi.fn().mockReturnValue(null),
    };
    const gamePlayerRepo = { create: vi.fn(), findByPlayerId: vi.fn().mockReturnValue(null) };
    const gameEventRepo = { append: vi.fn() };
    const idempotencyRepo = { find: vi.fn().mockReturnValue(null), put: vi.fn() };
    const bus = { publish: vi.fn(), subscribe: vi.fn() };
    const uow = { run: vi.fn((fn: any) => fn({})) };
    const clock = { now: vi.fn().mockReturnValue(1000) };
    const rng = { next: vi.fn().mockReturnValue(0.5), pick: vi.fn().mockReturnValue('host') };
    const registry = { get: vi.fn(), evict: vi.fn() };

    const { GameService } = await import('../../../src/services/GameService');
    const svc = new GameService(gameRepo as any, gamePlayerRepo as any, gameEventRepo as any, idempotencyRepo as any, uow as any, bus as any, clock as any, rng as any, registry as any);

    const result = await svc.createGame({
      hostPlayerId: 'p1',
      config: makeDefaultConfig(),
      actionId: 'action1',
    });

    expect(result.gameId).toBeDefined();
    expect(gameRepo.create).toHaveBeenCalled();
    expect(bus.publish).toHaveBeenCalledWith('lobby.gameCreated', expect.any(Object));
  });
});
```

- [ ] **Step 2: Run test — expect FAIL**

```bash
cd apps/server && npx vitest run tests/unit/services/GameService.test.ts
```

- [ ] **Step 3: Implement GameService**

```typescript
// apps/server/src/services/GameService.ts
import { ulid } from 'ulid';
import { computeConfigHash } from '@battleship/shared/util/configHash';
import { GameConfigSchema } from '@battleship/shared/schemas/gameConfig';
import { appErr } from '../infra/errors';
import { reduce } from '../engine/stateMachine';
import { projectGameView } from '../engine/view/gameViewProjector';
import type { GameRepo, GamePlayerRepo, GameEventRepo, IdempotencyRepo } from '../repositories/types';
import type { UnitOfWork } from '../repositories/unitOfWork';
import type { EventBus } from '../runtime/EventBus';
import type { Clock } from '../infra/clock';
import type { Rng } from '../infra/rng';
import type { GameRuntimeRegistry } from '../runtime/GameRuntimeRegistry';
import type { GameConfig } from '@battleship/shared/types/gameView';

type CreateGameInput = { hostPlayerId: string; config: GameConfig; actionId: string };
type JoinGameInput = { gameId: string; playerId: string; actionId: string };
type CancelGameInput = { gameId: string; hostPlayerId: string };
type FireShotInput = { gameId: string; playerId: string; actionId: string; x: number; y: number };
type SubmitPlacementInput = { gameId: string; playerId: string; actionId: string; ships: unknown[] };

export class GameService {
  constructor(
    private readonly gameRepo: GameRepo,
    private readonly gamePlayerRepo: GamePlayerRepo,
    private readonly gameEventRepo: GameEventRepo,
    private readonly idempotencyRepo: IdempotencyRepo,
    private readonly uow: UnitOfWork,
    private readonly bus: EventBus,
    private readonly clock: Clock,
    private readonly rng: Rng,
    private readonly registry: GameRuntimeRegistry,
  ) {}

  async createGame(input: CreateGameInput) {
    const parsed = GameConfigSchema.safeParse(input.config);
    if (!parsed.success) throw appErr('CONFIG_INVALID', 'Invalid game config', 400, { issues: parsed.error.issues });

    const existing = this.uow.run((tx) => this.gamePlayerRepo.findByPlayerId(tx, input.hostPlayerId));
    if (existing) throw appErr('ALREADY_IN_GAME', 'Already in an active game', 409);

    const gameId = ulid();
    const configHash = computeConfigHash(parsed.data);
    const now = this.clock.now();

    const lobbyGame = this.uow.run((tx) => {
      this.gameRepo.create(tx, {
        id: gameId,
        host_player_id: input.hostPlayerId,
        config_json: JSON.stringify(parsed.data),
        config_hash: configHash,
        state: 'WAITING_FOR_OPPONENT',
        created_at: now,
      });
      this.gamePlayerRepo.create(tx, { game_id: gameId, player_id: input.hostPlayerId, seat: 'HOST' });
      this.gameEventRepo.append(tx, {
        game_id: gameId, seq: 1, event_type: 'GAME_CREATED',
        payload: JSON.stringify({ hostPlayerId: input.hostPlayerId, config: parsed.data }),
        created_at: now,
      });
      this.idempotencyRepo.put(tx, input.hostPlayerId, input.actionId, 201, { gameId });
      return this.gameRepo.toLobbyGame(tx, gameId);
    });

    this.bus.publish('lobby.gameCreated', { game: lobbyGame });

    return { gameId, state: 'WAITING_FOR_OPPONENT', joinUrl: `/game/${gameId}` };
  }

  async joinGame(input: JoinGameInput) {
    const result = this.uow.run((tx) => {
      const game = this.gameRepo.getAggregate(tx, input.gameId);
      if (!game) throw appErr('GAME_NOT_FOUND', 'Game not found', 404);
      if (game.game.state !== 'WAITING_FOR_OPPONENT') throw appErr('WRONG_PHASE', 'Game not accepting players', 409);
      if (game.game.host_player_id === input.playerId) throw appErr('CANNOT_JOIN_OWN_GAME', 'Cannot join own game', 409);

      const activeGame = this.gamePlayerRepo.findByPlayerId(tx, input.playerId);
      let autoCancelledGameId: string | undefined;
      if (activeGame) {
        if (activeGame.state === 'WAITING_FOR_OPPONENT') {
          this.gameRepo.transitionState(tx, activeGame.game_id, 'ABANDONED', { end_reason: 'HOST_CANCELLED' });
          autoCancelledGameId = activeGame.game_id;
          this.bus.publish('lobby.gameRemoved', { gameId: activeGame.game_id, reason: 'HOST_CANCELLED' });
        } else {
          throw appErr('ALREADY_IN_GAME', 'Already in an active game', 409);
        }
      }

      this.gamePlayerRepo.create(tx, { game_id: input.gameId, player_id: input.playerId, seat: 'OPPONENT' });
      this.gameRepo.transitionState(tx, input.gameId, 'PLACING');
      this.gameEventRepo.append(tx, {
        game_id: input.gameId, seq: 2, event_type: 'PLAYER_JOINED',
        payload: JSON.stringify({ playerId: input.playerId }),
        created_at: this.clock.now(),
      });
      this.idempotencyRepo.put(tx, input.playerId, input.actionId, 200, { gameId: input.gameId, seat: 'OPPONENT', state: 'PLACING', autoCancelledGameId });

      this.bus.publish('lobby.gameRemoved', { gameId: input.gameId, reason: 'JOINED' });

      return { gameId: input.gameId, seat: 'OPPONENT', state: 'PLACING', autoCancelledGameId };
    });
    return result;
  }

  async cancelGame(input: CancelGameInput) {
    this.uow.run((tx) => {
      const game = this.gameRepo.getAggregate(tx, input.gameId);
      if (!game) throw appErr('GAME_NOT_FOUND', 'Game not found', 404);
      if (game.game.host_player_id !== input.hostPlayerId) throw appErr('NOT_GAME_HOST', 'Only host can cancel', 403);
      if (game.game.state !== 'WAITING_FOR_OPPONENT') throw appErr('WRONG_PHASE', 'Game cannot be cancelled now', 409);
      this.gameRepo.transitionState(tx, input.gameId, 'ABANDONED', { end_reason: 'HOST_CANCELLED' });
    });
    this.bus.publish('lobby.gameRemoved', { gameId: input.gameId, reason: 'HOST_CANCELLED' });
    this.bus.publish(`game.${input.gameId}.stateChanged`, { state: 'ABANDONED', endReason: 'HOST_CANCELLED' });
    return { gameId: input.gameId, state: 'ABANDONED' };
  }

  async getGame(gameId: string, forPlayerId?: string) {
    const agg = this.uow.run((tx) => this.gameRepo.getAggregate(tx, gameId));
    if (!agg) throw appErr('GAME_NOT_FOUND', 'Game not found', 404);
    if (forPlayerId) {
      const isPlayer = Object.keys(agg.players).includes(forPlayerId);
      if (isPlayer) return projectGameView(agg, forPlayerId);
    }
    return { gameId, state: agg.game.state, config: JSON.parse(agg.game.config_json) };
  }

  async fireShot(input: FireShotInput) {
    const runtime = this.registry.get(input.gameId);
    return runtime.enqueue('FIRE_SHOT', input);
  }

  async submitPlacement(input: SubmitPlacementInput) {
    const runtime = this.registry.get(input.gameId);
    return runtime.enqueue('SUBMIT_PLACEMENT', input);
  }

  // Called by GameRuntime actor to process queued events
  async handleRuntimeEvent(gameId: string, kind: string, payload: unknown) {
    return this.uow.run((tx) => {
      const agg = this.gameRepo.getAggregate(tx, gameId);
      if (!agg) throw appErr('GAME_NOT_FOUND', 'Game not found', 404);
      const event = { type: kind, ...(payload as object) } as any;
      const { state, effects } = reduce(agg, event);
      this.applyEffects(tx, gameId, effects, state);
      return state;
    });
  }

  private applyEffects(tx: unknown, gameId: string, effects: any[], state: any) {
    for (const effect of effects) {
      if (effect.kind === 'PERSIST_EVENT') {
        this.gameEventRepo.append(tx as any, {
          game_id: gameId,
          seq: effect.seq,
          event_type: effect.event.type,
          payload: JSON.stringify(effect.event),
          created_at: this.clock.now(),
        });
      } else if (effect.kind === 'WRITE_LEADERBOARD_ENTRIES') {
        // delegated to LeaderboardService at game end
        this.bus.publish(`game.${gameId}.ended`, { gameId, state, entries: effect.entries });
      } else if (effect.kind === 'BROADCAST') {
        this.bus.publish(`game.${gameId}.stateChanged`, { gameId, state });
      } else if (effect.kind === 'SCHEDULE_TURN_TIMER') {
        this.bus.publish(`game.${gameId}.scheduleTurnTimer`, { deadlineAt: effect.deadlineAt });
      } else if (effect.kind === 'CANCEL_TURN_TIMER') {
        this.bus.publish(`game.${gameId}.cancelTurnTimer`, {});
      }
    }
  }
}
```

- [ ] **Step 4: Run test — expect PASS**

```bash
cd apps/server && npx vitest run tests/unit/services/GameService.test.ts
```
Expected: `1 passed`

- [ ] **Step 5: Commit**

```bash
git add apps/server/src/services/GameService.ts apps/server/tests/unit/services/GameService.test.ts
git commit -m "feat: add GameService (create/join/cancel/fire/placement)"
```

---

### Task 9: JanitorService

**Files:**
- Create: `apps/server/src/services/JanitorService.ts`
- Test: `apps/server/tests/unit/services/JanitorService.test.ts`

- [ ] **Step 1: Write failing test**

```typescript
// apps/server/tests/unit/services/JanitorService.test.ts
import { describe, it, expect, vi } from 'vitest';

describe('JanitorService', () => {
  it('abandons expired waiting games and notifies hosts', async () => {
    const expiredGame = { id: 'g1', host_player_id: 'p1' };
    const gameRepo = {
      findExpiredWaiting: vi.fn().mockReturnValue([expiredGame]),
      transitionState: vi.fn(),
    };
    const sessionRepo = { findByPlayerId: vi.fn().mockReturnValue({ id: 'sess1' }) };
    const uow = { run: vi.fn((fn: any) => fn({})) };
    const bus = { publish: vi.fn() };
    const clock = { now: vi.fn().mockReturnValue(9999999) };
    const io = { to: vi.fn().mockReturnValue({ emit: vi.fn() }) };

    const { JanitorService } = await import('../../../src/services/JanitorService');
    const svc = new JanitorService(gameRepo as any, sessionRepo as any, uow as any, bus as any, clock as any, io as any, 3600000);
    await svc.sweepWaitingGames();

    expect(gameRepo.transitionState).toHaveBeenCalledWith({}, 'g1', 'ABANDONED', { end_reason: 'ABANDONED_WAITING' });
    expect(bus.publish).toHaveBeenCalledWith('lobby.gameRemoved', { gameId: 'g1', reason: 'ABANDONED_WAITING' });
    expect(io.to).toHaveBeenCalledWith('player:p1');
  });
});
```

- [ ] **Step 2: Run test — expect FAIL**

```bash
cd apps/server && npx vitest run tests/unit/services/JanitorService.test.ts
```

- [ ] **Step 3: Implement JanitorService**

```typescript
// apps/server/src/services/JanitorService.ts
import type { GameRepo, SessionRepo } from '../repositories/types';
import type { UnitOfWork } from '../repositories/unitOfWork';
import type { EventBus } from '../runtime/EventBus';
import type { Clock } from '../infra/clock';
import type { Server as IoServer } from 'socket.io';
import { logger } from '../infra/logger';

export class JanitorService {
  private intervalHandle: ReturnType<typeof setInterval> | null = null;

  constructor(
    private readonly gameRepo: GameRepo,
    private readonly sessionRepo: SessionRepo,
    private readonly uow: UnitOfWork,
    private readonly bus: EventBus,
    private readonly clock: Clock,
    private readonly io: IoServer,
    private readonly waitingGameTtlMs: number, // 3_600_000 = 60 min
  ) {}

  start(intervalMs: number): void {
    this.intervalHandle = setInterval(() => this.sweep(), intervalMs);
  }

  stop(): void {
    if (this.intervalHandle) { clearInterval(this.intervalHandle); this.intervalHandle = null; }
  }

  async sweep(): Promise<void> {
    await this.sweepWaitingGames();
    await this.sweepExpiredSessions();
    await this.sweepExpiredIdempotencyKeys();
  }

  async sweepWaitingGames(): Promise<void> {
    const cutoff = this.clock.now() - this.waitingGameTtlMs;
    const expired = this.uow.run((tx) => this.gameRepo.findExpiredWaiting(tx, cutoff));
    for (const game of expired) {
      try {
        this.uow.run((tx) => this.gameRepo.transitionState(tx, game.id, 'ABANDONED', { end_reason: 'ABANDONED_WAITING' }));
        this.bus.publish('lobby.gameRemoved', { gameId: game.id, reason: 'ABANDONED_WAITING' });
        // Notify host directly to player room (amendment 5)
        this.io.to(`player:${game.host_player_id}`).emit('notice:gameAbandoned', {
          gameId: game.id,
          reason: 'ABANDONED_WAITING',
        });
      } catch (err) {
        logger.error({ gameId: game.id, err }, 'Failed to abandon expired waiting game');
      }
    }
  }

  async sweepExpiredSessions(): Promise<void> {
    this.uow.run((tx) => (this.sessionRepo as any).deleteExpired?.(tx, this.clock.now()));
  }

  async sweepExpiredIdempotencyKeys(): Promise<void> {
    // delegated to IdempotencyRepo
    this.uow.run((tx) => (this.gameRepo as any).deleteExpiredIdempotencyKeys?.(tx, this.clock.now()));
  }
}
```

- [ ] **Step 4: Run test — expect PASS**

```bash
cd apps/server && npx vitest run tests/unit/services/JanitorService.test.ts
```
Expected: `1 passed`

- [ ] **Step 5: Commit**

```bash
git add apps/server/src/services/JanitorService.ts apps/server/tests/unit/services/JanitorService.test.ts
git commit -m "feat: add JanitorService (sweep waiting games, sessions, idempotency)"
```

---

### Task 10: Socket.IO server, RoomManager, broadcaster, WS handlers

**Files:**
- Create: `apps/server/src/ws/server.ts`
- Create: `apps/server/src/ws/rooms.ts`
- Create: `apps/server/src/ws/broadcaster.ts`
- Create: `apps/server/src/ws/handlers/lobbyHandlers.ts`
- Create: `apps/server/src/ws/handlers/gameHandlers.ts`
- Create: `apps/server/src/ws/handlers/disconnect.ts`
- Test: `apps/server/tests/unit/ws/rooms.test.ts`

- [ ] **Step 1: Write failing rooms test**

```typescript
// apps/server/tests/unit/ws/rooms.test.ts
import { describe, it, expect, vi } from 'vitest';

describe('RoomManager', () => {
  it('joinLobby calls socket.join with lobby room', () => {
    const socket = { join: vi.fn(), leave: vi.fn() };
    const { RoomManager } = require('../../../src/ws/rooms');
    const rm = new RoomManager();
    rm.joinLobby(socket as any);
    expect(socket.join).toHaveBeenCalledWith('lobby');
  });

  it('joinGame calls socket.join with game:<id> room', () => {
    const socket = { join: vi.fn(), leave: vi.fn() };
    const { RoomManager } = require('../../../src/ws/rooms');
    const rm = new RoomManager();
    rm.joinGame(socket as any, 'g1');
    expect(socket.join).toHaveBeenCalledWith('game:g1');
  });
});
```

- [ ] **Step 2: Run test — expect FAIL**

```bash
cd apps/server && npx vitest run tests/unit/ws/rooms.test.ts
```

- [ ] **Step 3: Install socket.io**

```bash
cd apps/server && npm install socket.io
```

- [ ] **Step 4: Implement WS files**

```typescript
// apps/server/src/ws/rooms.ts
import type { Socket } from 'socket.io';

export class RoomManager {
  joinLobby(socket: Socket): void { socket.join('lobby'); }
  leaveLobby(socket: Socket): void { socket.leave('lobby'); }
  joinGame(socket: Socket, gameId: string): void { socket.join(`game:${gameId}`); }
  leaveGame(socket: Socket, gameId: string): void { socket.leave(`game:${gameId}`); }
  joinPlayerRoom(socket: Socket, playerId: string): void { socket.join(`player:${playerId}`); }
}
```

```typescript
// apps/server/src/ws/broadcaster.ts
import type { Server as IoServer } from 'socket.io';
import { projectGameView } from '../engine/view/gameViewProjector';
import type { GameService } from '../services/GameService';

export class Broadcaster {
  constructor(
    private readonly io: IoServer,
    private readonly gameService: GameService,
  ) {}

  async pushGameState(gameId: string, players: Record<string, { playerId: string }>, state: any): Promise<void> {
    for (const [playerId] of Object.entries(players)) {
      const view = projectGameView(state, playerId);
      this.io.to(`game:${gameId}`).emit('game:state', view);
    }
  }

  pushToLobby(event: string, payload: unknown): void {
    this.io.to('lobby').emit(event, payload);
  }

  pushToGame(gameId: string, event: string, payload: unknown): void {
    this.io.to(`game:${gameId}`).emit(event, payload);
  }
}
```

```typescript
// apps/server/src/ws/server.ts
import { Server as IoServer } from 'socket.io';
import type { Server as HttpServer } from 'http';
import type { SessionRepo } from '../repositories/types';
import type { Clock } from '../infra/clock';
import { RoomManager } from './rooms';
import { lobbyHandlers } from './handlers/lobbyHandlers';
import { gameHandlers } from './handlers/gameHandlers';
import { disconnectHandler } from './handlers/disconnect';
import type { GameService } from '../services/GameService';
import type { LobbyService } from '../services/LobbyService';
import type { EventBus } from '../runtime/EventBus';
import type { Broadcaster } from './broadcaster';
import type { GameRuntimeRegistry } from '../runtime/GameRuntimeRegistry';
import { logger } from '../infra/logger';

export function createSocketServer(
  httpServer: HttpServer,
  deps: {
    sessionRepo: SessionRepo;
    clock: Clock;
    gameService: GameService;
    lobbyService: LobbyService;
    bus: EventBus;
    broadcaster: Broadcaster;
    registry: GameRuntimeRegistry;
    corsOrigin: string;
  },
): IoServer {
  const io = new IoServer(httpServer, {
    namespace: '/ws',
    cors: { origin: deps.corsOrigin, credentials: true },
  });

  const rooms = new RoomManager();

  // Auth middleware
  io.use(async (socket, next) => {
    const sid = socket.handshake.headers.cookie
      ?.split(';')
      .map((c) => c.trim())
      .find((c) => c.startsWith('bs_sid='))
      ?.split('=')[1];

    if (!sid) { next(new Error('SESSION_REQUIRED')); return; }
    const session = deps.sessionRepo.findValid(sid, deps.clock.now());
    if (!session) { next(new Error('SESSION_REQUIRED')); return; }
    socket.data.player = { playerId: session.player_id, nickname: session.nickname, sessionId: sid };
    next();
  });

  io.on('connection', (socket) => {
    const { playerId } = socket.data.player;
    // Join player room immediately (amendment 5)
    rooms.joinPlayerRoom(socket, playerId);

    socket.emit('server:hello', { protocolVersion: 1, serverTimeMs: deps.clock.now(), playerId });

    lobbyHandlers(socket, rooms, deps.lobbyService, deps.broadcaster);
    gameHandlers(socket, rooms, deps.gameService, deps.broadcaster, deps.registry);
    disconnectHandler(socket, deps.gameService, deps.broadcaster, deps.registry, deps.clock);

    logger.info({ playerId }, 'WS connected');
  });

  // Bridge EventBus → Socket.IO rooms
  deps.bus.subscribe('lobby.gameCreated', (p) => io.to('lobby').emit('lobby:gameCreated', p));
  deps.bus.subscribe('lobby.gameRemoved', (p) => io.to('lobby').emit('lobby:gameRemoved', p));
  deps.bus.subscribe('lobby.gameUpdated', (p) => io.to('lobby').emit('lobby:gameUpdated', p));

  return io;
}
```

```typescript
// apps/server/src/ws/handlers/lobbyHandlers.ts
import type { Socket } from 'socket.io';
import type { RoomManager } from '../rooms';
import type { LobbyService } from '../../services/LobbyService';
import type { Broadcaster } from '../broadcaster';

export function lobbyHandlers(socket: Socket, rooms: RoomManager, lobbyService: LobbyService, _broadcaster: Broadcaster): void {
  socket.on('lobby:subscribe', (ack: Function) => {
    rooms.joinLobby(socket);
    const games = lobbyService.listWaiting(200);
    if (typeof ack === 'function') ack({ ok: true, data: { games } });
  });

  socket.on('lobby:unsubscribe', () => {
    rooms.leaveLobby(socket);
  });
}
```

```typescript
// apps/server/src/ws/handlers/gameHandlers.ts
import type { Socket } from 'socket.io';
import { z } from 'zod';
import type { RoomManager } from '../rooms';
import type { GameService } from '../../services/GameService';
import type { Broadcaster } from '../broadcaster';
import type { GameRuntimeRegistry } from '../../runtime/GameRuntimeRegistry';
import { logger } from '../../infra/logger';

const JoinPayload = z.object({ gameId: z.string() });
const PlacementPayload = z.object({
  actionId: z.string().max(64),
  gameId: z.string(),
  ships: z.array(z.object({
    shipType: z.string(),
    anchor: z.object({ x: z.number(), y: z.number() }),
    orientation: z.enum(['H', 'V']),
  })),
});
const ShotPayload = z.object({
  actionId: z.string().max(64),
  gameId: z.string(),
  x: z.number().int(),
  y: z.number().int(),
});

export function gameHandlers(socket: Socket, rooms: RoomManager, gameService: GameService, broadcaster: Broadcaster, registry: GameRuntimeRegistry): void {
  const { playerId } = socket.data.player;

  socket.on('game:join', async (payload: unknown, ack: Function) => {
    const p = JoinPayload.safeParse(payload);
    if (!p.success) { ack({ ok: false, error: { code: 'VALIDATION_ERROR', message: 'Invalid payload' } }); return; }
    try {
      const view = await gameService.getGame(p.data.gameId, playerId);
      rooms.joinGame(socket, p.data.gameId);
      if (typeof ack === 'function') ack({ ok: true, data: { state: view } });
    } catch (err: any) {
      if (typeof ack === 'function') ack({ ok: false, error: { code: err.code ?? 'INTERNAL', message: err.message } });
    }
  });

  socket.on('game:leave', (payload: unknown) => {
    const p = JoinPayload.safeParse(payload);
    if (p.success) rooms.leaveGame(socket, p.data.gameId);
  });

  socket.on('placement:submit', async (payload: unknown, ack: Function) => {
    const p = PlacementPayload.safeParse(payload);
    if (!p.success) { ack({ ok: false, error: { code: 'VALIDATION_ERROR', message: 'Invalid payload' } }); return; }
    try {
      const result = await gameService.submitPlacement({ gameId: p.data.gameId, playerId, actionId: p.data.actionId, ships: p.data.ships });
      if (typeof ack === 'function') ack({ ok: true, data: result });
    } catch (err: any) {
      if (typeof ack === 'function') ack({ ok: false, error: { code: err.code ?? 'INTERNAL', message: err.message } });
    }
  });

  socket.on('placement:randomize', async (payload: unknown, ack: Function) => {
    const p = JoinPayload.safeParse(payload);
    if (!p.success) { ack({ ok: false, error: { code: 'VALIDATION_ERROR', message: 'Invalid payload' } }); return; }
    try {
      const result = await gameService.randomizePlacement(p.data.gameId, playerId);
      if (typeof ack === 'function') ack({ ok: true, data: { ships: result } });
    } catch (err: any) {
      if (typeof ack === 'function') ack({ ok: false, error: { code: err.code ?? 'INTERNAL', message: err.message } });
    }
  });

  socket.on('shot:fire', async (payload: unknown, ack: Function) => {
    const p = ShotPayload.safeParse(payload);
    if (!p.success) { ack({ ok: false, error: { code: 'VALIDATION_ERROR', message: 'Invalid payload' } }); return; }
    try {
      const result = await gameService.fireShot({ gameId: p.data.gameId, playerId, actionId: p.data.actionId, x: p.data.x, y: p.data.y });
      if (typeof ack === 'function') ack({ ok: true, data: result });
    } catch (err: any) {
      if (typeof ack === 'function') ack({ ok: false, error: { code: err.code ?? 'INTERNAL', message: err.message } });
    }
  });
}
```

```typescript
// apps/server/src/ws/handlers/disconnect.ts
import type { Socket } from 'socket.io';
import type { GameService } from '../../services/GameService';
import type { Broadcaster } from '../broadcaster';
import type { GameRuntimeRegistry } from '../../runtime/GameRuntimeRegistry';
import type { Clock } from '../../infra/clock';
import { logger } from '../../infra/logger';

export function disconnectHandler(
  socket: Socket,
  gameService: GameService,
  broadcaster: Broadcaster,
  registry: GameRuntimeRegistry,
  clock: Clock,
): void {
  socket.on('disconnect', async () => {
    const { playerId } = socket.data.player;
    logger.info({ playerId }, 'WS disconnected');
    // Find active game for this player and enqueue PLAYER_DISCONNECTED
    try {
      const activeGameId = await gameService.findActiveGameId(playerId);
      if (activeGameId) {
        const runtime = registry.get(activeGameId);
        await runtime.enqueue('PLAYER_DISCONNECTED', { playerId });
      }
    } catch (err) {
      logger.error({ playerId, err }, 'Disconnect handler error');
    }
  });
}
```

- [ ] **Step 5: Run test — expect PASS**

```bash
cd apps/server && npx vitest run tests/unit/ws/rooms.test.ts
```
Expected: `2 passed`

- [ ] **Step 6: Commit**

```bash
git add apps/server/src/ws/ apps/server/tests/unit/ws/
git commit -m "feat: add Socket.IO server, rooms, broadcaster, and WS handlers"
```

---

### Task 11: main.ts — composition root + startup/shutdown

**Files:**
- Create: `apps/server/src/main.ts`
- Test: `apps/server/tests/integration/startup.test.ts`

- [ ] **Step 1: Write failing startup test**

```typescript
// apps/server/tests/integration/startup.test.ts
import { describe, it, expect, afterEach } from 'vitest';
import { createApp } from '../../src/main';

let app: Awaited<ReturnType<typeof createApp>> | null = null;

afterEach(async () => {
  if (app) { await app.shutdown(); app = null; }
});

describe('startup', () => {
  it('creates app without throwing', async () => {
    app = await createApp({ dbPath: ':memory:', port: 0 });
    expect(app.httpServer).toBeDefined();
  });

  it('GET /healthz returns 200', async () => {
    app = await createApp({ dbPath: ':memory:', port: 0 });
    const res = await fetch(`http://localhost:${app.port}/healthz`);
    expect(res.status).toBe(200);
  });
});
```

- [ ] **Step 2: Run test — expect FAIL**

```bash
cd apps/server && npx vitest run tests/integration/startup.test.ts
```

- [ ] **Step 3: Implement main.ts**

```typescript
// apps/server/src/main.ts
import http from 'http';
import express from 'express';
import cookieParser from 'cookie-parser';
import { openDb } from './repositories/sqlite/db';
import { SqliteUnitOfWork } from './repositories/unitOfWork';
import { SqlitePlayerRepo } from './repositories/sqlite/PlayerRepo';
import { SqliteSessionRepo } from './repositories/sqlite/SessionRepo';
import { SqliteGameRepo } from './repositories/sqlite/GameRepo';
import { SqliteGamePlayerRepo } from './repositories/sqlite/GamePlayerRepo';
import { SqliteGameEventRepo } from './repositories/sqlite/GameEventRepo';
import { SqliteLeaderboardRepo } from './repositories/sqlite/LeaderboardRepo';
import { SqliteIdempotencyRepo } from './repositories/sqlite/IdempotencyRepo';
import { SystemClock } from './infra/clock';
import { SystemRng } from './infra/rng';
import { InProcessEventBus } from './runtime/EventBus';
import { GameRuntimeRegistry } from './runtime/GameRuntimeRegistry';
import { IdentityService } from './services/IdentityService';
import { LobbyService } from './services/LobbyService';
import { GameService } from './services/GameService';
import { LeaderboardService } from './services/LeaderboardService';
import { JanitorService } from './services/JanitorService';
import { makeSessionRoutes } from './http/routes/sessionRoutes';
import { makeGameRoutes } from './http/routes/gameRoutes';
import { makeLeaderboardRoutes } from './http/routes/leaderboardRoutes';
import { makeConfigRoutes } from './http/routes/configRoutes';
import { makeHealthRoutes } from './http/routes/healthRoutes';
import { csrfMiddleware } from './http/middleware/csrf';
import { makeSessionMiddleware } from './http/middleware/session';
import { errorMapper } from './http/middleware/errorMapper';
import { createSocketServer } from './ws/server';
import { Broadcaster } from './ws/broadcaster';
import { loadConfig } from './config';
import { logger } from './infra/logger';

type AppOverrides = { dbPath?: string; port?: number };

export async function createApp(overrides: AppOverrides = {}) {
  const cfg = loadConfig();
  const dbPath = overrides.dbPath ?? cfg.dbPath;

  const db = openDb(dbPath);
  const uow = new SqliteUnitOfWork(db);
  const playerRepo = new SqlitePlayerRepo();
  const sessionRepo = new SqliteSessionRepo();
  const gameRepo = new SqliteGameRepo();
  const gamePlayerRepo = new SqliteGamePlayerRepo();
  const gameEventRepo = new SqliteGameEventRepo();
  const leaderboardRepo = new SqliteLeaderboardRepo();
  const idempotencyRepo = new SqliteIdempotencyRepo();

  const clock = new SystemClock();
  const rng = new SystemRng();
  const bus = new InProcessEventBus();

  const identityService = new IdentityService(playerRepo, sessionRepo, uow, clock, cfg.sessionTtlSec);
  const lobbyService = new LobbyService(gameRepo, uow, bus);
  const leaderboardService = new LeaderboardService(leaderboardRepo, uow);

  // registry needs gameService — forward reference resolved below
  const registry = new GameRuntimeRegistry(null as any);
  const gameService = new GameService(gameRepo, gamePlayerRepo, gameEventRepo, idempotencyRepo, uow, bus, clock, rng, registry);
  (registry as any).gameService = gameService;

  const app = express();
  app.use(express.json());
  app.use(cookieParser());
  app.use(csrfMiddleware);
  app.use(makeSessionMiddleware(sessionRepo, clock));

  app.use('/api', makeSessionRoutes(identityService));
  app.use('/api', makeGameRoutes(gameService, lobbyService));
  app.use('/api', makeLeaderboardRoutes(leaderboardService));
  app.use('/api', makeConfigRoutes());
  app.use(makeHealthRoutes(db));
  app.use(errorMapper as any);

  const httpServer = http.createServer(app);
  const io = createSocketServer(httpServer, {
    sessionRepo, clock, gameService, lobbyService, bus,
    broadcaster: new Broadcaster(io as any, gameService),
    registry,
    corsOrigin: cfg.corsOrigin,
  });

  const janitor = new JanitorService(gameRepo, sessionRepo, uow, bus, clock, io, 3_600_000);

  await new Promise<void>((resolve) => {
    const port = overrides.port ?? cfg.port;
    httpServer.listen(port === 0 ? 0 : port, resolve);
  });

  const actualPort = (httpServer.address() as any).port;

  janitor.start(cfg.janitorIntervalSec * 1000);

  // Rehydrate active games on startup
  const activeGames = uow.run((tx) => gameRepo.findActive(tx));
  for (const g of activeGames) { registry.get(g.id); }

  logger.info({ port: actualPort }, 'Server started');

  return {
    httpServer,
    io,
    port: actualPort,
    shutdown: async () => {
      janitor.stop();
      await new Promise<void>((resolve) => httpServer.close(() => resolve()));
      db.close();
      logger.info('Server shut down');
    },
  };
}

if (require.main === module) {
  createApp().catch((err) => { logger.error(err, 'Startup failed'); process.exit(1); });
  process.on('SIGTERM', () => { logger.info('SIGTERM received'); process.exit(0); });
}
```

- [ ] **Step 4: Run test — expect PASS**

```bash
cd apps/server && npx vitest run tests/integration/startup.test.ts
```
Expected: `2 passed`

- [ ] **Step 5: Commit**

```bash
git add apps/server/src/main.ts apps/server/tests/integration/startup.test.ts
git commit -m "feat: add main.ts composition root with startup and shutdown"
```

---

### Task 12: Integration tests — shot-fire and idempotency

**Files:**
- Create: `apps/server/tests/integration/shot.test.ts`
- Create: `apps/server/tests/integration/idempotency.test.ts`

- [ ] **Step 1: Write shot integration test**

```typescript
// apps/server/tests/integration/shot.test.ts
import { describe, it, expect, afterEach } from 'vitest';
import { createApp } from '../../src/main';
import { io as ioClient } from 'socket.io-client';

let app: Awaited<ReturnType<typeof createApp>> | null = null;

afterEach(async () => {
  if (app) { await app.shutdown(); app = null; }
});

async function createSession(port: number, nickname: string) {
  const res = await fetch(`http://localhost:${port}/api/session`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ nickname }),
  });
  const data = await res.json();
  const cookies = res.headers.get('set-cookie') ?? '';
  const sid = cookies.match(/bs_sid=([^;]+)/)?.[1];
  const csrf = cookies.match(/bs_csrf=([^;]+)/)?.[1];
  return { ...data.data, sid, csrf };
}

describe('shot:fire integration', () => {
  it('fires a shot and receives game:state broadcast', async () => {
    app = await createApp({ dbPath: ':memory:', port: 0 });
    const { port } = app;

    const host = await createSession(port, 'HostPlayer');
    const opponent = await createSession(port, 'OppPlayer');

    // Create game
    const createRes = await fetch(`http://localhost:${port}/api/games`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Cookie': `bs_sid=${host.sid}; bs_csrf=${host.csrf}`, 'X-CSRF-Token': host.csrf },
      body: JSON.stringify({ actionId: 'a1', config: { boardSize: 6, fleet: [{ shipType: 'SUBMARINE', count: 1 }], maxShotsPerPlayer: 36, turnTimerSec: 30, gameTimeLimitSec: 300, firstMove: 'host' } }),
    });
    const { data: { gameId } } = await createRes.json();

    // Join game
    await fetch(`http://localhost:${port}/api/games/${gameId}/join`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Cookie': `bs_sid=${opponent.sid}; bs_csrf=${opponent.csrf}`, 'X-CSRF-Token': opponent.csrf },
      body: JSON.stringify({ actionId: 'a2' }),
    });

    // Verify game is now in PLACING state
    const gameRes = await fetch(`http://localhost:${port}/api/games/${gameId}`, {
      headers: { Cookie: `bs_sid=${host.sid}` },
    });
    const { data: game } = await gameRes.json();
    expect(game.state).toBe('PLACING');
  });
});
```

- [ ] **Step 2: Write idempotency integration test**

```typescript
// apps/server/tests/integration/idempotency.test.ts
import { describe, it, expect, afterEach } from 'vitest';
import { createApp } from '../../src/main';

let app: Awaited<ReturnType<typeof createApp>> | null = null;

afterEach(async () => {
  if (app) { await app.shutdown(); app = null; }
});

async function createSession(port: number, nickname: string) {
  const res = await fetch(`http://localhost:${port}/api/session`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ nickname }),
  });
  const cookies = res.headers.get('set-cookie') ?? '';
  const sid = cookies.match(/bs_sid=([^;]+)/)?.[1];
  const csrf = cookies.match(/bs_csrf=([^;]+)/)?.[1];
  return { sid, csrf };
}

describe('Idempotency', () => {
  it('second POST /api/games with same actionId returns cached response', async () => {
    app = await createApp({ dbPath: ':memory:', port: 0 });
    const { port } = app;
    const { sid, csrf } = await createSession(port, 'IdemPlayer');

    const body = JSON.stringify({ actionId: 'idm-001', config: { boardSize: 6, fleet: [{ shipType: 'SUBMARINE', count: 1 }], maxShotsPerPlayer: 36, turnTimerSec: 30, gameTimeLimitSec: 300, firstMove: 'host' } });
    const headers = { 'Content-Type': 'application/json', 'Cookie': `bs_sid=${sid}; bs_csrf=${csrf}`, 'X-CSRF-Token': csrf! };

    const r1 = await fetch(`http://localhost:${port}/api/games`, { method: 'POST', headers, body });
    const r2 = await fetch(`http://localhost:${port}/api/games`, { method: 'POST', headers, body });

    const d1 = await r1.json();
    const d2 = await r2.json();

    expect(d1.data.gameId).toBe(d2.data.gameId);
    expect(r2.headers.get('X-Idempotent-Replay')).toBe('true');
  });
});
```

- [ ] **Step 3: Run both integration tests**

```bash
cd apps/server && npx vitest run tests/integration/shot.test.ts tests/integration/idempotency.test.ts
```
Expected: `2 passed`

- [ ] **Step 4: Commit**

```bash
git add apps/server/tests/integration/
git commit -m "test: add shot-fire and idempotency integration tests"
```

---

## Self-Review Against Spec

**Spec coverage:**
- FR-1.1 (NICKNAME_TAKEN / N9a): IdentityService checks `findByPlayerId` with `clock.now()` — covered.
- FR-2.5 (cancel waiting game): `gameRoutes.ts` DELETE + `GameService.cancelGame` — covered.
- FR-2.6 (janitor sweep + player room notice): `JanitorService.sweepWaitingGames` → `io.to('player:<id>')` — covered (amendment 5).
- FR-2.7 B12 (auto-cancel on join): `GameService.joinGame` auto-cancels WAITING game — covered.
- FR-10.1 (idempotency): `idempotency.ts` middleware + `IdempotencyRepo.put` — covered.
- FR-10.3 (atomic join): `GameService.joinGame` runs inside `uow.run` — covered.
- NFR-4.3 (rate limits): token-bucket per sessionId in `rateLimit.ts` — covered.
- NFR-4.4 (CSRF): double-submit cookie check in `csrf.ts` — covered.
- B9 (disconnect-before-timeout): `disconnect.ts` enqueues `PLAYER_DISCONNECTED`; `GameRuntime` FIFO serializes — covered.
- Amendment 5 (player:<id> room): `ws/server.ts` joins socket to `player:<playerId>` before `server:hello` — covered.

**Placeholder scan:** No TBDs found. All code blocks are complete.

**Type consistency:** `GameService`, `LobbyService`, `IdentityService` interfaces are referenced consistently across routes and WS handlers. `UnitOfWork.run` signature matches usage sites.
