import type { GameState, EndReason, PlayerState } from '../types';

export type Resolution = { endReason: EndReason; winnerId: string | null };
type EndCandidate = Resolution & { skipTiebreakers?: boolean };

function allShipsSunk(player: PlayerState): boolean {
  return player.ships.length > 0 && player.ships.every(s => s.hits >= s.cellCount);
}

function detectFleetWipe(state: GameState): EndCandidate | null {
  const [id1, id2] = state.playerIds as [string, string];
  if (allShipsSunk(state.players[id2])) return { endReason: 'FLEET_SUNK', winnerId: id1, skipTiebreakers: true };
  return null;
}

function detectShotsExhausted(state: GameState): EndCandidate | null {
  const [id1, id2] = state.playerIds as [string, string];
  const p1 = state.players[id1];
  const p2 = state.players[id2];
  if (p1.shotsRemaining > 0 || p2.shotsRemaining > 0) return null;
  return { endReason: 'SHOTS_EXHAUSTED' as EndReason, winnerId: null };
}

function detectTimeLimit(state: GameState, now: number): EndCandidate | null {
  if (!state.gameDeadlineAt || now < state.gameDeadlineAt) return null;
  return { endReason: 'TIME_LIMIT', winnerId: null };
}

function sign(n: number): number { return n > 0 ? 1 : n < 0 ? -1 : 0; }

function applyTiebreakers(cand: EndCandidate, state: GameState): Resolution {
  if (cand.skipTiebreakers) return { endReason: cand.endReason, winnerId: cand.winnerId };
  const [id1, id2] = state.playerIds as [string, string];
  const a = state.players[id1];
  const b = state.players[id2];
  const shipsSunkA = a.ships.filter(s => s.hits >= s.cellCount).length;
  const shipsSunkB = b.ships.filter(s => s.hits >= s.cellCount).length;
  const cellsHitA = a.ships.reduce((s, sh) => s + sh.hits, 0);
  const cellsHitB = b.ships.reduce((s, sh) => s + sh.hits, 0);

  const cmp =
    sign(shipsSunkA - shipsSunkB) ||   // more sinks wins
    sign(cellsHitA - cellsHitB) ||     // more damage wins
    sign(b.shotsTaken - a.shotsTaken); // fewer shots wins

  if (cmp === 0) return { endReason: cand.endReason, winnerId: null };
  return { endReason: cand.endReason, winnerId: cmp > 0 ? id1 : id2 };
}

const PREDICATES: Array<(s: GameState, now: number) => EndCandidate | null> = [
  (s) => detectFleetWipe(s),
  (s) => detectShotsExhausted(s),
  (s, now) => detectTimeLimit(s, now),
];

export function resolveEnd(state: GameState, now: number): Resolution | null {
  if (state.phase !== 'IN_PROGRESS') return null;
  for (const p of PREDICATES) {
    const cand = p(state, now);
    if (cand) return applyTiebreakers(cand, state);
  }
  return null;
}
