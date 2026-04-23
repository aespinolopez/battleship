import { Router } from 'express';
import { SHIP_REGISTRY } from '@battleship/shared/schemas/shipRegistry';

export function makeConfigRoutes() {
  const router = Router();

  router.get('/config/ship-registry', (_req, res) => {
    res.json({
      ok: true,
      data: {
        ships: SHIP_REGISTRY.map((s) => ({
          type: s.type,
          cellCount: s.cellCount,
          shape: Array.from({ length: s.cellCount }, (_, i) => [i, 0]),
        })),
        maxFootprintRatio: 0.30,
      },
    });
  });

  return router;
}
