import { afterEach, describe, expect, it } from "vitest";
import { formOf, saveOf } from "../../renderer/src/settings/automationWords";
import { automationRuleOf } from "../automationViews";
import { openInMemoryDatabase } from "../storage/db";
import { ScheduleStore } from "../storage/scheduleStore";
import { Scheduler } from "./scheduler";

// docs/automation.md, "Timing": "an edit to only the name, the prompt or the
// project keeps the next run where it was." Settings' Setup form round-trips
// a one-time rule's instant through a minute-wide local `datetime-local`
// field; saving it with the date untouched must not move the run (INF-8424).
const zone = process.env.TZ;
afterEach(() => {
  if (zone === undefined) delete process.env.TZ;
  else process.env.TZ = zone;
});

/** A one-time rule as Settings' Setup form opens it. */
function openInSettings(at: string) {
  const now = Date.parse("2026-10-01T00:00:00Z");
  const store = new ScheduleStore(openInMemoryDatabase());
  const scheduler = new Scheduler({
    store,
    notify: () => {},
    broadcastEvent: () => {},
    now: () => now,
  });
  const created = scheduler.create({ kind: "once", at: Date.parse(at) }, "a reminder", true, "Old");
  const rule = automationRuleOf({ scheduler }, created);
  if (!rule) throw new Error("the rule did not reach Settings");
  return { scheduler, created, form: formOf(rule) };
}

function renameInSettings(at: string) {
  const { scheduler, created, form } = openInSettings(at);
  const request = saveOf({ ...form, name: "New" });
  if (typeof request === "string") throw new Error(request);
  // The fields the inf:automation:save handler passes (src/core/dispatcher.ts).
  const saved = scheduler.update(created.id, {
    name: request.name,
    spec: request.spec,
    prompt: request.prompt,
    projectId: request.projectId ?? null,
  });
  return { saved, revision: created.revision };
}

describe("renaming a one-time rule in Settings", () => {
  it("keeps a run saved with seconds at its second", () => {
    process.env.TZ = "America/Los_Angeles";
    const { saved, revision } = renameInSettings("2026-10-30T12:34:45Z");
    expect(new Date(saved.nextFire).toISOString()).toBe("2026-10-30T12:34:45.000Z");
    expect(saved.revision).toBe(revision);
  });

  it("keeps a run in the second copy of a repeated hour in that copy", () => {
    // 1:30 AM happens twice in New York on November 1, 2026; this is the EST one.
    process.env.TZ = "America/New_York";
    const { saved, revision } = renameInSettings("2026-11-01T01:30:00-05:00");
    expect(new Date(saved.nextFire).toISOString()).toBe("2026-11-01T06:30:00.000Z");
    expect(saved.revision).toBe(revision);
  });

  it("moves the run when the date field is changed", () => {
    process.env.TZ = "UTC";
    const { form } = openInSettings("2026-10-30T12:34:45Z");
    const request = saveOf({ ...form, at: "2026-10-31T09:00" });
    if (typeof request === "string") throw new Error(request);
    expect(request.spec).toEqual({ kind: "once", at: Date.parse("2026-10-31T09:00:00Z") });
  });
});
