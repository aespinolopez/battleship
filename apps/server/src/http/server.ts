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
  app.use((err: unknown, req: express.Request, res: express.Response, next: express.NextFunction) => {
    errorMapper(err, req, res, next);
  });
  return app;
}
