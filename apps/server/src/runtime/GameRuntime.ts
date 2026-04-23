import { TurnTimer } from './TurnTimer';
import { DisconnectTimer } from './DisconnectTimer';
import type { GameService } from '../services/GameService';
import { logger } from '../infra/logger';

type QueueItem = {
  kind: string;
  payload: unknown;
  resolve: (v: unknown) => void;
  reject: (e: unknown) => void;
};

export class GameRuntime {
  private readonly queue: QueueItem[] = [];
  private processing = false;
  private destroyed = false;
  readonly turnTimer: TurnTimer;
  readonly disconnectTimer: DisconnectTimer;

  constructor(
    readonly gameId: string,
    private readonly gameService: GameService,
  ) {
    this.turnTimer = new TurnTimer(() => this.enqueue('TURN_TIMEOUT', {}));
    this.disconnectTimer = new DisconnectTimer((playerId) => this.enqueue('RECONNECT_WINDOW_EXPIRED', { playerId }));
  }

  enqueue(kind: string, payload: unknown): Promise<unknown> {
    return new Promise((resolve, reject) => {
      if (this.destroyed) {
        reject(new Error('GameRuntime has been destroyed'));
        return;
      }
      this.queue.push({ kind, payload, resolve, reject });
      if (!this.processing) this.processNext();
    });
  }

  private async processNext(): Promise<void> {
    this.processing = true;
    try {
      while (this.queue.length > 0) {
        const item = this.queue.shift()!;
        try {
          const result = await this.gameService.handleRuntimeEvent(this.gameId, item.kind, item.payload);
          item.resolve(result);
        } catch (err) {
          logger.error({ gameId: this.gameId, kind: item.kind, err }, 'GameRuntime error');
          item.reject(err);
        }
      }
    } finally {
      this.processing = false;
    }
  }

  destroy(): void {
    this.destroyed = true;
    this.turnTimer.cancel();
    this.disconnectTimer.cancel();
  }
}
