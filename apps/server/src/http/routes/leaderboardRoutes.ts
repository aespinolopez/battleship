import { Router } from 'express';
import { z } from 'zod';
import { appErr } from '../../infra/errors';
import type { LeaderboardService } from '../../services/LeaderboardService';

const LeaderboardQuery = z.object({
  boardSize: z.coerce.number().int().positive().optional(),
  configHash: z.string().max(64).optional(),
  limit: z.coerce.number().int().min(1).max(500).default(100),
});

export function makeLeaderboardRoutes(leaderboardService: LeaderboardService) {
  const router = Router();

  router.get('/leaderboard', async (req, res, next) => {
    const parsed = LeaderboardQuery.safeParse(req.query);
    if (!parsed.success) { next(appErr('VALIDATION_ERROR', 'Invalid query', 400, { issues: parsed.error.issues })); return; }
    try {
      const { boardSize, configHash, limit } = parsed.data;
      const entries = await leaderboardService.list({ boardSize, configHash, limit });
      res.json({ ok: true, data: { entries, total: entries.length, filters: { boardSize: boardSize ?? null, configHash: configHash ?? null } } });
    } catch (err) { next(err); }
  });

  return router;
}
