import { performance } from "node:perf_hooks";

/**
 * Records how long each named core start step took and writes one `[start]`
 * line per step (plus total) to stdout / `run.log` (INF-9443, INF-9464).
 */
export class StartTimings {
  private readonly startedAt: number;
  private lastAt: number;

  constructor(
    private readonly log: (line: string) => void = (line) => console.info(line),
    private readonly now: () => number = () => performance.now(),
  ) {
    this.startedAt = this.now();
    this.lastAt = this.startedAt;
  }

  /** Records elapsed time since the previous mark (or start). */
  mark(step: string): number {
    const at = this.now();
    const durationMs = Math.max(0, at - this.lastAt);
    this.lastAt = at;
    this.log(`[start] ${step}: ${Math.round(durationMs)} ms`);
    return durationMs;
  }

  /** Records total elapsed time since `StartTimings` was constructed. */
  finish(): number {
    const durationMs = Math.max(0, this.now() - this.startedAt);
    this.log(`[start] total: ${Math.round(durationMs)} ms`);
    return durationMs;
  }
}
