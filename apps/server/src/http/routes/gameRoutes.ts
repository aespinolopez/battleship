import { Router } from 'express';
import { GameConfigSchema } from '@battleship/shared/schemas/gameConfig';
import { z } from 'zod';
import { appErr } from '../../infra/errors';
import { requireSession } from '../middleware/session';
import { createGameRateLimit, joinGameRateLimit, lobbyReadRateLimit } from '../middleware/rateLimit';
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
      if ((res as any).stashIdempotent) (res as any).stashIdempotent(201, { ok: true, data: result });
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
      if ((res as any).stashIdempotent) (res as any).stashIdempotent(200, { ok: true, data: result });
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

  router.get('/games/:gameId', requireSession, async (req, res, next) => {
    try {
      const game = await gameService.getGame(req.params.gameId, req.player?.playerId);
      res.json({ ok: true, data: game });
    } catch (err) { next(err); }
  });

  return router;
}
