import { describe, expect, it, vi } from "vitest";
import { fakeCrewmate, fakeCrewTimersEachTest, setup } from "../../../tests/helpers/crewHarness";

/**
 * Intent: with a second first mate open, the app's hook calls reach every live
 * seat and never a dropped one (the INA2-135 finding: the hooks object belonged
 * to whichever seat started last). These are the real supervisor and its host
 * ops; only the seats' hook bodies are stand-ins.
 */
fakeCrewTimersEachTest();

function seats() {
  const h = setup(fakeCrewmate());
  const leadRetry = vi.fn();
  const branchRetry = vi.fn();
  const leadMove = vi.fn();
  const branchMove = vi.fn();
  h.supervisor.setFirstmateHooks({
    notifyOp: vi.fn(),
    retryConverse: leadRetry,
    moveFlagship: leadMove,
  });
  h.supervisor.setFirstmateHooks(
    { notifyOp: vi.fn(), retryConverse: branchRetry, moveFlagship: branchMove },
    "2",
  );
  return { h, leadRetry, branchRetry, leadMove, branchMove };
}

describe("the first mate's hooks with a branch open", () => {
  it("pokes and retries every live seat, and none after it is dropped", () => {
    const { h, leadRetry, branchRetry } = seats();
    h.supervisor.hostOps.runHostOp({ kind: "host", op: "retry-firstmate" });
    expect(leadRetry).toHaveBeenCalledTimes(1);
    expect(branchRetry).toHaveBeenCalledTimes(1);

    h.supervisor.dropFirstmateHooks("2");
    leadRetry.mockClear();
    branchRetry.mockClear();
    h.supervisor.hostOps.runHostOp({ kind: "host", op: "retry-firstmate" });
    expect(leadRetry).toHaveBeenCalledTimes(1);
    expect(branchRetry).not.toHaveBeenCalled();
  });

  it("runs a single app-wide move on the lead only", () => {
    const { h, leadMove, branchMove } = seats();
    h.supervisor.hostOps.runHostOp({ kind: "host", op: "move-flagship", arg: "provider-x" });
    expect(leadMove).toHaveBeenCalledWith("provider-x");
    expect(branchMove).not.toHaveBeenCalled();
  });
});
