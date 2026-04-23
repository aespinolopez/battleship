export const ERROR_CODES = [
  'VALIDATION_ERROR',
  'NICKNAME_TAKEN',
  'NICKNAME_INVALID',
  'SESSION_REQUIRED',
  'CSRF_INVALID',
  'NOT_PLAYER_IN_GAME',
  'NOT_GAME_HOST',
  'WRONG_PHASE',
  'NOT_YOUR_TURN',
  'CELL_ALREADY_FIRED',
  'OUT_OF_SHOTS',
  'GAME_FULL',
  'GAME_NOT_FOUND',
  'CANNOT_JOIN_OWN_GAME',
  'ALREADY_IN_GAME',
  'FLEET_EMPTY',
  'FLEET_TOO_LARGE',
  'SHOTS_BELOW_MIN',
  'CONFIG_INVALID',
  'PLACEMENT_INVALID',
  'PLACEMENT_IMPOSSIBLE',
  'GAME_PAUSED',
  'RATE_LIMITED',
  'INTERNAL',
] as const;

export type ErrorCode = (typeof ERROR_CODES)[number];

export type ApiError = {
  code: ErrorCode;
  message: string;
  details?: Record<string, unknown>;
};

export type ApiResponse<T> =
  | { ok: true; data: T }
  | { ok: false; error: ApiError };
