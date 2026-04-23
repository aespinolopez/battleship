import type { Tx, IIdempotencyRepo, IdempotencyRow } from '../types';

export class IdempotencyRepo implements IIdempotencyRepo {
  find(tx: Tx, playerId: string, actionId: string): IdempotencyRow | undefined {
    return tx.prepare(
      'SELECT * FROM idempotency_keys WHERE player_id = ? AND action_id = ?'
    ).get(playerId, actionId) as IdempotencyRow | undefined;
  }

  put(tx: Tx, row: IdempotencyRow): void {
    tx.prepare(`
      INSERT OR IGNORE INTO idempotency_keys
        (player_id, action_id, game_id, command, result_json, created_at)
      VALUES
        (@player_id, @action_id, @game_id, @command, @result_json, @created_at)
    `).run(row);
  }

  deleteOlderThan(tx: Tx, cutoffMs: number): number {
    return (tx.prepare('DELETE FROM idempotency_keys WHERE created_at < ?').run(cutoffMs) as { changes: number }).changes;
  }
}
