import { describe, it, expect, vi } from 'vitest';
import { IdentityService } from '../../../src/services/IdentityService';

function makeRepos(overrides: any = {}) {
  return {
    playerRepo: {
      findByNicknameLower: vi.fn().mockReturnValue(null),
      upsert: vi.fn(),
    },
    sessionRepo: {
      findActiveByPlayerId: vi.fn().mockReturnValue(null),
      create: vi.fn(),
      delete: vi.fn(),
    },
    uow: { run: vi.fn((fn: any) => fn({})) },
    clock: { now: vi.fn().mockReturnValue(1000000) },
    ...overrides,
  };
}

describe('IdentityService.resolveOrCreate', () => {
  it('creates new player and session', async () => {
    const repos = makeRepos();
    const svc = new IdentityService(repos.playerRepo, repos.sessionRepo, repos.uow, repos.clock, 86400);
    const result = await svc.resolveOrCreate({ nickname: 'Alice' });
    expect(result.nickname).toBe('Alice');
    expect(result.isNew).toBe(true);
    expect(repos.playerRepo.upsert).toHaveBeenCalled();
  });

  it('throws NICKNAME_TAKEN when another player holds nickname with live session', async () => {
    const repos = makeRepos({
      playerRepo: {
        findByNicknameLower: vi.fn().mockReturnValue({ id: 'other', nickname: 'alice' }),
        upsert: vi.fn(),
      },
      sessionRepo: {
        findActiveByPlayerId: vi.fn().mockReturnValue({ player_id: 'other', expires_at: 9999999 }),
        create: vi.fn(),
        delete: vi.fn(),
      },
    });
    const svc = new IdentityService(repos.playerRepo, repos.sessionRepo, repos.uow, repos.clock, 86400);
    await expect(svc.resolveOrCreate({ nickname: 'Alice' })).rejects.toMatchObject({ code: 'NICKNAME_TAKEN' });
  });
});
