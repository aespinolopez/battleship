import { describe, it, expect } from 'vitest';

describe('loadConfig', () => {
  it('returns defaults when env is empty', async () => {
    const { loadConfig } = await import('../../src/config');
    const cfg = loadConfig({});
    expect(cfg.port).toBe(3000);
    expect(cfg.dbPath).toBe('./battleship.db');
    expect(cfg.disconnectGraceSec).toBe(60);
    expect(cfg.janitorIntervalSec).toBe(300);
    expect(cfg.sessionTtlSec).toBe(86400);
  });

  it('reads PORT from env', async () => {
    const { loadConfig } = await import('../../src/config');
    const cfg = loadConfig({ PORT: '4000' });
    expect(cfg.port).toBe(4000);
  });
});
