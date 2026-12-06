import { expect, test } from "vitest";
import { deepestWriters } from "./diskWriters";
import type { ProcessReading } from "./processResources";

/**
 * INF-9163's writer choice, as one rule: for a file several programs hold open
 * to write, the disk pause takes exactly its running writers that started no
 * other running writer of it, directly or through programs they started.
 *
 * Bounded check: every process tree of up to five programs below launchd, with
 * every set of writers and every set of stopped programs, against an answer
 * worked out from each program's whole line of ancestors.
 */
const LAUNCHD = 1;
const BASE = 500;
const MOST = 5;

function* trees(size: number): Generator<number[]> {
  // parents[i] is launchd or one of the programs before it, so every tree is reached once.
  const parents: number[] = [];
  function* grow(at: number): Generator<number[]> {
    if (at === size) {
      yield [...parents];
      return;
    }
    for (let parent = -1; parent < at; parent++) {
      parents[at] = parent;
      yield* grow(at + 1);
    }
  }
  yield* grow(0);
}

const birth = "Fri Dec  4 17:00:00 2026";
function table(parents: readonly number[], stopped: number): ProcessReading[] {
  return [
    { pid: LAUNCHD, parent: 0, group: LAUNCHD, started: birth, residentBytes: 0 },
    ...parents.map((parent, index) => ({
      pid: BASE + index,
      parent: parent < 0 ? LAUNCHD : BASE + parent,
      group: BASE + index,
      started: birth,
      residentBytes: 0,
      stopped: (stopped & (1 << index)) !== 0,
    })),
  ];
}

function ancestors(parents: readonly number[], index: number): Set<number> {
  const above = new Set<number>();
  for (let at = parents[index] ?? -1; at >= 0; at = parents[at] ?? -1) above.add(at);
  return above;
}

test(`the pause takes each running writer that started no other running writer (every tree of up to ${MOST} programs)`, () => {
  let cases = 0;
  for (let size = 1; size <= MOST; size++)
    for (const parents of trees(size))
      for (let writers = 1; writers < 1 << size; writers++)
        for (let stopped = 0; stopped < 1 << size; stopped++) {
          const running = parents
            .map((_, index) => index)
            .filter((index) => writers & (1 << index) && !(stopped & (1 << index)));
          const expected = running
            .filter((index) => !running.some((other) => ancestors(parents, other).has(index)))
            .map((index) => BASE + index);
          const pids = parents.map((_, index) => index).filter((index) => writers & (1 << index));
          expect(
            deepestWriters(
              pids.map((index) => BASE + index),
              table(parents, stopped),
            ),
            `parents ${parents.join(",")}, writers ${writers}, stopped ${stopped}`,
          ).toEqual(expected);
          cases++;
        }
  expect(cases).toBeGreaterThan(100_000);
});

test("a writer missing from the process table refuses the choice", () => {
  // The reported shape: a wrapper's shell, its supervisor, the payload shell and a follower.
  const parents = [-1, 0, 1, 2];
  const rows = table(parents, 0);
  expect(deepestWriters([500, 501, 502, 503], rows)).toEqual([503]);
  expect(deepestWriters([500, 501, 502, 503, 777], rows)).toBeUndefined();
});
