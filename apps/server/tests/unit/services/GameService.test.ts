import { describe, it, expect, vi } from 'vitest';

function makeDefaultConfig() {
  return {
    boardSize: 8,
    fleet: [{ shipType: 'DESTROYER', count: 1 }],
    maxShotsPerPlayer: 30,
    turnTimerSec: 30,
    gameTimeLimitSec: 640,
    firstMove: 'random' as const,
  };
}

describe('GameService.createGame', () => {
  it('persists game and emits lobby.gameCreated', async () => {
    const gameRepo = {
      create: vi.fn(),
      findWaiting: vi.fn().mockReturnValue([]),
      getAggregate: vi.fn(),
      transitionState: vi.fn(),
      setTurn: vi.fn(),
      findByPlayerId: vi.fn().mockReturnValue(null),
      toLobbyGame: vi.fn().mockReturnValue({ id: 'game1', state: 'WAITING_FOR_OPPONENT' }),
      findById: vi.fn().mockReturnValue(null),
      findActiveGameForPlayer: vi.fn().mockReturnValue(null),
    };
    const gamePlayerRepo = { create: vi.fn(), findByPlayerId: vi.fn().mockReturnValue(null), findByGame: vi.fn().mockReturnValue([]), findByGameAndPlayer: vi.fn().mockReturnValue(null) };
    const gameEventRepo = { append: vi.fn() };
    const idempotencyRepo = { find: vi.fn().mockReturnValue(null), put: vi.fn() };
    const bus = { publish: vi.fn(), subscribe: vi.fn() };
    const uow = { run: vi.fn((fn: any) => fn({})) };
    const clock = { now: vi.fn().mockReturnValue(1000) };
    const rng = { next: vi.fn().mockReturnValue(0.5), pick: vi.fn().mockReturnValue('host') };
    const registry = { get: vi.fn(), evict: vi.fn() };

    const { GameService } = await import('../../../src/services/GameService');
    const svc = new GameService(gameRepo as any, gamePlayerRepo as any, gameEventRepo as any, idempotencyRepo as any, uow as any, bus as any, clock as any, rng as any, registry as any);

    const result = await svc.createGame({
      hostPlayerId: 'p1',
      config: makeDefaultConfig(),
      actionId: 'action1',
    });

    expect(result.gameId).toBeDefined();
    expect(gameRepo.create).toHaveBeenCalled();
    expect(bus.publish).toHaveBeenCalledWith('lobby.gameCreated', expect.any(Object));
  });
});
