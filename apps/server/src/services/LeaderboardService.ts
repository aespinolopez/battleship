import type { ILeaderboardRepo } from '../repositories/types';
import type { UnitOfWork } from '../repositories/unitOfWork';

type ListFilter = { boardSize?: number; configHash?: string; limit: number };

export interface LeaderboardService {
  list(opts: ListFilter): Promise<any[]>;
}

export class LeaderboardService {
  constructor(
    private readonly leaderboardRepo: ILeaderboardRepo,
    private readonly uow: UnitOfWork,
  ) {}

  list(filter: ListFilter) {
    return this.uow.run((tx) => this.leaderboardRepo.queryTopN(tx, filter));
  }
}
