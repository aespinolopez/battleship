import type { Request, Response, NextFunction } from 'express';
import type { IIdempotencyRepo } from '../../repositories/types';
import type { UnitOfWork } from '../../repositories/unitOfWork';

export function makeIdempotencyMiddleware(idempotencyRepo: IIdempotencyRepo, uow: UnitOfWork) {
  return function idempotencyMiddleware(req: Request, res: Response, next: NextFunction): void {
    const actionId = (req.headers['idempotency-key'] ?? req.body?.actionId) as string | undefined;
    const playerId = req.player?.playerId;
    if (!actionId || !playerId) { next(); return; }
    const cached = uow.run((tx) => idempotencyRepo.find(tx, playerId, actionId));
    if (cached) {
      const stored = JSON.parse(cached.result_json) as { status: number; body: unknown };
      res.set('X-Idempotent-Replay', 'true').status(stored.status ?? 200).json(stored.body);
      return;
    }
    (res as any).stashIdempotent = (status: number, body: unknown) => {
      uow.run((tx) => idempotencyRepo.put(tx, {
        player_id: playerId,
        action_id: actionId,
        game_id: null,
        command: `${req.method} ${req.path}`,
        result_json: JSON.stringify({ status, body }),
        created_at: Date.now(),
      }));
    };
    next();
  };
}
