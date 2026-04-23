import type { ScoringContext } from './index';
export function sinkRule(ctx: ScoringContext): number {
  return ctx.outcome === 'SUNK' ? 25 : 0;
}
