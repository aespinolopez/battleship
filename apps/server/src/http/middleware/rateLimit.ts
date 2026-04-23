import type { Request, Response, NextFunction } from 'express';
import { appErr } from '../../infra/errors';

type BucketEntry = { tokens: number; lastRefill: number };
const buckets = new Map<string, BucketEntry>();

export function makeRateLimiter(maxTokens: number, refillPerMs: number) {
  return function rateLimitMiddleware(req: Request, res: Response, next: NextFunction): void {
    const key = req.player?.sessionId ?? req.ip ?? 'anon';
    const now = Date.now();
    let entry = buckets.get(key);
    if (!entry) { entry = { tokens: maxTokens, lastRefill: now }; buckets.set(key, entry); }
    const elapsed = now - entry.lastRefill;
    entry.tokens = Math.min(maxTokens, entry.tokens + elapsed * refillPerMs);
    entry.lastRefill = now;
    if (entry.tokens < 1) {
      const retryAfterMs = Math.ceil((1 - entry.tokens) / refillPerMs);
      const err = appErr('RATE_LIMITED', 'Rate limit exceeded', 429, { retryAfterMs });
      res.status(429).set('Retry-After', String(Math.ceil(retryAfterMs / 1000)))
        .json({ ok: false, error: { code: err.code, message: err.message, details: err.details } });
      return;
    }
    entry.tokens -= 1;
    next();
  };
}

export const sessionRateLimit = makeRateLimiter(10, 10 / 60000);
export const createGameRateLimit = makeRateLimiter(5, 5 / 60000);
export const joinGameRateLimit = makeRateLimiter(20, 20 / 60000);
export const lobbyReadRateLimit = makeRateLimiter(60, 60 / 60000);
