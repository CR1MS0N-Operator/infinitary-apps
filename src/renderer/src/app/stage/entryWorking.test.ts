import { describe, expect, it } from "vitest";
import { entryCrewmateWorking, entryWorking } from "./entryWorking";

/**
 * The docked request's thread shows its crewmate working while it answers a
 * reply written beside the page (INF-4578), not the line saying it has not
 * answered yet.
 */
describe("entryWorking", () => {
  it("reads a browser view's working from its task's crewmate", () => {
    const browserView = { author: "host" as const, browserTaskId: "t1" };
    expect(entryWorking(browserView, false, { t1: "running" })).toBe(true);
    expect(entryWorking(browserView, false, { t1: "idle" })).toBe(false);
  });

  it("reads a crewmate's card from its own task and a first mate card from the first mate", () => {
    expect(entryWorking({ author: "crewmate", taskId: "t2" }, false, { t2: "starting" })).toBe(
      true,
    );
    expect(entryWorking({ author: "firstmate", taskId: "t2" }, true, { t2: "idle" })).toBe(true);
  });

  /**
   * INF-7111, the captain: "this card thread was not showing the "working"
   * state, while i think first mate was the one working on it". The app's
   * own card the first mate answers reads the first mate, not its task.
   */
  it("reads an app card the first mate answers from the first mate", () => {
    const approval = { author: "host" as const, taskId: "t3", answeredBy: "firstmate" as const };
    expect(entryWorking(approval, true, { t3: "idle" })).toBe(true);
    expect(entryWorking(approval, false, { t3: "running" })).toBe(false);
  });
});

/**
 * INF-9455, the captain's ask ("the selected row in the list view right now has
 * crewmate working, but it's not clear from the list. let's use an orange dot
 * on the left to indicate that?") and choice 1: a list row lights only while a
 * crewmate's turn runs on that card's task or held view, never for first-mate rows.
 */
describe("entryCrewmateWorking", () => {
  it("lights a crewmate-answered card while its task is starting or running", () => {
    expect(entryCrewmateWorking({ author: "crewmate", taskId: "t1" }, { t1: "starting" })).toBe(
      true,
    );
    expect(entryCrewmateWorking({ author: "crewmate", taskId: "t1" }, { t1: "running" })).toBe(
      true,
    );
    expect(entryCrewmateWorking({ author: "crewmate", taskId: "t1" }, { t1: "idle" })).toBe(false);
    expect(entryCrewmateWorking({ author: "crewmate", taskId: "t1" }, {})).toBe(false);
    expect(
      entryCrewmateWorking(
        { author: "host", taskId: "t2", answeredBy: "crewmate" },
        { t2: "running" },
      ),
    ).toBe(true);
  });

  it("never lights a first-mate card or an app card the first mate answers", () => {
    expect(entryCrewmateWorking({ author: "firstmate", taskId: "t1" }, { t1: "running" })).toBe(
      false,
    );
    expect(
      entryCrewmateWorking(
        { author: "host", taskId: "t1", answeredBy: "firstmate" },
        { t1: "running" },
      ),
    ).toBe(false);
  });

  it("lights a task's held views (browser, crewmate tab and record) while its crewmate works", () => {
    expect(entryCrewmateWorking({ author: "host", browserTaskId: "t1" }, { t1: "running" })).toBe(
      true,
    );
    expect(entryCrewmateWorking({ author: "host", crewmateTaskId: "t2" }, { t2: "starting" })).toBe(
      true,
    );
    expect(entryCrewmateWorking({ author: "host", recordTaskId: "t3" }, { t3: "running" })).toBe(
      true,
    );
    expect(entryCrewmateWorking({ author: "host", recordTaskId: "t3" }, { t3: "idle" })).toBe(
      false,
    );
  });
});
