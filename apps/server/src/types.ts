import type { RequestHandler } from 'express';

export type AppDeps = {
  sessionMiddleware: RequestHandler;
};
