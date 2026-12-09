import type { PanelSystemStatsProcess } from "@infinitary/contracts";
import { describe, expect, it } from "vitest";
import {
  bytesText,
  cpuCoresText,
  cpuPercent,
  fleetOf,
  loadText,
  pickedComputer,
  temperatureText,
  visibleProcesses,
} from "./rows";

/**
 * The System panel's client-side process list and figures (SCR-474): the
 * top five by the chosen sort, every match while a name filter is typed,
 * and unknown figures shown as unknown, never zero.
 */

function process(overrides: Partial<PanelSystemStatsProcess> = {}): PanelSystemStatsProcess {
  return {
    name: "codex",
    threadCount: 12,
    cpuCores: 0.5,
    residentBytes: 200 * 1024 * 1024,
    ...overrides,
  };
}

const processes: PanelSystemStatsProcess[] = [
  process({ name: "electron", threadCount: 40, cpuCores: 1.2, residentBytes: 900 * 1024 * 1024 }),
  process({ name: "node", threadCount: 8, cpuCores: 0.9, residentBytes: 300 * 1024 * 1024 }),
  process({}),
  process({
    name: "Codex Helper",
    threadCount: 20,
    cpuCores: undefined,
    residentBytes: 500 * 1024 * 1024,
  }),
  process({ name: "zed", threadCount: 33, cpuCores: 0.1, residentBytes: 100 * 1024 * 1024 }),
  process({ name: "sshd", threadCount: 2, cpuCores: 0.01, residentBytes: 10 * 1024 * 1024 }),
  process({ name: "cron", threadCount: 1, cpuCores: 0, residentBytes: 5 * 1024 * 1024 }),
];

describe("the processes the panel shows", () => {
  it("shows the top five by CPU, an unread CPU last and never as a counted sort key", () => {
    const shown = visibleProcesses(processes, "cpu", "");
    expect(shown.map((entry) => entry.name)).toEqual(["electron", "node", "codex", "zed", "sshd"]);
  });

  it("sorts by RAM and by threads", () => {
    expect(visibleProcesses(processes, "ram", "").map((entry) => entry.name)).toEqual([
      "electron",
      "Codex Helper",
      "node",
      "codex",
      "zed",
    ]);
    expect(visibleProcesses(processes, "threads", "").map((entry) => entry.name)).toEqual([
      "electron",
      "zed",
      "Codex Helper",
      "codex",
      "node",
    ]);
  });

  it("shows every name match, case-insensitively, while a filter is typed", () => {
    expect(visibleProcesses(processes, "cpu", "code").map((entry) => entry.name)).toEqual([
      "codex",
      "Codex Helper",
    ]);
    expect(visibleProcesses(processes, "ram", "zzz")).toEqual([]);
  });
});

describe("figures that must never read as zero", () => {
  it("formats CPU busy share, cores and bytes", () => {
    expect(cpuPercent(0.75)).toBe(25);
    expect(cpuCoresText(1.2)).toBe("1.2");
    expect(cpuCoresText(undefined)).toBeNull();
    expect(bytesText(10 * 1024)).toBe("10 KB");
    expect(bytesText(Math.round(8.4 * 1024 ** 3))).toBe("8.4 GB");
  });

  it("reads an absent load and an unavailable temperature as unknown", () => {
    expect(loadText(undefined)).toBeNull();
    expect(loadText(1.5)).toBe("1.50");
    expect(temperatureText({ status: "unavailable" })).toBeNull();
    expect(temperatureText({ status: "celsius", celsius: 61.6 })).toBe("62 °C");
  });
});

describe("which computer the panel shows", () => {
  const fleet = [
    { computerId: null, label: "This Mac" },
    { computerId: "work", label: "Office PC" },
  ];

  it("keeps the picked computer, and falls back to the first when it leaves", () => {
    expect(pickedComputer(fleet, "work")?.label).toBe("Office PC");
    expect(pickedComputer(fleet, null)?.label).toBe("This Mac");
    expect(pickedComputer(fleet, "gone")?.label).toBe("This Mac");
  });

  it("lists each computer once across the two reads, home first", () => {
    const resources = {
      computers: fleet.map((computer) => ({
        ...computer,
        reading: { status: "unknown" as const, reason: "unavailable" as const },
      })),
    };
    const systemStats = {
      computers: fleet.map((computer) => ({
        ...computer,
        reading: { status: "unknown" as const, reason: "unavailable" as const },
      })),
    };
    expect(fleetOf(resources, systemStats)).toEqual(fleet);
    expect(fleetOf(null, null)).toEqual([]);
  });
});
