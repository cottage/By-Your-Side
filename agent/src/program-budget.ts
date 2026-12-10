export const PROGRAM_WAIT_BUDGET_MS = 10 * 60_000;

export class ProgramBudget {
  private readonly activeUntil: number;
  private waited = 0;

  constructor(private readonly now: () => number, activeMs: number, private readonly waitBudgetMs = PROGRAM_WAIT_BUDGET_MS) {
    this.activeUntil = now() + activeMs;
  }

  get deadline(): number { return this.activeUntil + this.waited; }

  expired(): boolean { return this.now() >= this.deadline; }

  waitBudgetUsed(): boolean { return this.waited >= this.waitBudgetMs; }

  creditWait(ms: number): void { this.waited = Math.min(this.waitBudgetMs, this.waited + Math.max(0, ms)); }
}

type TimerState =
  | { phase: "running"; startedAt: number; timer: ReturnType<typeof setTimeout> }
  | { phase: "paused" | "disarmed" | "expired" };

export class PausableAbort {
  private readonly controller = new AbortController();
  private remaining: number;
  private state: TimerState = { phase: "disarmed" };

  constructor(activeMs: number, private readonly reason: Error, private readonly now: () => number = Date.now) {
    this.remaining = Math.max(0, activeMs);
    this.arm();
  }

  get signal(): AbortSignal { return this.controller.signal; }

  private expire(): void {
    this.state = { phase: "expired" };
    this.remaining = 0;
    this.controller.abort(this.reason);
  }

  private arm(): void {
    if (this.remaining <= 0) return this.expire();
    const startedAt = this.now();
    const timer = setTimeout(() => this.expire(), this.remaining);
    this.state = { phase: "running", startedAt, timer };
    timer.unref?.();
  }

  setWaiting(waiting: boolean): void {
    const state = this.state;
    if (state.phase === "expired" || waiting === (state.phase === "paused")) return;
    if (!waiting) return this.arm();
    if (state.phase === "running") {
      this.remaining = Math.max(0, this.remaining - Math.max(0, this.now() - state.startedAt));
      clearTimeout(state.timer);
    }
    this.state = { phase: "paused" };
  }

  dispose(): void {
    if (this.state.phase === "running") {
      clearTimeout(this.state.timer);
      this.state = { phase: "disarmed" };
    }
  }
}
