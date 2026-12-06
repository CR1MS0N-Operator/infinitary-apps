import { describe, expect, it } from "vitest";
import { StartTimings } from "./startTimings";

// INF-9443 / INF-9464: write each core start step's duration to run.log
// via `[start] <step>: <ms> ms` and `[start] total: <ms> ms`.

describe("StartTimings", () => {
  it("logs each step duration and total elapsed time in milliseconds", () => {
    const ticks = [100, 114.6, 150.2, 225.4];
    let index = 0;
    const lines: string[] = [];
    const timings = new StartTimings(
      (line) => lines.push(line),
      () => ticks[index++] ?? 225.4,
    );

    expect(Math.round(timings.mark("saved-data check"))).toBe(15);
    expect(Math.round(timings.mark("database open"))).toBe(36);
    expect(Math.round(timings.finish())).toBe(125);

    expect(lines).toEqual([
      "[start] saved-data check: 15 ms",
      "[start] database open: 36 ms",
      "[start] total: 125 ms",
    ]);
  });

  it("clamps backwards clock readings to 0 ms", () => {
    const ticks = [500, 490, 480];
    let index = 0;
    const lines: string[] = [];
    const timings = new StartTimings(
      (line) => lines.push(line),
      () => ticks[index++] ?? 480,
    );

    expect(timings.mark("shell path")).toBe(0);
    expect(timings.finish()).toBe(0);
    expect(lines).toEqual(["[start] shell path: 0 ms", "[start] total: 0 ms"]);
  });
});
