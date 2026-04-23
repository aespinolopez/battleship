import { describe, it, expect, vi } from 'vitest';
import { InProcessEventBus } from '../../../src/runtime/EventBus';

describe('InProcessEventBus', () => {
  it('delivers published payload to subscriber', () => {
    const bus = new InProcessEventBus();
    const fn = vi.fn();
    bus.subscribe('test.topic', fn);
    bus.publish('test.topic', { x: 1 });
    expect(fn).toHaveBeenCalledWith({ x: 1 });
  });

  it('unsubscribe stops delivery', () => {
    const bus = new InProcessEventBus();
    const fn = vi.fn();
    const unsub = bus.subscribe('t', fn);
    unsub();
    bus.publish('t', {});
    expect(fn).not.toHaveBeenCalled();
  });

  it('multiple subscribers on same topic all receive', () => {
    const bus = new InProcessEventBus();
    const a = vi.fn();
    const b = vi.fn();
    bus.subscribe('x', a);
    bus.subscribe('x', b);
    bus.publish('x', 42);
    expect(a).toHaveBeenCalledWith(42);
    expect(b).toHaveBeenCalledWith(42);
  });
});
