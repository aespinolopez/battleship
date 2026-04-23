import type { ScoringContext } from './index';
export function hitRule(ctx: ScoringContext): number {
  return ctx.outcome === 'HIT' || ctx.outcome === 'SUNK' ? 10 : 0;
}
