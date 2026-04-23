import { describe, it, expect, vi } from 'vitest';
import express from 'express';
import cookieParser from 'cookie-parser';
import request from 'supertest';
import { AppError } from '../../../src/infra/errors';
import { makeSessionRoutes } from '../../../src/http/routes/sessionRoutes';

describe('sessionRoutes', () => {
  function buildApp(identityService: any) {
    const app = express();
    app.use(express.json());
    app.use(cookieParser());
    app.use('/api', makeSessionRoutes(identityService));
    app.use((err: any, _req: any, res: any, _next: any) => {
      res.status(err.httpStatus ?? 500).json({ ok: false, error: { code: err.code, message: err.message } });
    });
    return app;
  }

  it('POST /api/session creates session and sets cookies', async () => {
    const identityService = {
      resolveOrCreate: vi.fn().mockResolvedValue({
        playerId: 'p1',
        sessionId: 'sess_abc',
        nickname: 'Alice',
        expiresAt: Date.now() + 86400000,
        csrfToken: 'csrf_xyz',
        isNew: true,
      }),
    };
    const app = buildApp(identityService);
    const res = await request(app).post('/api/session').send({ nickname: 'Alice' });
    expect(res.status).toBe(201);
    expect(res.body.ok).toBe(true);
    expect(res.body.data.playerId).toBe('p1');
    const cookies = res.headers['set-cookie'] as string[];
    expect(cookies.some((c: string) => c.startsWith('bs_sid='))).toBe(true);
    expect(cookies.some((c: string) => c.startsWith('bs_csrf='))).toBe(true);
  });

  it('POST /api/session propagates NICKNAME_TAKEN error', async () => {
    const identityService = {
      resolveOrCreate: vi.fn().mockRejectedValue(new AppError('NICKNAME_TAKEN', 'Taken', 409)),
    };
    const app = buildApp(identityService);
    const res = await request(app).post('/api/session').send({ nickname: 'Bob' });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('NICKNAME_TAKEN');
  });
});
