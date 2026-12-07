import type { TaskCapabilities } from "@shared/capabilities";
import { describe, expect, it, vi } from "vitest";
import type { ModelSession } from "../session/session";
import { openInMemoryDatabase } from "../storage/db";
import { seedTask } from "../tasks/seedTask";
import { capabilitiesViewOf } from "../tasks/taskDetail";
import { TaskService } from "../tasks/taskService";
import { capabilitiesFor } from "./capabilities";
import { CapabilityCorrections } from "./capabilityCorrections";
import type { TaskRuntime } from "./crewRuntime";
import { stampCapabilities } from "./crewServes";

/**
 * A correction to a started task patches its conversation live where the
 * backend can re-list its tools, and the record must carry the set the
 * conversation now serves (INA2-12's plan, part 8: "the served capability
 * set, its reason, and each change, visible on the task's Info tab in one
 * line"; the review finding correction-not-recorded).
 */

/** A task whose crewmate is at work with a conversation open on `session`. */
function started(session: ModelSession) {
  const db = openInMemoryDatabase();
  let now = 10_000;
  const tasks = new TaskService({ db, strict: true, now: () => (now += 1_000) });
  seedTask(tasks, {
    id: "scoped",
    title: "Ship the fix",
    status: "running",
    sessionFile: "/tmp/scoped-session.json",
  });
  const declare = (capabilities: TaskCapabilities) =>
    tasks.updateFields("scoped", { capabilities }, "firstmate");
  declare({ tool_groups: ["forge"], why: "it ships a change" });
  // The session's own open stamps what it opened with, as the supervisor does.
  stampCapabilities(tasks, "scoped", capabilitiesFor(tasks.get("scoped"), false));
  const letGo = vi.fn();
  const renew = vi.fn(async () => undefined);
  const note = vi.fn();
  const corrections = new CapabilityCorrections({
    tasks,
    live: () => ({ session, turn: { busy: false } }) as unknown as TaskRuntime,
    isPersonal: () => false,
    atTurnOver: (_taskId, then) => then(),
    letGo,
    renew,
    note,
  });
  return { tasks, declare, corrections, letGo, renew, note };
}

describe("a correction to a started task's capabilities", () => {
  it("patches a Pi conversation live and stamps the set it now serves", async () => {
    const served: { names: readonly string[]; skills: readonly string[] }[] = [];
    const session = {
      serveCapabilities: async (names: readonly string[], skills: readonly string[]) => {
        served.push({ names, skills });
        return "live" as const;
      },
    } as unknown as ModelSession;
    const { tasks, declare, corrections, letGo } = started(session);
    const before = tasks.get("scoped")?.shape?.capabilities;

    declare({ tool_groups: ["forge", "workflow"], why: "it also reads its checks" });
    corrections.changed("scoped", before);

    // The record's newest set becomes the one the conversation serves, and the
    // Info tab reads that line with one change behind it.
    await vi.waitFor(() =>
      expect(capabilitiesViewOf(tasks.get("scoped") ?? { shape: null })).toMatchObject({
        toolGroups: ["forge", "workflow"],
        changes: 1,
      }),
    );
    // The conversation's own tool surface moved: the workflow tools bind now.
    expect(served[0]?.names).toContain("check_change");
    expect(letGo).not.toHaveBeenCalled();
  });

  it("renews a conversation that cannot re-list its tools, and waits for the new one's own stamp", async () => {
    const session = {} as unknown as ModelSession;
    const { tasks, declare, corrections, renew, note } = started(session);
    const before = tasks.get("scoped")?.shape?.capabilities;

    declare({ tool_groups: ["forge", "workflow"], why: "it also reads its checks" });
    corrections.changed("scoped", before);

    await vi.waitFor(() =>
      expect(renew).toHaveBeenCalledWith("scoped", "/tmp/scoped-session.json"),
    );
    // A renewal stamps on its reopen, never here: the open conversation never served this set.
    expect(tasks.get("scoped")?.shape?.capabilities?.served).toHaveLength(1);
    expect(note).toHaveBeenCalled();
  });
});
