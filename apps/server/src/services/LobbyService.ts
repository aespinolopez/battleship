import type { IGameRepo } from '../repositories/types';
import type { UnitOfWork } from '../repositories/unitOfWork';
import type { EventBus } from '../runtime/EventBus';

export interface LobbyService {
  listWaiting(limit: number): Promise<any[]>;
}

export class LobbyService {
  constructor(
    private readonly gameRepo: IGameRepo,
    private readonly uow: UnitOfWork,
    private readonly bus: EventBus,
  ) {}

  listWaiting(limit: number) {
    return this.uow.run((tx) => this.gameRepo.findWaiting(tx, limit));
  }
}
