import type { Tx, ISessionRepo, NewSession, SessionRow } from '../types';

export class SessionRepo implements ISessionRepo {
  create(tx: Tx, s: NewSession): void {
    tx.prepare(`
      INSERT INTO sessions (id, player_id, created_at, expires_at, last_seen_at, user_agent)
      VALUES (@id, @player_id, @created_at, @expires_at, @last_seen_at, @user_agent)
    `).run(s);
  }

  findById(tx: Tx, id: string): SessionRow | undefined {
    return tx.prepare('SELECT * FROM sessions WHERE id = ?').get(id) as SessionRow | undefined;
  }

  delete(tx: Tx, id: string): void {
    tx.prepare('DELETE FROM sessions WHERE id = ?').run(id);
  }

  deleteExpired(tx: Tx, now: number): number {
    return (tx.prepare('DELETE FROM sessions WHERE expires_at < ?').run(now) as { changes: number }).changes;
  }

  touch(tx: Tx, id: string, lastSeenAt: number): void {
    tx.prepare('UPDATE sessions SET last_seen_at = ? WHERE id = ?').run(lastSeenAt, id);
  }

  findActiveByPlayerId(tx: Tx, playerId: string, now: number): SessionRow | undefined {
    return tx.prepare(`
      SELECT * FROM sessions WHERE player_id = ? AND expires_at > ? LIMIT 1
    `).get(playerId, now) as SessionRow | undefined;
  }
}
