import type { Tx, IGameRepo, GameRow, GameState, GameAggregate, GamePlayerRow, ShipRow, ShipCellRow, ShotRow } from '../types';

export class GameRepo implements IGameRepo {
  create(tx: Tx, g: GameRow): void {
    tx.prepare(`
      INSERT INTO games (id, state, host_player_id, opponent_player_id, active_player_id,
        turn_number, turn_deadline_at, game_deadline_at, paused_at, pause_reason,
        config_json, config_hash, winner_player_id, end_reason, created_at, started_at, ended_at)
      VALUES (@id, @state, @host_player_id, @opponent_player_id, @active_player_id,
        @turn_number, @turn_deadline_at, @game_deadline_at, @paused_at, @pause_reason,
        @config_json, @config_hash, @winner_player_id, @end_reason, @created_at, @started_at, @ended_at)
    `).run(g);
  }

  findById(tx: Tx, id: string): GameRow | undefined {
    return tx.prepare('SELECT * FROM games WHERE id = ?').get(id) as GameRow | undefined;
  }

  findWaiting(tx: Tx, limit: number): GameRow[] {
    return tx.prepare(
      "SELECT * FROM games WHERE state = 'WAITING_FOR_OPPONENT' ORDER BY created_at DESC LIMIT ?"
    ).all(limit) as GameRow[];
  }

  getAggregate(tx: Tx, id: string): GameAggregate | null {
    const game = this.findById(tx, id);
    if (!game) return null;
    const players = tx.prepare('SELECT * FROM game_players WHERE game_id = ?').all(id) as GamePlayerRow[];
    const ships = tx.prepare('SELECT * FROM ships WHERE game_id = ?').all(id) as ShipRow[];
    const shipCells = tx.prepare('SELECT * FROM ship_cells WHERE game_id = ?').all(id) as ShipCellRow[];
    const shots = tx.prepare('SELECT * FROM shots WHERE game_id = ? ORDER BY turn_number').all(id) as ShotRow[];
    const seqRow = tx.prepare('SELECT COALESCE(MAX(seq), 0) AS maxSeq FROM game_events WHERE game_id = ?').get(id) as { maxSeq: number };
    return { game, players, ships, shipCells, shots, nextEventSeq: seqRow.maxSeq + 1 };
  }

  transitionState(tx: Tx, id: string, to: GameState, patch: Partial<GameRow> = {}): void {
    const sets = Object.entries(patch)
      .map(([k]) => `${k} = @${k}`)
      .concat('state = @state')
      .join(', ');
    tx.prepare(`UPDATE games SET ${sets} WHERE id = @id`).run({ ...patch, state: to, id });
  }

  setTurn(tx: Tx, id: string, activePlayerId: string | null, deadlineAt: number | null, turnNumber: number): void {
    tx.prepare(
      'UPDATE games SET active_player_id = ?, turn_deadline_at = ?, turn_number = ? WHERE id = ?'
    ).run(activePlayerId, deadlineAt, turnNumber, id);
  }

  pause(tx: Tx, id: string, pausedAt: number, reason: string): void {
    tx.prepare(
      'UPDATE games SET paused_at = ?, pause_reason = ?, turn_deadline_at = NULL, game_deadline_at = NULL WHERE id = ?'
    ).run(pausedAt, reason, id);
  }

  resume(tx: Tx, id: string, turnDeadlineAt: number, gameDeadlineAt: number): void {
    tx.prepare(
      'UPDATE games SET paused_at = NULL, pause_reason = NULL, turn_deadline_at = ?, game_deadline_at = ? WHERE id = ?'
    ).run(turnDeadlineAt, gameDeadlineAt, id);
  }

  findActiveGameForPlayer(tx: Tx, playerId: string): GameRow | undefined {
    return tx.prepare(`
      SELECT g.* FROM games g
      JOIN game_players gp ON gp.game_id = g.id
      WHERE gp.player_id = ?
        AND g.state IN ('WAITING_FOR_OPPONENT','PLACING','IN_PROGRESS')
      LIMIT 1
    `).get(playerId) as GameRow | undefined;
  }
}
