import { expect, test } from "vitest";
import { eligibility } from "./diskBrake";
import type { ProcessReading } from "./processResources";

/**
 * INF-9163's protection, as one rule: a program a model client started is
 * paused like any task program, and the model client itself never is. The app
 * and every program above it are never paused, and below the app only a program
 * at or under a task's root is.
 *
 * Bounded check: every chain of up to four programs below launchd, each one a
 * plain program, a task root, a protected task root (a model client) or the app,
 * with the app at most once, asking about every program in it.
 */
type Role = "plain" | "root" | "protected" | "app";
const ROLES: readonly Role[] = ["plain", "root", "protected", "app"];
const BASE = 700;
const birth = "Fri Dec  4 17:00:00 2026";

function* chains(length: number): Generator<Role[]> {
  if (!length) return yield [];
  for (const head of chains(length - 1)) for (const role of ROLES) yield [...head, role];
}

function rule(chain: readonly Role[], index: number): boolean {
  const app = chain.indexOf("app");
  if (chain[index] === "protected" || (app >= 0 && index <= app)) return false;
  if (app < 0) return true;
  return chain.slice(app + 1, index + 1).some((role) => role === "root" || role === "protected");
}

test("a model client's commands may be paused and the client never (every chain of up to four programs)", () => {
  let cases = 0;
  for (let length = 1; length <= 4; length++)
    for (const chain of chains(length)) {
      if (chain.filter((role) => role === "app").length > 1) continue;
      const rows: ProcessReading[] = [
        { pid: 1, parent: 0, group: 1, started: birth, residentBytes: 0 },
        ...chain.map((_, index) => ({
          pid: BASE + index,
          parent: index ? BASE + index - 1 : 1,
          group: BASE + index,
          started: birth,
          residentBytes: 0,
        })),
      ];
      const pids = (wanted: (role: Role) => boolean) =>
        chain.flatMap((role, index) => (wanted(role) ? [BASE + index] : []));
      const mayPause = eligibility(rows, {
        protectedRoots: new Set(pids((role) => role === "protected")),
        roots: new Map(
          pids((role) => role === "root" || role === "protected").map((pid) => [pid, "task"]),
        ),
        groups: new Map(),
        app: chain.includes("app") ? BASE + chain.indexOf("app") : 99_999,
      });
      for (const index of chain.keys()) {
        expect(mayPause(BASE + index, birth), `${chain.join(" > ")}, program ${index}`).toBe(
          rule(chain, index),
        );
        cases++;
      }
    }
  expect(cases).toBeGreaterThan(500);
});
