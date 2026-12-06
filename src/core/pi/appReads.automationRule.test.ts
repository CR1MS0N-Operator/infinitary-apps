import { AUTOMATION_UNREADABLE, type AutomationList } from "@shared/automation";
import { describe, expect, it } from "vitest";
import { automationRulesOf } from "../automationViews";
import { Scheduler } from "../orchestrator/scheduler";
import { openInMemoryDatabase } from "../storage/db";
import { ScheduleStore } from "../storage/scheduleStore";
import { createAppTools } from "./appTools";

const PROMPT =
  "Start one outside intake round for the project. File each waiting task on request, with its goal naming the reply method in the project's outside intake page, so the thank-you send task drafts its reply from the template.";

function setup() {
  const scheduler = new Scheduler({
    store: new ScheduleStore(openInMemoryDatabase()),
    notify: () => {},
    broadcastEvent: () => {},
  });
  const rule = scheduler.create(
    { kind: "daily", hour: 9, minute: 0, timeZone: "America/Los_Angeles" },
    PROMPT,
    true,
    "Outside intake",
  );
  let list = (): AutomationList => ({ state: "ready", rules: automationRulesOf({ scheduler }) });
  const tool = createAppTools({
    dispatch: ((channel: string) => {
      if (channel !== "inf:automation:list") throw new Error(`Unexpected request ${channel}`);
      return list();
    }) as never,
    actor: () => ({ kind: "firstmate", wake: "captain" }),
  }).find((candidate) => candidate.name === "app_state");
  if (!tool) throw new Error("Missing app_state");
  const read = async (args: unknown) =>
    (await tool.run({ read: "automation.rule", args })).text as string;
  const unreadable = () => {
    const last = list().rules;
    list = () => ({ state: "unavailable", reason: AUTOMATION_UNREADABLE, rules: last });
  };
  return { scheduler, rule, read, unreadable };
}

// Intent: INF-8353's fix, part 1, as the captain chose it - a wake points to
// the rule whose run led to a task, and the first mate reads that rule's whole
// prompt by its id, since its context cuts each prompt to 80 characters.
describe("the first mate's read of one automation rule", () => {
  it("answers the rule whole by its id, its full prompt included", async () => {
    const f = setup();
    const answer = JSON.parse(await f.read({ id: f.rule.id }));
    expect(answer.read).toBe("automation.rule");
    expect(answer.value).toMatchObject({
      id: f.rule.id,
      name: "Outside intake",
      state: "enabled",
      prompt: PROMPT,
    });
  });

  it("says a deleted rule is not there, and says why when the list cannot be read", async () => {
    const f = setup();
    const gone = f.scheduler.create(
      { kind: "daily", hour: 10, minute: 0, timeZone: "America/Los_Angeles" },
      "Read the weekly report.",
      true,
      "Weekly report",
    );
    f.scheduler.cancel(gone.id);
    expect(await f.read({ id: gone.id })).toBe(
      `The read automation.rule could not answer: No automation rule has the id "${gone.id}": it may have been deleted.`,
    );
    f.unreadable();
    expect(JSON.parse(await f.read({ id: f.rule.id })).value.prompt).toBe(PROMPT);
    expect(await f.read({ id: gone.id })).toBe(
      `The read automation.rule could not answer: ${AUTOMATION_UNREADABLE}`,
    );
  });
});
