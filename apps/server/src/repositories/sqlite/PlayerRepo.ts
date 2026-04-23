import type { Tx, IPlayerRepo, NewPlayer, PlayerRow } from '../types';

export class PlayerRepo implements IPlayerRepo {
  upsert(tx: Tx, p: NewPlayer): void {
    tx.prepare(`
      INSERT INTO players (id, nickname, nickname_lower, created_at, last_seen_at)
      VALUES (@id, @nickname, @nickname_lower, @created_at, @last_seen_at)
      ON CONFLICT(id) DO UPDATE SET
        nickname      = excluded.nickname,
        nickname_lower = excluded.nickname_lower,
        last_seen_at  = excluded.last_seen_at
    `).run(p);
  }

  findByNicknameLower(tx: Tx, lower: string): PlayerRow | undefined {
    return tx.prepare(
      'SELECT * FROM players WHERE nickname_lower = ? LIMIT 1'
    ).get(lower) as PlayerRow | undefined;
  }

  findById(tx: Tx, id: string): PlayerRow | undefined {
    return tx.prepare('SELECT * FROM players WHERE id = ?').get(id) as PlayerRow | undefined;
  }

  touch(tx: Tx, id: string, lastSeenAt: number): void {
    tx.prepare('UPDATE players SET last_seen_at = ? WHERE id = ?').run(lastSeenAt, id);
  }
}
