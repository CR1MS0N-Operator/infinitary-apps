import { FLEET_BOUNDS, type FleetFactView, LEAD_FIRSTMATE } from "@shared/fleet";
import { describe, expect, it } from "vitest";
import { decodeContext, fakeClockEachTest, setup } from "../../../tests/helpers/firstmateHarness";
import { buildFirstmateSystemPrompt } from "../pi/piResources";
import type { ProjectRecord } from "../storage/projectStore";
import type { TaskRecord } from "../storage/taskRecords";
import { seedTask } from "../tasks/seedTask";
import type { TaskService } from "../tasks/taskService";
import { fleetFact, LEAD_ONLY_FLEET } from "./fleetFacts";

fakeClockEachTest();

/**
 * INA2-85, part 1 of the captain's approved plan: "branch off to a second
 * first mate once the first first mate is managing anywhere between 10 and 25
 * agents or crewmates depending on the complexity ... until we get to a max of
 * four first mates and anywhere between 50 to 100 crewmates". The host holds
 * the typed bounds and the ownership; the judgment between them is served
 * text, so the tests read the context block and the prompt the seat serves.
 */
function fleetOf(agent: ReturnType<typeof setup>["agent"]): FleetFactView {
  return decodeContext(agent.buildContextBlock()).fleet as unknown as FleetFactView;
}

describe("the fleet fact a first mate reads", () => {
  it("counts the started crewmates of every project under the one first mate that owns them", () => {
    const { agent, tasks } = setup();
    tasks.projects.ensureForRepo({ id: "repo-alpha", name: "Alpha" }, "ALP");
    tasks.projects.ensureForRepo({ id: "repo-beta", name: "Beta" }, "BET");
    // Started work is the crew: a running and an idle crewmate, never a
    // queued task and never one that has not started.
    seedTask(tasks, {
      id: "t-a1",
      title: "Build the dashboard",
      repoId: "repo-alpha",
      status: "running",
    });
    seedTask(tasks, {
      id: "t-a2",
      title: "Read the deploy logs",
      repoId: "repo-alpha",
      status: "idle",
    });
    seedTask(tasks, {
      id: "t-b1",
      title: "Write the tests",
      repoId: "repo-beta",
      status: "running",
    });
    seedTask(tasks, { id: "t-b2", title: "Unstarted work", repoId: "repo-beta", status: "queued" });

    const fleet = fleetOf(agent);

    expect(fleet.live_crew).toBe(3);
    expect(fleet.first_mates).toHaveLength(1);
    expect(fleet.first_mates[0]).toEqual({
      id: "1",
      live_crew: 3,
      owns: expect.arrayContaining(["ALP", "BET"]),
    });
    expect(fleet.you).toBe("1");
    // The captain's numbers, from the one constant the host holds them in.
    expect(fleet.branch_band).toEqual([FLEET_BOUNDS.branchCrewMin, FLEET_BOUNDS.branchCrewMax]);
    expect(fleet.crew_cap).toBe(FLEET_BOUNDS.crewCap);
    expect(fleet.max_first_mates).toBe(FLEET_BOUNDS.maxFirstmates);
    // This app opens one first mate, so no branch can open yet.
  });

  // The captain's rule, one sentence: every started crewmate counts once, so
  // the first mates' live counts add to the fleet's live crew however the work
  // and the projects are spread. A few examples cannot show it over every
  // spread, and a fleet is a handful of projects and records, so every spread
  // up to the bound runs on the real function.
  it("counts every started crewmate once, whatever the projects and the work", () => {
    const project = (id: string, key: string, archived = false): ProjectRecord => ({
      id,
      key,
      name: key,
      kind: "repo",
      repoId: `repo-${id}`,
      nextSeq: 1,
      createdAt: 0,
      archivedAt: archived ? 1 : null,
    });
    const record = (
      id: string,
      projectId: string,
      kind: TaskRecord["kind"],
      status: TaskRecord["status"],
    ): TaskRecord => ({ id, key: `INF-${id}`, seq: 1, projectId, kind, status }) as TaskRecord;
    // Every kind of record a fleet can hold: crew work that runs, work that
    // waits, a record that is not a crewmate, work on a project no first mate
    // lists, and no record at all.
    const kinds: Array<[string, TaskRecord["kind"], TaskRecord["status"]] | null> = [
      null,
      ["p-a", "work", "active"],
      ["p-b", "work", "active"],
      ["p-x", "work", "active"],
      ["p-a", "work", "open"],
      ["p-a", "operation", "active"],
    ];
    const fleets: ProjectRecord[][] = [
      [],
      [project("p-a", "ALP")],
      [project("p-b", "BET"), project("p-a", "ALP")],
      [project("p-a", "ALP", true)],
      [project("p-a", "ALP"), project("p-b", "BET", true)],
    ];
    let cases = 0;
    for (const projects of fleets) {
      for (let length = 0; length <= 4; length += 1) {
        for (let code = 0; code < kinds.length ** length; code += 1) {
          const records: TaskRecord[] = [];
          let rest = code;
          for (let place = 0; place < length; place += 1) {
            const slot = kinds[rest % kinds.length];
            rest = Math.floor(rest / kinds.length);
            if (slot) records.push(record(`t-${place}`, slot[0], slot[1], slot[2]));
          }
          const fleet = fleetFact(
            { projects: { list: () => projects } } as unknown as Pick<TaskService, "projects">,
            records,
            LEAD_ONLY_FLEET,
            LEAD_FIRSTMATE,
          );
          const started = records.filter(
            (entry) => entry.kind === "work" && entry.status === "active",
          ).length;
          const keys = projects.filter((entry) => !entry.archivedAt).map((entry) => entry.key);
          cases += 1;
          expect({
            live_crew: fleet.live_crew,
            counted: fleet.first_mates.reduce((sum, seat) => sum + seat.live_crew, 0),
            seats: fleet.first_mates.length,
            over: fleet.first_mates.length > FLEET_BOUNDS.maxFirstmates,
            owns: fleet.first_mates.flatMap((seat) => seat.owns).sort(),
            you: fleet.you === fleet.first_mates[0]?.id,
          }).toEqual({
            live_crew: started,
            counted: started,
            seats: 1,
            over: false,
            owns: keys.sort(),
            you: true,
          });
        }
      }
    }
    expect(cases).toBe(fleets.length * (1 + 6 + 36 + 216 + 1296));
  });

  it("follows the crew as it starts and closes, so the count is never a stale reading", () => {
    const { agent, tasks } = setup();
    tasks.projects.ensureForRepo({ id: "repo-alpha", name: "Alpha" }, "ALP");
    seedTask(tasks, {
      id: "t-a1",
      title: "Build the dashboard",
      repoId: "repo-alpha",
      status: "running",
    });
    expect(fleetOf(agent).live_crew).toBe(1);

    seedTask(tasks, {
      id: "t-a2",
      title: "Read the deploy logs",
      repoId: "repo-alpha",
      status: "running",
    });
    expect(fleetOf(agent).live_crew).toBe(2);

    tasks.close("t-a2", { status: "done", reason: "answered", actor: "host", text: "Read them." });
    expect(fleetOf(agent).live_crew).toBe(1);
  });
});

describe("the branch judgment the first mate is served", () => {
  it("has both of the captain's modes, the four-first-mate ceiling and the crew-cap question", () => {
    const prompt = buildFirstmateSystemPrompt();

    // The band's judgment is the model's, said as one goal rather than a list of cases.
    expect(prompt).toContain("The fleet fact carries the captain's typed bounds");
    expect(prompt).toContain("Inside the band the judgment is yours");
    expect(prompt).toContain("how complex that work is and how cleanly its projects split");
    // Mode 1: work already started, the first mate opens the branch itself.
    expect(prompt).toContain("When a branch is due, open it yourself with branch_first_mate");
    expect(prompt).toContain("if that work has already started");
    // Mode 2: work not started, one card whose Start opens it.
    expect(prompt).toContain("if it has not, propose it on one decision card whose Start opens it");
    // A branch is the same first mate over its projects, and it leaves when they close.
    expect(prompt).toContain("their reports, cards and the captain's words about them reach it");
    expect(prompt).toContain("An owner whose projects have all closed retires by itself");
    // The hard maximum, and the crew cap's card with its two ways.
    expect(prompt).toContain("A fleet never opens a fifth first mate");
    expect(prompt).toContain("At the crew cap");
    expect(prompt).toContain("holding it until crew free up is the default");
    expect(prompt).toContain("the other action overrides the cap to spawn more agents");
  });
});
