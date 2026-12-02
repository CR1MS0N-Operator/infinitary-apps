import { join } from "node:path";
import { FORMAL_VERIFICATION_STORY_PART } from "@shared/runbooks";
import { describe, expect, it, vi } from "vitest";
import {
  fakeCrewmate,
  fakeCrewTimersEachTest,
  intentOf,
  reboot,
  setup,
  tick,
} from "../../../tests/helpers/crewHarness";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { PI_CONTROL_PROFILE } from "../pi/controlProfile";
import type { CrewMachines } from "../placed/crewMachines";
import { Runbooks } from "../runbooks/runbooks";
import { seedProject } from "../workspace/seedProject";

// Intent: INF-8227's approved plan - only a task whose conversation was
// served the formal-verification runbook's crew section has a story without
// the formal verification part refused, so the host records at the
// conversation's opening which story parts its served guidance asks for.

fakeCrewTimersEachTest();

function formalRunbooks(on: boolean) {
  return new Runbooks(join(process.cwd(), "resources/runbooks"), {
    getRunbookStates: () => ({ "formal-verification": on }),
    setRunbookStates: () => {},
  });
}

async function opened(on: boolean) {
  const runbooks = formalRunbooks(on);
  const crewmate = fakeCrewmate();
  const h = setup(crewmate, { runbooks });
  seedProject(h.db, {
    id: "meterlab",
    name: "Meterlab",
    path: scratchDir("inf-served-story-parts-"),
    origin: "https://github.com/octo/meterlab.git",
    delivery: "queue-pr",
  });
  const { taskId } = await h.supervisor.intake.commission({
    title: "Load saved readings whole",
    intent: intentOf("a saved meter reading loses its unit"),
    repoId: "meterlab",
    shape: { kind: "fix" },
  });
  await vi.waitFor(() => expect(crewmate.promptCalls).toHaveLength(1));
  return { h, crewmate, taskId, served: () => h.tasks.get(taskId)?.delivery?.servedStoryParts };
}

async function served(on: boolean) {
  return (await opened(on)).served();
}

/**
 * The task's conversation reopened on another computer, whose app does or
 * does not list the formal verification part: one that does not cannot
 * send the field from its prepare_change, so it is never asked for it.
 */
async function reopenedElsewhere(listsPart: boolean) {
  const first = await opened(true);
  first.crewmate.finishPrompt();
  await tick();
  await first.h.supervisor.disposeAll();
  first.h.tasks.placement.setDevice(first.taskId, "mac-mini");
  const boot = fakeCrewmate();
  const factory = {
    backend: "pi" as const,
    controlProfile: PI_CONTROL_PROFILE,
    open: async () => boot,
  };
  const machines = {
    computers: () => [],
    folders: () => ({ work: "/Users/kun/work/wt", sessions: "/Users/kun/work/sessions" }),
    factories: () => ({ pi: factory, claude: { ...factory, backend: "claude" as const } }),
    ready: () => true,
    nameOf: () => "Mac mini",
    placeOf: () => ({ where: "on Mac mini", name: "Mac mini" }),
    served: async () => ({ accounts: new Map() }),
    servingAccount: () => undefined,
    accountOf: () => undefined,
    cutOffOf: () => undefined,
    knows: () => false,
    listsChange: (_machine: string, change: string) =>
      listsPart && change === "formal-verification-part",
  } as unknown as CrewMachines;
  const fresh = reboot(
    first.h,
    vi.fn(async () => boot),
    {
      machines,
      runbooks: formalRunbooks(true),
    },
  );
  await fresh.steer.steerCrewmate(first.taskId, "carry on");
  await vi.waitFor(() => expect(boot.promptCalls.length).toBeGreaterThan(0));
  const parts = first.served();
  await fresh.disposeAll();
  return parts;
}

describe("the story parts a crewmate's conversation was told to give", () => {
  it("records the formal verification part when the runbook's crew section is served", async () => {
    expect(await served(true)).toEqual([FORMAL_VERIFICATION_STORY_PART]);
  });

  it("records none while the runbook is off", async () => {
    expect(await served(false)).toBeUndefined();
  });

  it("records none for a conversation on a computer whose app cannot give the part", async () => {
    expect(await reopenedElsewhere(false)).toEqual([]);
    expect(await reopenedElsewhere(true)).toEqual([FORMAL_VERIFICATION_STORY_PART]);
  });
});
