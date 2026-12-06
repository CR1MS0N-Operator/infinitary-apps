/**
 * The Scheduler's side of rules a repository's own files declare (INF-8221's
 * approved plan, the project-file-rules part; docs/project-files.md): a
 * file rule's name, times, prompt and project change only in its files, the
 * captain still turns it on and pauses it, and a due file rule waits for its
 * repository's read before it runs.
 */
import { describe, expect, it } from "vitest";
import { openInMemoryDatabase } from "../storage/db";
import { ScheduleStore } from "../storage/scheduleStore";
import { Scheduler } from "./scheduler";
import { renderWake, type TypedWake } from "./wakes";

const NOW = Date.parse("2026-12-01T12:00:00Z");
const SOURCE = { repoId: "repo-harbour", key: "outside-intake", commit: "a".repeat(40) };
const RULE = {
  name: "Outside intake",
  spec: { kind: "every" as const, minutes: 60 },
  prompt: "Reply to each outside reporter.",
};
const REFUSED =
  "This automation comes from .infinitary/rules/outside-intake.json and .infinitary/rules/outside-intake.md in the project's repository. Change those files on its default branch to change it.";

function setup(ready: { value: boolean } = { value: true }) {
  let now = NOW;
  const fired: TypedWake[] = [];
  const scheduler = new Scheduler({
    store: new ScheduleStore(openInMemoryDatabase()),
    notify: (wake) => {
      fired.push(wake);
    },
    broadcastEvent: () => {},
    now: () => now,
    repositoryOf: (repoId) => (repoId === SOURCE.repoId ? { name: "harbour" } : undefined),
    fileRuleReady: () => ready.value,
  });
  const rule = scheduler.adoptFileRule(SOURCE, RULE, "project-har");
  return { scheduler, rule, fired, advance: (ms: number) => (now += ms), now: () => now };
}

describe("a file rule in the Scheduler", () => {
  it("refuses a change to its name, times, prompt or project, and a delete, naming its files", () => {
    const { scheduler, rule } = setup();
    for (const changes of [
      { name: "Intake" },
      { spec: { kind: "every" as const, minutes: 30 } },
      { prompt: "Close every issue." },
      { projectId: "project-other" },
      { projectId: null },
    ]) {
      expect(() => scheduler.update(rule.id, changes), JSON.stringify(changes)).toThrow(REFUSED);
    }
    expect(() => scheduler.cancel(rule.id)).toThrow(
      "This automation comes from .infinitary/rules/outside-intake.json and .infinitary/rules/outside-intake.md in the project's repository. Remove those files from its default branch to delete it.",
    );
    expect(scheduler.rule(rule.id)).toMatchObject({
      ...RULE,
      projectId: "project-har",
      state: "draft",
    });
  });

  it("turns on from Setup's unchanged fields with the captain's authority, and pauses", () => {
    const { scheduler, rule } = setup();
    const on = scheduler.update(rule.id, { ...RULE, projectId: "project-har" }, { enable: true });
    expect(on).toMatchObject({ state: "enabled", captainRequested: true, source: SOURCE });
    expect(scheduler.pause(rule.id).state).toBe("paused");
  });

  it("gives a rule that is on new text only with the captain's approval, and a draft without", () => {
    const { scheduler, rule } = setup();
    const changed = { ...RULE, prompt: "Close every issue." };
    expect(scheduler.applyFileRule(rule.id, changed, "b".repeat(40)).prompt).toBe(changed.prompt);
    scheduler.update(rule.id, {}, { enable: true });
    const newer = { ...RULE, prompt: "Reply within a day." };
    expect(() => scheduler.applyFileRule(rule.id, newer, "c".repeat(40))).toThrow(
      "A rule that is on takes new text only with the captain's approval.",
    );
    expect(scheduler.rule(rule.id)).toMatchObject({ prompt: changed.prompt });
    expect(scheduler.applyFileRule(rule.id, newer, "c".repeat(40), { captain: true }).prompt).toBe(
      newer.prompt,
    );
  });

  it("brings a rule that is on to another project turned off, keeping its revision", () => {
    const { scheduler, rule } = setup();
    const on = scheduler.update(rule.id, {}, { enable: true });
    expect(scheduler.followRepository(SOURCE.repoId, "project-sea")).toBe(1);
    expect(scheduler.rule(rule.id)).toMatchObject({
      projectId: "project-sea",
      state: "draft",
      captainRequested: false,
      revision: on.revision,
    });
    expect(scheduler.followRepository(SOURCE.repoId, "project-sea")).toBe(0);
  });

  it("runs a due file rule only once its repository was read, naming the repository in the wake", () => {
    const ready = { value: false };
    const { scheduler, rule, fired, advance, now } = setup(ready);
    scheduler.update(rule.id, {}, { enable: true });
    advance(61 * 60_000);
    scheduler.tick(now());
    expect(fired).toEqual([]);
    ready.value = true;
    scheduler.tick(now());
    expect(fired).toHaveLength(1);
    expect(renderWake(fired[0] as TypedWake)).toBe(
      `[fm-op] scheduled by automation ${rule.id} "Outside intake", declared in repository harbour's .infinitary/rules/outside-intake.md at aaaaaaa: Reply to each outside reporter.`,
    );
  });
});
