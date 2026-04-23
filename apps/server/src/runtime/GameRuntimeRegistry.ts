import { GameRuntime } from './GameRuntime';
import type { GameService } from '../services/GameService';

export class GameRuntimeRegistry {
  private readonly runtimes = new Map<string, GameRuntime>();

  constructor(private readonly gameService: GameService) {}

  get(gameId: string): GameRuntime {
    if (!this.runtimes.has(gameId)) {
      this.runtimes.set(gameId, new GameRuntime(gameId, this.gameService));
    }
    return this.runtimes.get(gameId)!;
  }

  evict(gameId: string): void {
    const rt = this.runtimes.get(gameId);
    if (rt) { rt.destroy(); this.runtimes.delete(gameId); }
  }

  activeGameIds(): string[] {
    return [...this.runtimes.keys()];
  }
}
