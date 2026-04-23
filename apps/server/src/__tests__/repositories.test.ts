import { describe, it, expect, beforeEach } from 'vitest';
import { openDb, runMigrations } from '../repositories/sqlite/db';
import path from 'path';
import { PlayerRepo } from '../repositories/sqlite/PlayerRepo';
import { SessionRepo } from '../repositories/sqlite/SessionRepo';
import { GameRepo } from '../repositories/sqlite/GameRepo';
import { GamePlayerRepo } from '../repositories/sqlite/GamePlayerRepo';
import { ShipRepo } from '../repositories/sqlite/ShipRepo';
import { ShotRepo } from '../repositories/sqlite/ShotRepo';
import { GameEventRepo } from '../repositories/sqlite/GameEventRepo';
import { LeaderboardRepo } from '../repositories/sqlite/LeaderboardRepo';
import { IdempotencyRepo } from '../repositories/sqlite/IdempotencyRepo';
import { SqliteUnitOfWork } from '../repositories/unitOfWork';

const MIGRATIONS_DIR = path.join(__dirname, '../repositories/sqlite/migrations');

function createTestDb() {
  const db = openDb(':memory:');
  runMigrations(db, MIGRATIONS_DIR);
  return db;
}

describe('Data layer integration', () => {
  let db: ReturnType<typeof createTestDb>;
  let uow: SqliteUnitOfWork;
  const playerRepo = new PlayerRepo();
  const sessionRepo = new SessionRepo();
  const gameRepo = new GameRepo();
  const gpRepo = new GamePlayerRepo();
  const shipRepo = new ShipRepo();
  const shotRepo = new ShotRepo();
  const eventRepo = new GameEventRepo();
  const lbRepo = new LeaderboardRepo();
  const idemRepo = new IdempotencyRepo();

  beforeEach(() => {
    db = createTestDb();
    uow = new SqliteUnitOfWork(db);
  });

  it('creates and retrieves a player', () => {
    uow.run(tx => playerRepo.upsert(tx, {
      id: 'p1', nickname: 'Alice', nickname_lower: 'alice',
      created_at: 1000, last_seen_at: 1000,
    }));
    const found = uow.run(tx => playerRepo.findByNicknameLower(tx, 'alice'));
    expect(found?.nickname).toBe('Alice');
  });

  it('session create and find', () => {
    uow.run(tx => {
      playerRepo.upsert(tx, { id: 'p1', nickname: 'Bob', nickname_lower: 'bob', created_at: 1, last_seen_at: 1 });
      sessionRepo.create(tx, { id: 's1', player_id: 'p1', created_at: 1, expires_at: 99999999999, last_seen_at: 1, user_agent: null });
    });
    const s = uow.run(tx => sessionRepo.findById(tx, 's1'));
    expect(s?.player_id).toBe('p1');
  });

  it('game create, transition state, and getAggregate', () => {
    const now = Date.now();
    uow.run(tx => {
      playerRepo.upsert(tx, { id: 'p1', nickname: 'A', nickname_lower: 'a', created_at: now, last_seen_at: now });
      gameRepo.create(tx, {
        id: 'g1', state: 'WAITING_FOR_OPPONENT', host_player_id: 'p1',
        opponent_player_id: null, active_player_id: null, turn_number: 0,
        turn_deadline_at: null, game_deadline_at: null, paused_at: null, pause_reason: null,
        config_json: '{}', config_hash: 'abc', winner_player_id: null, end_reason: null,
        created_at: now, started_at: null, ended_at: null,
      });
      gpRepo.create(tx, {
        game_id: 'g1', player_id: 'p1', seat: 'HOST', role: 'PLAYER',
        ready: 0, shots_remaining: 20, shots_taken: 0, hits: 0,
        ships_sunk: 0, cells_hit: 0, current_streak: 0, best_streak: 0,
        score: 0, connected: 1, disconnected_at: null, joined_at: now,
      });
    });

    const agg = uow.run(tx => gameRepo.getAggregate(tx, 'g1'));
    expect(agg?.game.state).toBe('WAITING_FOR_OPPONENT');
    expect(agg?.players).toHaveLength(1);
  });

  it('idempotency dedup: second put is ignored, first result returned', () => {
    uow.run(tx => {
      playerRepo.upsert(tx, { id: 'p1', nickname: 'X', nickname_lower: 'x', created_at: 1, last_seen_at: 1 });
      idemRepo.put(tx, { player_id: 'p1', action_id: 'a1', game_id: null, command: 'CREATE_GAME', result_json: '{"ok":true}', created_at: 1 });
      idemRepo.put(tx, { player_id: 'p1', action_id: 'a1', game_id: null, command: 'CREATE_GAME', result_json: '{"ok":false}', created_at: 2 });
    });
    const row = uow.run(tx => idemRepo.find(tx, 'p1', 'a1'));
    expect(row?.result_json).toBe('{"ok":true}');
  });

  it('ship cell unique constraint prevents overlaps', () => {
    const now = Date.now();
    uow.run(tx => {
      playerRepo.upsert(tx, { id: 'p1', nickname: 'A', nickname_lower: 'a', created_at: now, last_seen_at: now });
      gameRepo.create(tx, {
        id: 'g1', state: 'PLACING', host_player_id: 'p1', opponent_player_id: null,
        active_player_id: null, turn_number: 0, turn_deadline_at: null,
        game_deadline_at: null, paused_at: null, pause_reason: null,
        config_json: '{}', config_hash: 'abc', winner_player_id: null, end_reason: null,
        created_at: now, started_at: null, ended_at: null,
      });
      shipRepo.insertMany(
        tx,
        [{ id: 's1', game_id: 'g1', player_id: 'p1', ship_type: 'DESTROYER', anchor_x: 0, anchor_y: 0, orientation: 'H', cell_count: 2 }],
        [
          { ship_id: 's1', game_id: 'g1', player_id: 'p1', x: 0, y: 0 },
          { ship_id: 's1', game_id: 'g1', player_id: 'p1', x: 1, y: 0 },
        ],
      );
    });
    // Overlapping second ship at (0,0) — must throw
    expect(() => uow.run(tx => {
      shipRepo.insertMany(
        tx,
        [{ id: 's2', game_id: 'g1', player_id: 'p1', ship_type: 'SUBMARINE', anchor_x: 0, anchor_y: 0, orientation: 'H', cell_count: 1 }],
        [{ ship_id: 's2', game_id: 'g1', player_id: 'p1', x: 0, y: 0 }],
      );
    })).toThrow();
  });

  it('leaderboard queryTopN returns highest score first', () => {
    const now = Date.now();
    uow.run(tx => {
      playerRepo.upsert(tx, { id: 'p1', nickname: 'A', nickname_lower: 'a', created_at: now, last_seen_at: now });
      gameRepo.create(tx, {
        id: 'g1', state: 'FINISHED', host_player_id: 'p1', opponent_player_id: null,
        active_player_id: null, turn_number: 0, turn_deadline_at: null,
        game_deadline_at: null, paused_at: null, pause_reason: null,
        config_json: '{}', config_hash: 'abc', winner_player_id: 'p1', end_reason: 'FLEET_SUNK',
        created_at: now, started_at: now, ended_at: now,
      });
      lbRepo.insert(tx, { id: 'lb1', game_id: 'g1', player_id: 'p1', nickname_snapshot: 'A', score: 100, shots_taken: 10, hits: 5, ships_sunk: 2, best_streak: 3, outcome: 'WIN', end_reason: 'FLEET_SUNK', board_size: 8, config_hash: 'abc', ended_at: now });
      lbRepo.insert(tx, { id: 'lb2', game_id: 'g1', player_id: 'p1', nickname_snapshot: 'A', score: 200, shots_taken: 8, hits: 7, ships_sunk: 3, best_streak: 4, outcome: 'WIN', end_reason: 'FLEET_SUNK', board_size: 8, config_hash: 'abc', ended_at: now });
    });
    const entries = uow.run(tx => lbRepo.queryTopN(tx, { limit: 10 }));
    expect(entries[0].score).toBe(200);
    expect(entries[1].score).toBe(100);
  });
});
