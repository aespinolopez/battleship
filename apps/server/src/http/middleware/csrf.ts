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
