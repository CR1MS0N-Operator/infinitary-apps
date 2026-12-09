import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { firstmateLane, LEAD_FIRSTMATE } from "@shared/fleet";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { freshDatabase } from "../../../tests/helpers/database";
import { InboxStore } from "../storage/inboxStore";
import type { ProjectRecord } from "../storage/projectStore";
import type { TaskRecord } from "../storage/taskRecords";
import type { TaskService } from "../tasks/taskService";
import type { FirstmateAgent } from "./firstmateAgent";
import { FirstmateFleet } from "./firstmateFleet";
import { FleetSeats } from "./fleetSeats";

/**
 * INA2-86, part 2 of the captain's approved plan: "branch off to a second
 * first mate ... until we get to a max of four first mates". The rule these
 * cases hold is the one the plan asks for - every report and every message
 * reaches the seat that owns its project - read from the real inbox and the
 * real fleet record, with one stand-in agent per seat so a case can say which
 * seat was reached.
 */

const project = (id: string, key: string, archived = false): ProjectRecord =>
  ({ id, key, name: key, archivedAt: archived ? 1 : null }) as unknown as ProjectRecord;

/** One seat's stand-in agent: enough for the fleet to hand it work and to stop it. */
function agentOf(seat: string, inbox?: InboxStore) {
  const poked: number[] = [];
  const disposed: string[] = [];
  const conversed: string[] = [];
  const agent = {
    seat,
    isBusy: () => false,
    pokeInbox: () => poked.push(1),
    // The real agent queues on its own lane and drains it; a case only reads the lane.
    notifyOp: (wake: unknown, origin: string, ref?: string) =>
      inbox ? inbox.enqueueWake(firstmateLane(seat), wake as never, origin as never, ref) : null,
    notifyCaptainChoice: () => {},
    dispose: () => disposed.push(seat),
    converse: (turn: { words: string }) => {
      conversed.push(turn.words);
      return Promise.resolve();
    },
  };
  return { agent: agent as unknown as FirstmateAgent, poked, disposed, conversed };
}

describe("FirstmateFleet", () => {
  let dir = "";
  let inbox: InboxStore;
  let record: FleetSeats;
  let projects: ProjectRecord[];
  let tasks: Pick<TaskService, "get" | "list" | "projects">;
  let fleet: FirstmateFleet;
  let lead: ReturnType<typeof agentOf>;
  let branches: Map<string, ReturnType<typeof agentOf>>;

  const tasksOf = (records: TaskRecord[]): Pick<TaskService, "get" | "list" | "projects"> =>
    ({
      get: (id: string) => records.find((entry) => entry.id === id),
      list: () => records,
      projects: { list: () => projects },
    }) as unknown as Pick<TaskService, "get" | "list" | "projects">;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "fleet-"));
    inbox = new InboxStore(freshDatabase(), { now: () => 1_700_000_000_000 });
    record = new FleetSeats(dir);
    projects = [project("p-a", "ALP"), project("p-b", "BET")];
    branches = new Map();
    lead = agentOf(LEAD_FIRSTMATE);
    fleet = new FirstmateFleet(
      record,
      { inbox, tasks: tasksOf([]), broadcastEvent: () => {} },
      (seat) => {
        const made = agentOf(seat);
        branches.set(seat, made);
        return made.agent;
      },
    );
    fleet.boot(lead.agent);
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it("reaches the branch that owns a project, and the lead for a task with no project", () => {
    const opened = fleet.open(["p-a"]);
    expect(opened).toEqual({ seat: "2", owns: ["ALP"] });
    const records = [] as TaskRecord[];
    fleet = new FirstmateFleet(
      record,
      { inbox, tasks: tasksOf(records), broadcastEvent: () => {} },
      (seat) => {
        const made = agentOf(seat);
        branches.set(seat, made);
        return made.agent;
      },
    );
    fleet.boot(lead.agent);
    const onAlpha = { id: "t-a", projectId: "p-a" } as unknown as TaskRecord;
    const loose = { id: "t-loose" } as unknown as TaskRecord;
    records.push(onAlpha, loose);

    expect(fleet.laneForTask("t-a")).toBe(firstmateLane("2"));
    expect(fleet.laneForTask("t-loose")).toBe(firstmateLane(LEAD_FIRSTMATE));
    expect(fleet.seatOfProject("p-b")).toBe(LEAD_FIRSTMATE);
  });

  it("hands the captain's words about a branch's project to that branch, and everything else to the lead", () => {
    fleet.open(["p-a"]);
    expect(fleet.converseFor({ project: "p-a" })).toBe(branches.get("2")?.agent);
    expect(fleet.converseFor({ project: "p-b" })).toBe(lead.agent);
    expect(fleet.converseFor("all")).toBe(lead.agent);
    expect(fleet.converseFor(undefined)).toBe(lead.agent);
  });

  it("sends a message about a branch's task to that branch, whichever seat's hooks queue it", () => {
    const records = [{ id: "t-a", projectId: "p-a" }] as unknown as TaskRecord[];
    fleet = new FirstmateFleet(
      record,
      { inbox, tasks: tasksOf(records), broadcastEvent: () => {} },
      (seat) => {
        const made = agentOf(seat, inbox);
        branches.set(seat, made);
        return made.agent;
      },
    );
    fleet.boot(lead.agent);
    expect(fleet.open(["p-a"])).toEqual({ seat: "2", owns: ["ALP"] });
    const before = inbox.allFor(firstmateLane("2")).length;
    const wake = {
      facts: { kind: "card-choice", to: "firstmate", choice: { id: "start" } },
    } as never;

    // The app's hooks belong to the lead, though the card belongs to the branch.
    const routed = fleet.route({
      wake,
      origin: "agent",
      ref: "t-a",
      from: firstmateLane(LEAD_FIRSTMATE),
      captain: false,
    });

    expect(routed).not.toBeUndefined();
    expect(inbox.allFor(firstmateLane("2"))).toHaveLength(before + 1);
    expect(inbox.allFor(firstmateLane(LEAD_FIRSTMATE))).toHaveLength(0);
    // A message the owning seat queues itself stays local: no second hop.
    expect(
      fleet.route({
        wake,
        origin: "agent",
        ref: "t-a",
        from: firstmateLane("2"),
        captain: false,
      }),
    ).toBeUndefined();
  });

  it("serves a reply typed under a card from the seat that owns the card's project", () => {
    expect(fleet.open(["p-a"])).toEqual({ seat: "2", owns: ["ALP"] });
    const records = [
      { id: "t-a", projectId: "p-a" },
      { id: "t-b", projectId: "p-b" },
    ] as unknown as TaskRecord[];
    fleet = new FirstmateFleet(
      record,
      { inbox, tasks: tasksOf(records), broadcastEvent: () => {} },
      (seat) => {
        const made = agentOf(seat);
        branches.set(seat, made);
        return made.agent;
      },
    );
    fleet.boot(lead.agent);
    const branch = branches.get("2");
    if (!branch) throw new Error("the branch did not open");
    const reply = { text: "thank you" };

    // The branch's hooks are the ones this test registered for seat 2: the
    // lead's own card is still the lead's, judged from the card's task.
    expect(fleet.answerOnCardReply(firstmateLane("2"), reply, undefined, "p-b")).toBe(true);
    expect(lead.conversed).toHaveLength(1);
    expect(branch.conversed).toHaveLength(0);
    // A filter's project wins, and the branch serves its own card.
    expect(
      fleet.answerOnCardReply(
        firstmateLane(LEAD_FIRSTMATE),
        { text: "on it", projectFilter: { project: "p-a" } },
        undefined,
        "p-b",
      ),
    ).toBe(true);
    expect(branch.conversed).toHaveLength(1);
    // The owning seat serves its own card where it stands.
    expect(fleet.answerOnCardReply(firstmateLane("2"), reply, undefined, "p-a")).toBe(false);
  });

  it("refuses a first mate past the captain's ceiling and changes nothing", () => {
    expect(fleet.open(["p-a"])).toEqual({ seat: "2", owns: ["ALP"] });
    projects.push(project("p-c", "GAM"), project("p-d", "DEL"));
    expect(fleet.open(["p-b"])).toEqual({ seat: "3", owns: ["BET"] });
    expect(fleet.open(["p-c"])).toEqual({ seat: "4", owns: ["GAM"] });
    const refused = fleet.open(["p-d"]);
    expect("refused" in refused).toBe(true);
    expect(record.seats()).toEqual(["1", "2", "3", "4"]);
    expect(record.ownerOf("p-d")).toBe(LEAD_FIRSTMATE);
  });

  it("refuses a branch that names no project, and changes nothing", () => {
    expect(fleet.open([])).toEqual({
      refused:
        "A branch hands over the projects it takes, and none of those named is a project. Nothing changed.",
    });
    expect(record.seats()).toEqual(["1"]);
  });

  it("moves a retiring branch's waiting row to the lead, pending again", () => {
    fleet.open(["p-a"]);
    inbox.enqueueWake(
      firstmateLane("2"),
      { facts: { kind: "answer-closed", taskId: "t-a" } } as never,
      "agent",
      "t-a",
    );
    expect(inbox.allFor(firstmateLane("2")).map((row) => row.facts?.kind)).toContain(
      "answer-closed",
    );

    projects = [project("p-a", "ALP", true), projects[1] as ProjectRecord];
    fleet.settle();

    expect(record.seats()).toEqual([LEAD_FIRSTMATE]);
    expect(inbox.allFor(firstmateLane("2"))).toHaveLength(0);
    const moved = inbox.allFor(firstmateLane(LEAD_FIRSTMATE));
    expect(moved.map((row) => row.facts?.kind)).toContain("answer-closed");
    expect(branches.get("2")?.disposed).toEqual(["2"]);
  });
});
