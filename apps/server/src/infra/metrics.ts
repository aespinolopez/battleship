import { Registry, Counter, Histogram } from 'prom-client';

export const registry = new Registry();

export const httpRequestsTotal = new Counter({
  name: 'http_requests_total',
  help: 'Total HTTP requests',
  labelNames: ['method', 'route', 'status'] as const,
  registers: [registry],
});

export const wsEventsTotal = new Counter({
  name: 'ws_events_total',
  help: 'Total WS events',
  labelNames: ['event'] as const,
  registers: [registry],
});

export const requestDurationMs = new Histogram({
  name: 'request_duration_ms',
  help: 'Request duration in ms',
  labelNames: ['method', 'route'] as const,
  buckets: [5, 25, 100, 250, 1000],
  registers: [registry],
});
