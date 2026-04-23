import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { TurnTimer } from '../../../src/runtime/TurnTimer';

describe('TurnTimer', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it('calls onExpire after deadline', () => {
    const onExpire = vi.fn();
    const timer = new TurnTimer(onExpire);
    const deadline = Date.now() + 1000;
    timer.arm(deadline);
    vi.advanceTimersByTime(1001);
    expect(onExpire).toHaveBeenCalledOnce();
  });

  it('cancel prevents onExpire from firing', () => {
    const onExpire = vi.fn();
    const timer = new TurnTimer(onExpire);
    timer.arm(Date.now() + 500);
    timer.cancel();
    vi.advanceTimersByTime(600);
    expect(onExpire).not.toHaveBeenCalled();
  });
});
