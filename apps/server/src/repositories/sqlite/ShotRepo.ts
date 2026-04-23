import type { Tx, IShotRepo, NewShot, ShotRow } from '../types';

export class ShotRepo implements IShotRepo {
  insert(tx: Tx, shot: NewShot): void {
    tx.prepare(`
      INSERT INTO shots
        (id, game_id, shooter_player_id, target_player_id, turn_number,
         x, y, outcome, sunk_ship_id, score_delta, streak_after, fired_at)
      VALUES
        (@id, @game_id, @shooter_player_id, @target_player_id, @turn_number,
         @x, @y, @outcome, @sunk_ship_id, @score_delta, @streak_after, @fired_at)
    `).run(shot);
  }

  findByGame(tx: Tx, gameId: string): ShotRow[] {
    return tx.prepare('SELECT * FROM shots WHERE game_id = ? ORDER BY turn_number').all(gameId) as ShotRow[];
  }

  findByGameAndShooter(tx: Tx, gameId: string, shooterId: string): ShotRow[] {
    return tx.prepare(
      'SELECT * FROM shots WHERE game_id = ? AND shooter_player_id = ? ORDER BY turn_number'
    ).all(gameId, shooterId) as ShotRow[];
  }
}
