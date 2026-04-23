export type Unsubscribe = () => void;

export interface EventBus {
  publish(topic: string, payload: unknown): void;
  subscribe(topic: string, fn: (payload: unknown) => void): Unsubscribe;
}

export class InProcessEventBus implements EventBus {
  private readonly subs = new Map<string, Set<(p: unknown) => void>>();

  publish(topic: string, payload: unknown): void {
    const set = this.subs.get(topic);
    if (!set) return;
    for (const fn of set) {
      try {
        fn(payload);
      } catch {
        /* subscriber errors do not block other subscribers */
      }
    }
  }

  subscribe(topic: string, fn: (p: unknown) => void): Unsubscribe {
    if (!this.subs.has(topic)) this.subs.set(topic, new Set());
    this.subs.get(topic)!.add(fn);
    return () => this.subs.get(topic)?.delete(fn);
  }
}
