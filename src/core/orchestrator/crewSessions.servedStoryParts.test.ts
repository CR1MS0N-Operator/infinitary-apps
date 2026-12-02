import { join } from "node:path";
import { FORMAL_VERIFICATION_STORY_PART } from "@shared/runbooks";
import { describe, expect, it, vi } from "vitest";
import {
  fakeCrewmate,
  fakeCrewTimersEachTest,
  intentOf,
  setup,
} from "../../../tests/helpers/crewHarness";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { Runbooks } from "../runbooks/runbooks";
import { seedProject } from "../workspace/seedProject";

// Intent: INF-8227's approved plan - only a task whose conversation was
// served the formal-verification runbook's crew section has a story without
// the formal verification part refused, so the host records at the
// conversation's opening which story parts its served guidance asks for.

fakeCrewTimersEachTest();

async function served(on: boolean) {
  const runbooks = new Runbooks(join(process.cwd(), "resources/runbooks"), {
    getRunbookStates: () => ({ "formal-verification": on }),
    setRunbookStates: () => {},
  });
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
  return h.tasks.get(taskId)?.delivery?.servedStoryParts;
}

describe("the story parts a crewmate's conversation was told to give", () => {
  it("records the formal verification part when the runbook's crew section is served", async () => {
    expect(await served(true)).toEqual([FORMAL_VERIFICATION_STORY_PART]);
  });

  it("records none while the runbook is off", async () => {
    expect(await served(false)).toBeUndefined();
  });
});
