import { readCatalog } from "@shared/reads";
import {
  computerSystemStatsSchema,
  resourceOrders,
  SYSTEM_STATS_ORDER,
  SYSTEM_STATS_REFRESH_MS,
  systemStatsProcessSchema,
  systemStatsReadingSchema,
} from "@shared/resources";
import { describe, expect, it, vi } from "vitest";
import { ComputerSystemStatsFeed } from "./computerSystemStats";

const sampled = {
  status: "sampled" as const,
  loadAverage: 1.5,
  processCount: 412,
  topProcesses: [
    { name: "Infinitary", threadCount: 21, cpuCores: 0.5, residentBytes: 250_000_000 },
  ],
  temperature: { status: "celsius" as const, celsius: 47.5 },
};

// SCR-474 piece 1: the contract the System stats panel reads, before any sampler.
describe("the system-stats contract", () => {
  it("accepts a sampled reading and an explicit unavailable temperature", () => {
    expect(systemStatsReadingSchema.safeParse(sampled).success).toBe(true);
    // A computer that reports no load average, such as Windows, omits it: unknown, never 0.
    const { loadAverage: _loadAverage, ...withoutLoad } = sampled;
    expect(systemStatsReadingSchema.safeParse(withoutLoad).success).toBe(true);
    expect(
      systemStatsReadingSchema.safeParse({
        ...sampled,
        temperature: { status: "unavailable" },
      }).success,
    ).toBe(true);
    expect(
      systemStatsReadingSchema.safeParse({ status: "unknown", reason: "unsupported" }).success,
    ).toBe(true);
    expect(
      computerSystemStatsSchema.safeParse({
        computers: [
          { computerId: null, label: "This Mac", reading: sampled },
          {
            computerId: "mac-mini",
            label: "Mac mini",
            reading: { status: "unknown", reason: "out-of-reach" },
          },
        ],
      }).success,
    ).toBe(true);
  });

  // The privacy boundary the panel's spec sets: arguments, environment,
  // paths and usernames never cross, so a row carrying one is not a row.
  it("refuses a process row carrying arguments, environment, a path or a username", () => {
    for (const extra of [
      { arguments: ["--flag"] },
      { args: ["-x"] },
      { environment: { HOME: "/" } },
      { path: "/usr/bin/x" },
      { username: "someone" },
    ]) {
      expect(
        systemStatsProcessSchema.safeParse({
          name: "x",
          threadCount: 1,
          residentBytes: 1,
          ...extra,
        }).success,
        JSON.stringify(extra),
      ).toBe(false);
    }
    // And the shape holds only what a panel reads: name, threads, cores, memory.
    expect(Object.keys(systemStatsProcessSchema.shape).sort()).toEqual([
      "cpuCores",
      "name",
      "residentBytes",
      "threadCount",
    ]);
  });

  it("bounds the top-process list at 50", () => {
    const rows = Array.from({ length: 51 }, (_, i) => ({
      name: `p${i}`,
      threadCount: 1,
      residentBytes: 1,
    }));
    expect(systemStatsReadingSchema.safeParse({ ...sampled, topProcesses: rows }).success).toBe(
      false,
    );
    expect(
      systemStatsReadingSchema.safeParse({ ...sampled, topProcesses: rows.slice(0, 50) }).success,
    ).toBe(true);
  });

  it("declares the work order as an empty-args read answering the reading schema", () => {
    const order = resourceOrders[SYSTEM_STATS_ORDER];
    expect(order.effect).toBe("read");
    expect(order.request.safeParse([]).success).toBe(true);
    expect(order.response.safeParse(sampled).success).toBe(true);
  });

  it("registers the catalog read on the fleet cadence, demand-leased to a value push", () => {
    const entry = readCatalog["computers.systemStats"];
    expect(entry.channel).toBe("inf:computers:system-stats");
    expect(entry.invalidate.valueFromPush).toBe("inf:computers:system-stats");
    expect(entry.invalidate.pollMs).toBe(5_000);
    expect(entry.toRequest({}, {} as never)).toEqual([]);
  });
});

describe("the system-stats feed", () => {
  function rig(overrides: {
    workAnswers?: Record<string, unknown>;
    workVersion?: string[];
    outOfReach?: string[];
    local?: () => Promise<never>;
  }) {
    const sent: unknown[] = [];
    const asked: string[] = [];
    const feed = new ComputerSystemStatsFeed({
      computers: () => [
        { computerId: null, label: "This Mac" },
        { computerId: "mac-mini", label: "Mac mini" },
      ],
      ...(overrides.local ? { local: overrides.local } : {}),
      work: {
        ask: async (deviceId: string, order: string) => {
          asked.push(`${deviceId}:${order}`);
          const answer = overrides.workAnswers?.[deviceId];
          if (answer === undefined) throw new Error("no answer");
          return answer;
        },
        version: () => ({ changes: overrides.workVersion ?? ["computer-system-stats"] }),
        inReach: (deviceId: string) => !(overrides.outOfReach ?? []).includes(deviceId),
        onWorkDevice: () => () => {},
      } as never,
      emit: (view) => sent.push(view),
    });
    return { feed, sent, asked };
  }

  it("never samples on its own: a read starts demand, which lapses without renewal", async () => {
    vi.useFakeTimers();
    const { feed, asked } = rig({ workAnswers: { "mac-mini": sampled } });
    try {
      const first = feed.snapshot();
      expect(first.computers[1]?.reading).toEqual({ status: "unknown", reason: "unavailable" });
      await vi.advanceTimersByTimeAsync(SYSTEM_STATS_REFRESH_MS * 3);
      expect(asked).toHaveLength(0);

      feed.read();
      await vi.advanceTimersByTimeAsync(0);
      expect(asked).toEqual([`mac-mini:${SYSTEM_STATS_ORDER}`]);
      await vi.advanceTimersByTimeAsync(SYSTEM_STATS_REFRESH_MS);
      const second = feed.snapshot();
      expect(second.computers[1]?.reading).toMatchObject({ status: "sampled", loadAverage: 1.5 });

      // Fifteen seconds without a read ends the lease: the asking stops.
      const count = asked.length;
      await vi.advanceTimersByTimeAsync(SYSTEM_STATS_REFRESH_MS * 5);
      const atLease = asked.length;
      await vi.advanceTimersByTimeAsync(SYSTEM_STATS_REFRESH_MS * 3);
      expect(asked.length).toBeLessThanOrEqual(atLease);
      expect(asked.length).toBeGreaterThan(count - 1);
    } finally {
      feed.dispose();
      vi.useRealTimers();
    }
  });

  it("reads the home unavailable until a sampler is wired, and never asks an older computer", async () => {
    vi.useFakeTimers();
    const { feed, asked, sent } = rig({ workAnswers: { "mac-mini": sampled }, workVersion: [] });
    try {
      feed.read();
      await vi.advanceTimersByTimeAsync(SYSTEM_STATS_REFRESH_MS);
      expect(asked).toHaveLength(0);
      const view = feed.snapshot();
      expect(view.computers[0]?.reading).toEqual({ status: "unknown", reason: "unavailable" });
      expect(view.computers[1]?.reading).toEqual({ status: "unknown", reason: "unsupported" });
    } finally {
      feed.dispose();
      vi.useRealTimers();
    }
    expect(sent.length).toBeGreaterThan(0);
  });

  // The sibling rule `ComputerResources.unavailable()` reads: a connection that
  // is down says out-of-reach, never unsupported, which means an old build.
  it("reads an unreachable computer out-of-reach rather than unsupported", async () => {
    vi.useFakeTimers();
    const { feed, asked } = rig({ workAnswers: { "mac-mini": sampled }, outOfReach: ["mac-mini"] });
    try {
      feed.read();
      await vi.advanceTimersByTimeAsync(SYSTEM_STATS_REFRESH_MS);
      expect(asked).toHaveLength(0);
      expect(feed.snapshot().computers[1]?.reading).toEqual({
        status: "unknown",
        reason: "out-of-reach",
      });
    } finally {
      feed.dispose();
      vi.useRealTimers();
    }
  });

  it("answers a local sampler when one is wired", async () => {
    vi.useFakeTimers();
    const { feed } = rig({
      workAnswers: { "mac-mini": sampled },
      local: async () => sampled as never,
    });
    try {
      feed.read();
      await vi.advanceTimersByTimeAsync(SYSTEM_STATS_REFRESH_MS);
      expect(feed.snapshot().computers[0]?.reading).toMatchObject({ status: "sampled" });
    } finally {
      feed.dispose();
      vi.useRealTimers();
    }
  });

  it("refuses an out-of-shape answer rather than publishing it", async () => {
    vi.useFakeTimers();
    const poisoned = {
      ...sampled,
      topProcesses: [{ name: "x", threadCount: 1, residentBytes: 1, username: "root" }],
    };
    const { feed } = rig({ workAnswers: { "mac-mini": poisoned } });
    try {
      feed.read();
      await vi.advanceTimersByTimeAsync(SYSTEM_STATS_REFRESH_MS);
      expect(feed.snapshot().computers[1]?.reading.status).toBe("unknown");
    } finally {
      feed.dispose();
      vi.useRealTimers();
    }
  });
});
