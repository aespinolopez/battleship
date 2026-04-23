import pino from 'pino';

export const logger = pino({
  level: process.env.LOG_LEVEL ?? 'info',
  base: { service: 'battleship' },
});

export function childLogger(ctx: Record<string, unknown>) {
  return logger.child(ctx);
}
