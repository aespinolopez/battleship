import type { Tx, ILeaderboardRepo, NewLeaderboardEntry, LeaderboardRow } from '../types';

export class LeaderboardRepo implements ILeaderboardRepo {
  insert(tx: Tx, entry: NewLeaderboardEntry): void {
    tx.prepare(`
      INSERT INTO leaderboard_entries
        (id, game_id, player_id, nickname_snapshot, score, shots_taken, hits, ships_sunk,
         best_streak, outcome, end_reason, board_size, config_hash, ended_at)
      VALUES
        (@id, @game_id, @player_id, @nickname_snapshot, @score, @shots_taken, @hits, @ships_sunk,
         @best_streak, @outcome, @end_reason, @board_size, @config_hash, @ended_at)
    `).run(entry);
  }

  queryTopN(tx: Tx, opts: { limit: number; boardSize?: number; configHash?: string }): LeaderboardRow[] {
    const conditions: string[] = [];
    const params: unknown[] = [];
    if (opts.boardSize != null) { conditions.push('board_size = ?'); params.push(opts.boardSize); }
    if (opts.configHash != null) { conditions.push('config_hash = ?'); params.push(opts.configHash); }
    const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
    params.push(opts.limit);
    return tx.prepare(
      `SELECT * FROM leaderboard_entries ${where} ORDER BY score DESC, shots_taken ASC, ended_at DESC, id DESC LIMIT ?`
    ).all(...params) as LeaderboardRow[];
  }
}
