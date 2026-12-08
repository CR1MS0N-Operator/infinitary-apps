import { describe, expect, it } from "vitest";
import type { SessionSpec } from "../session/session";
import { antigravitySeatDeps } from "./session";

/**
 * INA2-118's finding: a branch on the Antigravity backend shared the lead's
 * seat folder, which the factory was built with, so purging either seat
 * deleted the other's program record. The spec now names the seat's own
 * folder, and this is the decision that reads it.
 */
describe("antigravitySeatDeps", () => {
  const deps = { clientVersion: "1.0.0", seatHome: "/data/firstmate/antigravity" };
  const spec = (seatHome?: string) => ({ seatHome }) as unknown as SessionSpec;

  it("runs a seat in the folder its own spec names, never the factory's", () => {
    expect(antigravitySeatDeps(spec("/data/firstmates/2/antigravity"), deps)).toEqual({
      ...deps,
      seatHome: "/data/firstmates/2/antigravity",
    });
  });

  it("leaves a session that names no seat folder on the factory's, which is the lead's", () => {
    expect(antigravitySeatDeps(spec(), deps)).toBe(deps);
  });
});
