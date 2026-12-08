import { describe, expect, it } from "vitest";
import { harnessForSpawn } from "./spawnHarness";

describe("harnessForSpawn", () => {
  it("gives premium and high slots the lean Freehand harness", () => {
    expect(harnessForSpawn(["premium"], "pi")).toBe("freehand");
    expect(harnessForSpawn(["high"], "pi")).toBe("freehand");
    expect(harnessForSpawn(["medium", "high"], "pi")).toBe("freehand");
  });

  it("keeps Pi's full scaffolding for medium and low slots", () => {
    expect(harnessForSpawn(["medium"], "pi")).toBe("pi");
    expect(harnessForSpawn(["low"], "pi")).toBe("pi");
    expect(harnessForSpawn(["premium", "low"], "pi")).toBe("freehand");
  });

  it("falls back to Pi when a model has no known slot", () => {
    expect(harnessForSpawn(undefined, "pi")).toBe("pi");
    expect(harnessForSpawn([], "pi")).toBe("pi");
  });

  it("leaves another backend's own harness alone", () => {
    expect(harnessForSpawn(["premium"], "claude")).toBe("claude");
    expect(harnessForSpawn(["low"], "antigravity")).toBe("antigravity");
  });
});
