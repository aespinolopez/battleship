// apps/server/src/config.ts
export type AppConfig = {
  port: number;
  dbPath: string;
  nodeEnv: string;
  disconnectGraceSec: number;
  janitorIntervalSec: number;
  sessionTtlSec: number;
  idempotencyTtlSec: number;
  corsOrigin: string;
};

export function loadConfig(env: Record<string, string | undefined> = process.env): AppConfig {
  return {
    port: env.PORT ? parseInt(env.PORT, 10) : 3000,
    dbPath: env.DB_PATH ?? './battleship.db',
    nodeEnv: env.NODE_ENV ?? 'development',
    disconnectGraceSec: env.DISCONNECT_GRACE_SEC ? parseInt(env.DISCONNECT_GRACE_SEC, 10) : 60,
    janitorIntervalSec: env.JANITOR_INTERVAL_SEC ? parseInt(env.JANITOR_INTERVAL_SEC, 10) : 300,
    sessionTtlSec: env.SESSION_TTL_SEC ? parseInt(env.SESSION_TTL_SEC, 10) : 86400,
    idempotencyTtlSec: env.IDEMPOTENCY_TTL_SEC ? parseInt(env.IDEMPOTENCY_TTL_SEC, 10) : 86400,
    corsOrigin: env.CORS_ORIGIN ?? 'http://localhost:5173',
  };
}
