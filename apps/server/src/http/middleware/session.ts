import type { Request, Response, NextFunction } from 'express';
import { appErr } from '../../infra/errors';
import type { ISessionRepo } from '../../repositories/types';
import type { UnitOfWork } from '../../repositories/unitOfWork';

declare global {
  namespace Express {
    interface Request {
      player?: { playerId: string; nickname: string; sessionId: string };
    }
  }
}

export function makeSessionMiddleware(sessionRepo: ISessionRepo, uow: UnitOfWork, clock: { now(): number }) {
  return function sessionMiddleware(req: Request, _res: Response, next: NextFunction): void {
    const sid = req.cookies?.bs_sid as string | undefined;
    if (!sid) { next(); return; }
    const session = uow.run((tx) => sessionRepo.findById(tx, sid));
    if (session && session.expires_at > clock.now()) {
      req.player = { playerId: session.player_id, nickname: '', sessionId: sid };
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
