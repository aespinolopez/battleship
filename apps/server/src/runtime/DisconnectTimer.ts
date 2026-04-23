export class DisconnectTimer {
  private handle: ReturnType<typeof setTimeout> | null = null;

  constructor(private readonly onExpire: (playerId: string) => void) {}

  arm(playerId: string, deadlineAt: number): void {
    this.cancel();
    const delay = Math.max(0, deadlineAt - Date.now());
    this.handle = setTimeout(() => { this.handle = null; this.onExpire(playerId); }, delay);
  }

  cancel(): void {
    if (this.handle !== null) { clearTimeout(this.handle); this.handle = null; }
  }
}
