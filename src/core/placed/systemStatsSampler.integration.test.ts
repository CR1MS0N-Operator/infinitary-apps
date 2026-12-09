import { describe, expect, it, vi } from "vitest";
import { readTemperature, SystemStatsSampler } from "./systemStatsSampler";

// Measured live case: two process-table reads of this computer; a 5 s budget
// covers a loaded table several times over.
vi.setConfig({ testTimeout: 5_000 });

describe("the system stats sampler on this computer", () => {
  it("reads the real process table twice and gives its rows a processor share", async () => {
    const sampler = new SystemStatsSampler();
    const first = await sampler.read();
    expect(first.status).toBe("sampled");
    if (first.status !== "sampled") return;
    expect(first.processCount).toBeGreaterThan(0);
    expect(first.topProcesses.length).toBeLessThanOrEqual(50);
    for (const process of first.topProcesses) {
      expect(process.name.length).toBeGreaterThan(0);
      expect(process.threadCount).toBeGreaterThan(0);
      expect(process.residentBytes).toBeGreaterThanOrEqual(0);
    }

    const second = await sampler.read();
    if (second.status !== "sampled") throw new Error("Expected a second reading");
    expect(second.processCount).toBeGreaterThan(0);
    // Every process in both tables has a cumulative time to subtract, even if it
    // used no processor in between, so at least one row carries a share.
    expect(second.topProcesses.some((process) => process.cpuCores !== undefined)).toBe(true);
  });

  it("reads a temperature or says plainly that this computer lists none", async () => {
    const temperature = await readTemperature();
    expect(["celsius", "unavailable"]).toContain(temperature.status);
    if (temperature.status === "celsius") {
      expect(temperature.celsius).toBeGreaterThan(-40);
      expect(temperature.celsius).toBeLessThan(150);
    }
  });
});
