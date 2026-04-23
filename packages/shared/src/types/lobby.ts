export type LobbyGame = {
  gameId: string;
  hostPlayerId: string;
  hostNickname: string;
  boardSize: number;
  fleet: Array<{ shipType: string; count: number }>;
  maxShotsPerPlayer: number;
  turnTimerSec: number;
  createdAt: number;
};
