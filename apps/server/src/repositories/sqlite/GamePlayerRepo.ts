import type { Tx, IGamePlayerRepo, GamePlayerRow } from '../types';

export class GamePlayerRepo implements IGamePlayerRepo {
  create(tx: Tx, gp: GamePlayerRow): void {
    tx.prepare(`
      INSERT INTO game_players
        (game_id, player_id, seat, role, ready, shots_remaining, shots_taken,
         hits, ships_sunk, cells_hit, current_streak, best_streak, score,
         connected, disconnected_at, joined_at)
      VALUES
        (@game_id, @player_id, @seat, @role, @ready, @shots_remaining, @shots_taken,
         @hits, @ships_sunk, @cells_hit, @current_streak, @best_streak, @score,
         @connected, @disconnected_at, @joined_at)
    `).run(gp);
  }

  findByGame(tx: Tx, gameId: string): GamePlayerRow[] {
    return tx.prepare('SELECT * FROM game_players WHERE game_id = ?').all(gameId) as GamePlayerRow[];
  }

  findByGameAndPlayer(tx: Tx, gameId: string, playerId: string): GamePlayerRow | undefined {
    return tx.prepare(
      'SELECT * FROM game_players WHERE game_id = ? AND player_id = ?'
    ).get(gameId, playerId) as GamePlayerRow | undefined;
  }

  markReady(tx: Tx, gameId: string, playerId: string): void {
    tx.prepare('UPDATE game_players SET ready = 1 WHERE game_id = ? AND player_id = ?').run(gameId, playerId);
  }

  applyShot(tx: Tx, gameId: string, shooterId: string, delta: {
    scoreDelta: number; newStreak: number; newBestStreak: number; hitIncrement: number;
  }): void {
    tx.prepare(`
      UPDATE game_players SET
        score          = score + @scoreDelta,
        current_streak = @newStreak,
        best_streak    = MAX(best_streak, @newBestStreak),
        hits           = hits + @hitIncrement,
        shots_taken    = shots_taken + 1
      WHERE game_id = @gameId AND player_id = @shooterId
    `).run({ ...delta, gameId, shooterId });
  }

  applyHit(tx: Tx, gameId: string, targetId: string, shipsSunkIncrement: number, cellsHitIncrement: number): void {
    tx.prepare(`
      UPDATE game_players SET
        ships_sunk = ships_sunk + ?,
        cells_hit  = cells_hit + ?
      WHERE game_id = ? AND player_id = ?
    `).run(shipsSunkIncrement, cellsHitIncrement, gameId, targetId);
  }

  decrementShots(tx: Tx, gameId: string, playerId: string): void {
    tx.prepare('UPDATE game_players SET shots_remaining = shots_remaining - 1 WHERE game_id = ? AND player_id = ?')
      .run(gameId, playerId);
  }

  setConnected(tx: Tx, gameId: string, playerId: string, connected: boolean, disconnectedAt: number | null): void {
    tx.prepare('UPDATE game_players SET connected = ?, disconnected_at = ? WHERE game_id = ? AND player_id = ?')
      .run(connected ? 1 : 0, disconnectedAt, gameId, playerId);
  }
}
