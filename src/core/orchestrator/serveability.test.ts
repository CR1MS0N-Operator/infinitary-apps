/**
 * The serveability the crew's holds read (`serveabilityOf`,
 * docs/quota.md "A hold on one model" and "A hold on a rate-limited
 * model"; docs/helper.md "Its own sign-ins"). A task placed on a computer
 * that runs work is served by that computer's own row of its accounts, so a
 * hold that computer sends must reach the ladder: a rate limit there must
 * pause its lane as one on this Mac does, not leave it retrying.
 */

import { describe, expect, it } from "vitest";
import type { CrewMachines } from "../placed/crewMachines";
import { serveabilityOf } from "./crewFacts";
import type { CrewSupervisorOptions } from "./crewSupervisorOptions";

const ACCOUNT = "computer/mac-mini/acct_custom";
const MODEL = "operator-model";

/** Only the two fields `serveabilityOf` reads, shaped as the supervisor passes them. */
function options(machines: Partial<CrewMachines>): CrewSupervisorOptions {
  return { machines: machines as CrewMachines } as CrewSupervisorOptions;
}

describe("the serveability the crew's holds read", () => {
  it("reads a computer's rate-limit hold on a placed model, and never as a credits hold", () => {
    const serveability = serveabilityOf(
      options({
        modelHeldOf: (_account, model) =>
          model === MODEL ? { since: 5_000, resetsAt: 60_000, slowDown: true } : undefined,
      }),
    );
    // The lane waits the provider's own wait, which ends at the row's reset.
    expect(serveability?.slowDownHeld?.(ACCOUNT, MODEL)).toEqual({ since: 5_000, endsAt: 60_000 });
    // A rate limit is not a spent allowance: nothing reads it as one.
    expect(serveability?.modelHeld?.(ACCOUNT, MODEL)).toBeUndefined();
  });

  it("reads a computer's credits hold as a hold for usage credits", () => {
    const serveability = serveabilityOf(
      options({
        modelHeldOf: (_account, model) =>
          model === MODEL ? { since: 5_000, resetsAt: 60_000 } : undefined,
      }),
    );
    expect(serveability?.modelHeld?.(ACCOUNT, MODEL)).toEqual({ since: 5_000, resetsAt: 60_000 });
    // And not as the provider asking to slow down.
    expect(serveability?.slowDownHeld?.(ACCOUNT, MODEL)).toBeUndefined();
  });
});
