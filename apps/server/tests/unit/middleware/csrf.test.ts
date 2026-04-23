import { describe, it, expect } from 'vitest';
import express from 'express';
import request from 'supertest';

describe('csrfMiddleware', () => {
  it('allows GET without token', async () => {
    const { csrfMiddleware } = await import('../../../src/http/middleware/csrf');
    const app = express();
    app.use(csrfMiddleware);
    app.get('/test', (_req, res) => res.json({ ok: true }));
    const res = await request(app).get('/test');
    expect(res.status).toBe(200);
  });

  it('rejects POST with missing header', async () => {
    const { csrfMiddleware } = await import('../../../src/http/middleware/csrf');
    const app = express();
    app.use(csrfMiddleware);
    app.post('/test', (_req, res) => res.json({ ok: true }));
    const res = await request(app)
      .post('/test')
      .set('Cookie', 'bs_csrf=abc123');
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('CSRF_INVALID');
  });

  it('allows POST with matching header and cookie', async () => {
    const { csrfMiddleware } = await import('../../../src/http/middleware/csrf');
    const app = express();
    app.use(cookieParser());
    app.use(csrfMiddleware);
    app.post('/test', (_req, res) => res.json({ ok: true }));
    const res = await request(app)
      .post('/test')
      .set('Cookie', 'bs_csrf=abc123')
      .set('X-CSRF-Token', 'abc123');
    expect(res.status).toBe(200);
  });
});

import cookieParser from 'cookie-parser';
