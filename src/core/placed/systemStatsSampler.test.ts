import { describe, expect, it, vi } from "vitest";
import type { ProcessReading } from "./processResources";
import { SystemStatsSampler } from "./systemStatsSampler";

function row(
  pid: number,
  cpuMs: number,
  residentBytes = 1024,
  fields: Partial<ProcessReading> = {},
): ProcessReading {
  return {
    pid,
    parent: 0,
    group: pid,
    started: `start:${pid}`,
    cpuMs,
    residentBytes,
    name: `program-${pid}`,
    threads: 1,
    ...fields,
  };
}

describe("the system stats sampler", () => {
  it("turns cumulative processor time into a share of the elapsed window, never a lifetime average", async () => {
    const tables = [
      [row(1, 1_000), row(2, 500)],
      [row(1, 1_500), row(2, 500)],
      // Too long after the last read: its delta would read as current use.
      [row(1, 3_500), row(2, 500)],
    ];
    let at = 0;
    const sampler = new SystemStatsSampler({
      processes: async () => tables.shift() ?? null,
      now: () => at,
      loadAverage: () => 1.5,
      temperature: async () => ({ status: "unavailable" }),
    });

    const first = await sampler.read();
    expect(first.status).toBe("sampled");
    if (first.status !== "sampled") throw new Error("Expected a reading");
    expect(first.topProcesses.map((process) => process.cpuCores)).toEqual([undefined, undefined]);

    at = 1_000;
    const second = await sampler.read();
    if (second.status !== "sampled") throw new Error("Expected a reading");
    expect(second.topProcesses[0]).toMatchObject({ name: "program-1", cpuCores: 0.5 });
    expect(second.topProcesses[1]?.cpuCores).toBe(0);

    at = 12_000;
    const stale = await sampler.read();
    if (stale.status !== "sampled") throw new Error("Expected a reading");
    expect(stale.topProcesses[0]?.cpuCores).toBeUndefined();
  });

  it("keeps the hottest bounded rows, filling a Mac's missing name and thread count by number", async () => {
    const rows = Array.from({ length: 60 }, (_, index) =>
      row(index + 1, index, index, { name: undefined, threads: undefined }),
    );
    const metadata = vi.fn(async (pids: readonly number[]) => {
      expect(pids).toHaveLength(50);
      return new Map(pids.map((pid) => [pid, { name: `ps-${pid}`, threads: pid % 7 }] as const));
    });
    const sampler = new SystemStatsSampler({
      processes: async () => rows,
      metadata,
      loadAverage: () => 2,
      temperature: async () => ({ status: "unavailable" }),
    });
    const reading = await sampler.read();
    if (reading.status !== "sampled") throw new Error("Expected a reading");
    expect(reading.processCount).toBe(60);
    expect(reading.topProcesses).toHaveLength(50);
    expect(reading.topProcesses[0]).toMatchObject({ name: "ps-60", threadCount: 60 % 7 });
    expect(metadata).toHaveBeenCalledTimes(1);
  });

  it("leaves out a row neither the table nor ps names, rather than inventing a count", async () => {
    const sampler = new SystemStatsSampler({
      processes: async () => [row(7, 10, 10, { name: undefined, threads: undefined })],
      metadata: async () => new Map(),
      loadAverage: () => 0,
      temperature: async () => ({ status: "unavailable" }),
    });
    const reading = await sampler.read();
    if (reading.status !== "sampled") throw new Error("Expected a reading");
    expect(reading.topProcesses).toEqual([]);
  });

  it("answers unknown for a failed table, and keeps a best-effort temperature", async () => {
    const failed = new SystemStatsSampler({
      processes: async () => null,
      loadAverage: () => 0,
    });
    expect(await failed.read()).toEqual({ status: "unknown", reason: "unavailable" });

    const warm = new SystemStatsSampler({
      processes: async () => [row(1, 0)],
      loadAverage: () => Number.NaN,
      temperature: async () => ({ status: "celsius", celsius: 51.5 }),
    });
    expect(await warm.read()).toEqual({
      status: "sampled",
      processCount: 1,
      topProcesses: [expect.objectContaining({ name: "program-1" })],
      temperature: { status: "celsius", celsius: 51.5 },
    });

    const broken = new SystemStatsSampler({
      processes: async () => [row(1, 0)],
      loadAverage: () => 0,
      temperature: async () => {
        throw new Error("no sensor");
      },
    });
    expect(await broken.read()).toMatchObject({ temperature: { status: "unavailable" } });
  });

  it("leaves the load average out on Windows instead of showing a real-looking 0", async () => {
    const sampler = new SystemStatsSampler({
      processes: async () => [row(1, 0)],
      loadAverage: () => 1.5,
      platform: "win32",
      temperature: async () => ({ status: "unavailable" }),
    });
    const reading = await sampler.read();
    expect(reading).toEqual({
      status: "sampled",
      processCount: 1,
      topProcesses: [expect.objectContaining({ name: "program-1" })],
      temperature: { status: "unavailable" },
    });
  });

  it("shares one read between simultaneous readers", async () => {
    const processes = vi.fn(async () => [row(1, 0)]);
    const sampler = new SystemStatsSampler({ processes, loadAverage: () => 0 });
    await Promise.all([sampler.read(), sampler.read(), sampler.read()]);
    expect(processes).toHaveBeenCalledTimes(1);
  });
});
