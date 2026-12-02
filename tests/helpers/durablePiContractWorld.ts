import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { createDurablePiSessionFactory } from "../../src/core/pi/durablePiSession";
import type { ModelRuntime } from "../../src/core/pi/types";
import { BoundsWatcher } from "../../src/core/session/bounds";
import type { SessionSpec } from "../../src/core/session/session";
import type { StubApi } from "./anthropicDialect";
import { manualClock } from "./manualClock";
import { scratchDir } from "./scratchDirs";
import { type ContractWorld, servedByStub, stubReply } from "./sessionContract";

/**
 * The pi-durable prototype's world for the session contract
 * (`tests/helpers/sessionContract.ts`): the durable factory opened the way
 * its tests open it, on the same local stub API in the Anthropic dialect
 * the stock Pi harness answers with. The prototype serves rolling sessions
 * only, so the world is shared by the rolling cases of the prototype's own
 * suite (`src/core/pi/durablePiSession.test.ts`) rather than the full
 * contract suite, which the stock backend continues to hold.
 */
export async function durablePiContractWorld(
  api: StubApi,
  runtime: ModelRuntime,
): Promise<ContractWorld> {
  const root = scratchDir("infinitary-durable-pi-contract-");
  const homeDir = join(root, "home");
  mkdirSync(homeDir, { recursive: true });
  const sessionsDir = join(root, "sessions");
  const first = api.requests.length;
  const clock = manualClock();
  return {
    factory: new BoundsWatcher(clock).factory(
      createDurablePiSessionFactory({ agentDir: join(root, "pi-agent") }),
    ),
    advance: clock.advance,
    binding: { backend: "pi", runtime },
    foreignBinding: { backend: "claude", accountId: "acct_claude" },
    model: { provider: "fm-contract", id: "stub-1" },
    homeDir,
    paths: {
      firstmateHomeDir: homeDir,
      firstmateSessionsDir: sessionsDir,
      firstmateClaudeDir: join(root, "claude"),
    },
    answer: (reply) => api.answer(stubReply(reply)),
    reached: async () => {
      if (api.requests.length === first) await api.nextRequest();
    },
    // pi-durable admits a steer durably the moment submit() resolves, so it
    // is held as soon as the call returns.
    holds: async () => {},
    served: () => api.requests.slice(first).map(servedByStub),
    records: () => [join(root, "sessions")],
    // The prototype stamps no contract entries yet.
    stamps: async () => [],
    released: () => api.openRequests() === 0,
  };
}

/** A rolling spec on a durable world, minimal as the prototype serves it. */
export function durableRollingSpec(world: ContractWorld, spec: SessionSpec): SessionSpec {
  void world;
  return spec;
}
