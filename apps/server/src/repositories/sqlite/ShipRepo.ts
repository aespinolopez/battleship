import type { Tx, IShipRepo, NewShip, NewShipCell, ShipRow } from '../types';

export class ShipRepo implements IShipRepo {
  insertMany(tx: Tx, ships: NewShip[], cells: NewShipCell[]): void {
    const shipStmt = tx.prepare(`
      INSERT INTO ships (id, game_id, player_id, ship_type, anchor_x, anchor_y, orientation, cell_count)
      VALUES (@id, @game_id, @player_id, @ship_type, @anchor_x, @anchor_y, @orientation, @cell_count)
    `);
    const cellStmt = tx.prepare(`
      INSERT INTO ship_cells (ship_id, game_id, player_id, x, y)
      VALUES (@ship_id, @game_id, @player_id, @x, @y)
    `);
    for (const s of ships) shipStmt.run(s);
    for (const c of cells) cellStmt.run(c);
  }

  deleteByGamePlayer(tx: Tx, gameId: string, playerId: string): void {
    tx.prepare('DELETE FROM ships WHERE game_id = ? AND player_id = ?').run(gameId, playerId);
  }

  findByGamePlayer(tx: Tx, gameId: string, playerId: string): ShipRow[] {
    return tx.prepare('SELECT * FROM ships WHERE game_id = ? AND player_id = ?')
      .all(gameId, playerId) as ShipRow[];
  }

  recordHit(tx: Tx, shipId: string): { newHits: number; sunk: boolean } {
    tx.prepare('UPDATE ships SET hits = hits + 1 WHERE id = ?').run(shipId);
    const row = tx.prepare('SELECT hits, cell_count FROM ships WHERE id = ?').get(shipId) as { hits: number; cell_count: number };
    return { newHits: row.hits, sunk: row.hits >= row.cell_count };
  }

  markSunk(tx: Tx, shipId: string, sunkAt: number): void {
    tx.prepare('UPDATE ships SET sunk_at = ? WHERE id = ?').run(sunkAt, shipId);
  }
}
