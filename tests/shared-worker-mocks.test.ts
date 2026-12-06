/**
 * A worker that runs many unit files (`isolate: false`) keeps no mock a test no longer reaches
 * (`patches/@vitest__spy@4.1.12.patch`; docs/test-cohorts.md). Unpatched, Vitest's registry kept
 * every mock the worker made, with everything its implementation and recorded calls reach: the
 * frame refusal cases left about 3.7 GB of their relayed orders behind for every later file.
 */

import { setFlagsFromString } from "node:v8";
import { runInNewContext } from "node:vm";
import { describe, expect, it, vi } from "vitest";

setFlagsFromString("--expose-gc");
const collect = runInNewContext("gc") as () => void;

/**
 * Makes a mock whose implementation returns `order` and calls it with `order`, then lets go of
 * both, answering only a weak hold on `order`. Kept out of the test's own function, so no
 * variable of that function's scope reaches them.
 */
function relayThroughDroppedMock(): WeakRef<{ text: string }> {
  const order = { text: `Big message. ${"a".repeat(64 * 1024)}` };
  const relay = vi.fn((_sent: { text: string }) => order);
  relay(order);
  return new WeakRef(order);
}

describe("a shared worker's mocks", () => {
  it("frees what a mock no test reaches held, and still clears every mock a test can call", async () => {
    const kept = vi.fn();
    kept("Any news?");
    const order = relayThroughDroppedMock();
    // A weak hold made in this turn keeps its object until the turn ends.
    await new Promise((resolve) => setImmediate(resolve));
    collect();

    expect(order.deref()).toBeUndefined();
    vi.clearAllMocks();
    expect(kept.mock.calls).toEqual([]);
  });
});
