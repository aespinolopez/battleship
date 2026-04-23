export type ErrorCode =
  | 'VALIDATION_ERROR' | 'NICKNAME_TAKEN' | 'NICKNAME_INVALID'
  | 'SESSION_REQUIRED' | 'CSRF_INVALID'
  | 'NOT_PLAYER_IN_GAME' | 'NOT_GAME_HOST' | 'WRONG_PHASE'
  | 'NOT_YOUR_TURN' | 'CELL_ALREADY_FIRED' | 'OUT_OF_SHOTS'
  | 'GAME_FULL' | 'GAME_NOT_FOUND' | 'CANNOT_JOIN_OWN_GAME'
  | 'ALREADY_IN_GAME' | 'FLEET_TOO_LARGE' | 'SHOTS_BELOW_MIN'
  | 'CONFIG_INVALID' | 'PLACEMENT_INVALID' | 'GAME_PAUSED'
  | 'RATE_LIMITED' | 'INTERNAL';

export class AppError extends Error {
  constructor(
    public readonly code: ErrorCode,
    message: string,
    public readonly httpStatus: number,
    public readonly details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'AppError';
  }
}

export function appErr(
  code: ErrorCode,
  message: string,
  httpStatus = 400,
  details?: Record<string, unknown>,
): AppError {
  return new AppError(code, message, httpStatus, details);
}
