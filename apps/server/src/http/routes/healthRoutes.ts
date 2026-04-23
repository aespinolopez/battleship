import { Router } from 'express';
import { registry } from '../../infra/metrics';
import type { Database } from 'better-sqlite3';

export function makeHealthRoutes(db: Database) {
  const router = Router();

  router.get('/healthz', (_req, res) => res.send('OK'));

  router.get('/readyz', (_req, res) => {
    try {
      db.prepare('SELECT 1').get();
      res.json({ ok: true, db: 'up' });
    } catch {
      res.status(503).json({ ok: false, db: 'down' });
    }
  });

  router.get('/metrics', async (_req, res) => {
    res.set('Content-Type', registry.contentType);
    res.send(await registry.metrics());
  });

  return router;
}
