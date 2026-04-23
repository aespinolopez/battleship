export class TurnTimer {
  private handle: ReturnType<typeof setTimeout> | null = null;

  constructor(private readonly onExpire: () => void) {}

  arm(deadlineAt: number): void {
    this.cancel();
    const delay = Math.max(0, deadlineAt - Date.now());
    this.handle = setTimeout(() => { this.handle = null; this.onExpire(); }, delay);
  }

  cancel(): void {
    if (this.handle !== null) { clearTimeout(this.handle); this.handle = null; }
  }
}
