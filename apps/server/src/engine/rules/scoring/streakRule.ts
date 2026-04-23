import type { ScoringContext } from './index';
export function streakRule(ctx: ScoringContext): number {
  if ((ctx.outcome === 'HIT' || ctx.outcome === 'SUNK') && ctx.streakAfter >= 2) {
    return 5 * (ctx.streakAfter - 1);
  }
  return 0;
}
