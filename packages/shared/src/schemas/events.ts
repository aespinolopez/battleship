import { z } from 'zod';
import { ShipTypeSchema } from './shipRegistry';
import { GameConfigSchema } from './gameConfig';

export const ActionIdSchema = z.string().min(1).max(64);

export const PlacedShipSchema = z.object({
  shipType: ShipTypeSchema,
  anchor: z.object({
    x: z.number().int().min(0),
    y: z.number().int().min(0),
  }),
  orientation: z.enum(['H', 'V']),
});
export type PlacedShip = z.infer<typeof PlacedShipSchema>;

export const PlacementSubmitSchema = z.object({
  actionId: ActionIdSchema,
  gameId: z.string().min(1),
  ships: z.array(PlacedShipSchema).min(1),
});
export type PlacementSubmitPayload = z.infer<typeof PlacementSubmitSchema>;

export const ShotFireSchema = z.object({
  actionId: ActionIdSchema,
  gameId: z.string().min(1),
  x: z.number().int().min(0),
  y: z.number().int().min(0),
});
export type ShotFirePayload = z.infer<typeof ShotFireSchema>;

export const GameJoinSchema = z.object({
  gameId: z.string().min(1),
});

export const CreateGameBodySchema = z.object({
  actionId: ActionIdSchema,
  config: GameConfigSchema,
});
export type CreateGameBody = z.infer<typeof CreateGameBodySchema>;

export const JoinGameBodySchema = z.object({
  actionId: ActionIdSchema,
});

export const NicknameBodySchema = z.object({
  nickname: z.string()
    .min(2).max(20)
    .regex(/^[a-zA-Z0-9_-]+$/, 'Nickname must be alphanumeric with _ or -'),
});
export type NicknameBody = z.infer<typeof NicknameBodySchema>;

// ---------------------------------------------------------------------------
// WS server-push event type annotations (client-facing, not the engine union).
// The full GameEvent reducer union lives in apps/server/src/engine/types.ts.
// These are the types the frontend uses to type-check incoming socket events.
// ---------------------------------------------------------------------------

export type WsTurnPassedPayload = {
  type: 'TURN_PASSED';
  playerId: string;
  reason: 'SHOTS_EXHAUSTED';
};

export type WsServerPushEvent =
  | { type: 'game:state'; data: unknown }
  | { type: 'turn:started'; playerId: string; turnNumber: number; deadlineAt: number }
  | { type: 'turn:timedOut'; playerId: string; turnNumber: number }
  | { type: 'game:ended'; gameId: string; endReason: string; winnerPlayerId: string | null }
  | { type: 'game:opponentDisconnected'; playerId: string; gracePeriodMs: number; willEndAt: number }
  | { type: 'game:opponentReconnected'; playerId: string }
  | { type: 'notice:gameAbandoned'; gameId: string; reason: 'ABANDONED_WAITING' }
  | { type: 'lobby:gameCreated'; game: unknown }
  | { type: 'lobby:gameRemoved'; gameId: string; reason: string }
  | { type: 'lobby:gameUpdated'; gameId: string; patch: unknown }
  | { type: 'server:hello'; protocolVersion: number; serverTimeMs: number; playerId: string };
