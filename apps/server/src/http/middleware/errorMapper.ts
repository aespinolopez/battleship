import type { Request, Response, NextFunction } from 'express';
import { AppError } from '../../infra/errors';
import { logger } from '../../infra/logger';

export function errorMapper(err: unknown, _req: Request, res: Response, _next: NextFunction): void {
  if (err instanceof AppError) {
    res.status(err.httpStatus).json({ ok: false, error: { code: err.code, message: err.message, details: err.details } });
    return;
  }
  logger.error({ err }, 'Unhandled error');
  res.status(500).json({ ok: false, error: { code: 'INTERNAL', message: 'Internal server error' } });
}
