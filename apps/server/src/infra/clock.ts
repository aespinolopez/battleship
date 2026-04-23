export interface Clock {
  now(): number; // epoch ms
}

export const SystemClock: Clock = { now: () => Date.now() };

export class FrozenClock implements Clock {
  constructor(private _now: number) {}
  now(): number { return this._now; }
  advance(ms: number): void { this._now += ms; }
}
