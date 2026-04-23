import { randomBytes } from 'crypto';
import { ulid } from 'ulid';
import { appErr } from '../infra/errors';
import type { IPlayerRepo, ISessionRepo } from '../repositories/types';
import type { UnitOfWork } from '../repositories/unitOfWork';
import type { Clock } from '../infra/clock';

type ResolveResult = {
  playerId: string;
  sessionId: string;
  nickname: string;
  expiresAt: number;
  csrfToken: string;
  isNew: boolean;
};

export interface IdentityService {
  resolveOrCreate(input: { nickname: string }): Promise<ResolveResult>;
  logout(sessionId: string): Promise<void>;
}

const NICKNAME_RE = /^[a-zA-Z0-9_-]{2,20}$/;

export class IdentityService {
  constructor(
    private readonly playerRepo: IPlayerRepo,
    private readonly sessionRepo: ISessionRepo,
    private readonly uow: UnitOfWork,
    private readonly clock: Clock,
    private readonly sessionTtlSec: number,
  ) {}

  async resolveOrCreate(input: { nickname: string }): Promise<ResolveResult> {
    if (!NICKNAME_RE.test(input.nickname)) throw appErr('NICKNAME_INVALID', 'Invalid nickname format', 400);

    const sessionId = `sess_${randomBytes(16).toString('hex')}`;
    const csrfToken = randomBytes(32).toString('hex');
    const now = this.clock.now();
    const expiresAt = now + this.sessionTtlSec * 1000;

    return this.uow.run((tx) => {
      const existing = this.playerRepo.findByNicknameLower(tx, input.nickname.toLowerCase());
      if (existing) {
        const liveSession = this.sessionRepo.findActiveByPlayerId(tx, existing.id, now);
        if (liveSession) throw appErr('NICKNAME_TAKEN', 'Nickname is currently in use', 409);
      }

      const playerId = existing?.id ?? ulid();
      this.playerRepo.upsert(tx, {
        id: playerId,
        nickname: input.nickname,
        nickname_lower: input.nickname.toLowerCase(),
        created_at: now,
        last_seen_at: now,
      });
      this.sessionRepo.create(tx, {
        id: sessionId,
        player_id: playerId,
        created_at: now,
        expires_at: expiresAt,
        last_seen_at: now,
        user_agent: null,
      });

      return { playerId, sessionId, nickname: input.nickname, expiresAt, csrfToken, isNew: !existing };
    });
  }

  async logout(sessionId: string): Promise<void> {
    return this.uow.run((tx) => this.sessionRepo.delete(tx, sessionId));
  }
}
