import { Router } from 'express';
import { z } from 'zod';
import { appErr } from '../../infra/errors';
import { sessionRateLimit } from '../middleware/rateLimit';
import type { IdentityService } from '../../services/IdentityService';

const PostSessionBody = z.object({ nickname: z.string() });

export function makeSessionRoutes(identityService: IdentityService) {
  const router = Router();

  router.post('/session', sessionRateLimit, async (req, res, next) => {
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

  router.get('/session', (req, res, next) => {
    if (!req.player) { next(appErr('SESSION_REQUIRED', 'No session', 401)); return; }
    res.json({ ok: true, data: req.player });
  });

  router.delete('/session', async (req, res, next) => {
    if (!req.player) { next(appErr('SESSION_REQUIRED', 'No session', 401)); return; }
    try {
      await identityService.logout(req.player.sessionId);
      res.clearCookie('bs_sid').clearCookie('bs_csrf').json({ ok: true, data: {} });
    } catch (err) { next(err); }
  });

  return router;
}
