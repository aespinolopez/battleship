import type { Tx, IGameEventRepo, GameEventRow } from '../types';

export class GameEventRepo implements IGameEventRepo {
  append(tx: Tx, gameId: string, seq: number, eventType: string, actorPlayerId: string | null, payload: object): void {
    tx.prepare(`
      INSERT INTO game_events (game_id, seq, event_type, actor_player_id, payload_json, created_at)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(gameId, seq, eventType, actorPlayerId, JSON.stringify(payload), Date.now());
  }

  findByGame(tx: Tx, gameId: string): GameEventRow[] {
    return tx.prepare('SELECT * FROM game_events WHERE game_id = ? ORDER BY seq').all(gameId) as GameEventRow[];
  }

  nextSeq(tx: Tx, gameId: string): number {
    const row = tx.prepare(
      'SELECT COALESCE(MAX(seq), 0) + 1 AS next FROM game_events WHERE game_id = ?'
    ).get(gameId) as { next: number };
    return row.next;
  }
}
