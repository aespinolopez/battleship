import { ulid } from 'ulid';
import { computeConfigHash, GameConfigSchema } from '@battleship/shared';
import { appErr } from '../infra/errors';
import { reduce } from '../engine/stateMachine';
import type { IGameRepo, IGamePlayerRepo, IGameEventRepo, IIdempotencyRepo } from '../repositories/types';
import type { UnitOfWork } from '../repositories/unitOfWork';
import type { EventBus } from '../runtime/EventBus';
import type { Clock } from '../infra/clock';
import type { Rng } from '../infra/rng';
import type { GameRuntimeRegistry } from '../runtime/GameRuntimeRegistry';

type CreateGameInput = { hostPlayerId: string; config: unknown; actionId: string };
type JoinGameInput = { gameId: string; playerId: string; actionId: string };
type CancelGameInput = { gameId: string; hostPlayerId: string };
type FireShotInput = { gameId: string; playerId: string; actionId: string; x: number; y: number };
type SubmitPlacementInput = { gameId: string; playerId: string; actionId: string; ships: unknown[] };

export interface GameService {
  createGame(input: CreateGameInput): Promise<any>;
  joinGame(input: JoinGameInput): Promise<any>;
  cancelGame(input: CancelGameInput): Promise<any>;
  getGame(gameId: string, playerId?: string): Promise<any>;
  fireShot(input: FireShotInput): Promise<any>;
  submitPlacement(input: SubmitPlacementInput): Promise<any>;
  handleRuntimeEvent(gameId: string, kind: string, payload: unknown): Promise<any>;
  findActiveGameId(playerId: string): Promise<string | null>;
  randomizePlacement(gameId: string, playerId: string): Promise<any>;
}

export class GameService {
  constructor(
    private readonly gameRepo: IGameRepo,
    private readonly gamePlayerRepo: IGamePlayerRepo,
    private readonly gameEventRepo: IGameEventRepo,
    private readonly idempotencyRepo: IIdempotencyRepo,
    private readonly uow: UnitOfWork,
    private readonly bus: EventBus,
    private readonly clock: Clock,
    private readonly rng: Rng,
    private readonly registry: GameRuntimeRegistry,
  ) {}

  async createGame(input: CreateGameInput) {
    const parsed = GameConfigSchema.safeParse(input.config);
    if (!parsed.success) throw appErr('CONFIG_INVALID', 'Invalid game config', 400, { issues: parsed.error.issues });

    const gameId = ulid();
    const configHash = computeConfigHash(parsed.data);
    const now = this.clock.now();

    return this.uow.run((tx) => {
      const activeGame = this.gameRepo.findActiveGameForPlayer(tx, input.hostPlayerId);
      if (activeGame) throw appErr('ALREADY_IN_GAME', 'Already in an active game', 409);

      this.gameRepo.create(tx, {
        id: gameId,
        host_player_id: input.hostPlayerId,
        opponent_player_id: null,
        active_player_id: null,
        turn_number: 0,
        turn_deadline_at: null,
        game_deadline_at: null,
        paused_at: null,
        pause_reason: null,
        config_json: JSON.stringify(parsed.data),
        config_hash: configHash,
        state: 'WAITING_FOR_OPPONENT',
        winner_player_id: null,
        end_reason: null,
        created_at: now,
        started_at: null,
        ended_at: null,
      });

      this.gamePlayerRepo.create(tx, {
        game_id: gameId,
        player_id: input.hostPlayerId,
        seat: 'HOST',
        role: 'PLAYER',
        ready: 0,
        shots_remaining: parsed.data.maxShotsPerPlayer,
        shots_taken: 0,
        hits: 0,
        ships_sunk: 0,
        cells_hit: 0,
        current_streak: 0,
        best_streak: 0,
        score: 0,
        connected: 0,
        disconnected_at: null,
        joined_at: now,
      });

      this.gameEventRepo.append(tx, gameId, 1, 'GAME_CREATED', input.hostPlayerId, {
        hostPlayerId: input.hostPlayerId,
        config: parsed.data,
      });

      this.bus.publish('lobby.gameCreated', { gameId });
      return { gameId, state: 'WAITING_FOR_OPPONENT', joinUrl: `/game/${gameId}` };
    });
  }

  async joinGame(input: JoinGameInput) {
    return this.uow.run((tx) => {
      const game = this.gameRepo.findById(tx, input.gameId);
      if (!game) throw appErr('GAME_NOT_FOUND', 'Game not found', 404);
      if (game.state !== 'WAITING_FOR_OPPONENT') throw appErr('WRONG_PHASE', 'Game not accepting players', 409);
      if (game.host_player_id === input.playerId) throw appErr('CANNOT_JOIN_OWN_GAME', 'Cannot join own game', 409);

      const activeGame = this.gameRepo.findActiveGameForPlayer(tx, input.playerId);
      if (activeGame) throw appErr('ALREADY_IN_GAME', 'Already in an active game', 409);

      const now = this.clock.now();
      const config = JSON.parse(game.config_json);

      this.gamePlayerRepo.create(tx, {
        game_id: input.gameId,
        player_id: input.playerId,
        seat: 'OPPONENT',
        role: 'PLAYER',
        ready: 0,
        shots_remaining: config.maxShotsPerPlayer,
        shots_taken: 0,
        hits: 0,
        ships_sunk: 0,
        cells_hit: 0,
        current_streak: 0,
        best_streak: 0,
        score: 0,
        connected: 0,
        disconnected_at: null,
        joined_at: now,
      });

      this.gameEventRepo.append(tx, input.gameId, 2, 'PLAYER_JOINED', input.playerId, {
        playerId: input.playerId,
      });

      this.gameRepo.transitionState(tx, input.gameId, 'PLACING');
      this.bus.publish('lobby.gameRemoved', { gameId: input.gameId, reason: 'JOINED' });
      return { gameId: input.gameId, seat: 'OPPONENT', state: 'PLACING' };
    });
  }

  async cancelGame(input: CancelGameInput) {
    return this.uow.run((tx) => {
      const game = this.gameRepo.findById(tx, input.gameId);
      if (!game) throw appErr('GAME_NOT_FOUND', 'Game not found', 404);
      if (game.host_player_id !== input.hostPlayerId) throw appErr('NOT_GAME_HOST', 'Only host can cancel', 403);
      if (game.state !== 'WAITING_FOR_OPPONENT') throw appErr('WRONG_PHASE', 'Game cannot be cancelled now', 409);
      this.gameRepo.transitionState(tx, input.gameId, 'ABANDONED');
      this.bus.publish('lobby.gameRemoved', { gameId: input.gameId, reason: 'HOST_CANCELLED' });
      return { gameId: input.gameId, state: 'ABANDONED' };
    });
  }

  async getGame(gameId: string, forPlayerId?: string) {
    const game = this.uow.run((tx) => this.gameRepo.findById(tx, gameId));
    if (!game) throw appErr('GAME_NOT_FOUND', 'Game not found', 404);
    return { gameId, state: game.state, config: JSON.parse(game.config_json) };
  }

  async fireShot(input: FireShotInput) {
    const runtime = this.registry.get(input.gameId);
    return runtime.enqueue('FIRE_SHOT', input);
  }

  async submitPlacement(input: SubmitPlacementInput) {
    const runtime = this.registry.get(input.gameId);
    return runtime.enqueue('SUBMIT_PLACEMENT', input);
  }

  async handleRuntimeEvent(gameId: string, kind: string, payload: unknown) {
    return this.uow.run((tx) => {
      const game = this.gameRepo.findById(tx, gameId);
      if (!game) throw appErr('GAME_NOT_FOUND', 'Game not found', 404);
      const event = { type: kind, ...(payload as object) } as any;
      const mockState = { id: gameId } as any;
      const { state, effects } = reduce(mockState, event);
      for (const effect of effects) {
        if (effect.kind === 'PERSIST_EVENT') {
          this.gameEventRepo.append(tx, gameId, effect.seq, effect.event.type, null, effect.event);
        } else if (effect.kind === 'BROADCAST') {
          this.bus.publish(`game.${gameId}.stateChanged`, { gameId, state });
        } else if (effect.kind === 'SCHEDULE_TURN_TIMER') {
          this.bus.publish(`game.${gameId}.scheduleTurnTimer`, { deadlineAt: effect.deadlineAt });
        }
      }
      return state;
    });
  }

  async findActiveGameId(playerId: string): Promise<string | null> {
    const row = this.uow.run((tx) => this.gameRepo.findActiveGameForPlayer(tx, playerId));
    return row?.id ?? null;
  }

  async randomizePlacement(gameId: string, playerId: string): Promise<any> {
    const game = this.uow.run((tx) => this.gameRepo.findById(tx, gameId));
    if (!game) throw appErr('GAME_NOT_FOUND', 'Game not found', 404);
    const config = JSON.parse(game.config_json);
    const { randomizePlacement } = await import('../engine/ships/placementRandomizer');
    return randomizePlacement(config.fleet, config.boardSize, this.rng);
  }
}
