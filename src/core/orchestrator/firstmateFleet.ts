import type { AttachmentRef } from "@shared/attachments";
import type { FmEvent } from "@shared/events";
import { firstmateLane, firstmateSeatOfLane, LEAD_FIRSTMATE } from "@shared/fleet";
import * as m from "@shared/i18n/messages.generated";
import type { InboxStore } from "../storage/inboxStore";
import type { TaskService } from "../tasks/taskService";
import type { FirstmateAgent, TurnPayload } from "./firstmateAgent";
import type { FirstmateMessage } from "./firstmateAgentOptions";
import type { FleetSeats } from "./fleetSeats";
import type { ProjectFilter } from "./projectFilter";

/**
 * The fleet's runtime (INA2-86, part 2 of the captain's approved plan): one
 * agent per open seat, each over its own durable lane, its own rolling
 * record and the projects the fleet handed it.
 *
 * The lead owns every project no branch does, so `lead()` always answers, and
 * every message with no owner to name goes there - a report about a project
 * nobody lists, the captain's words about everything, the app's own notices.
 * A branch is opened by the lead's own tool (`branch_first_mate`) once it
 * judges the work is there, and retired when the fleet record finds that every
 * project it owns is archived; its lane's rows move to a live seat first, so
 * nothing it held is left unread (`docs/first-mate-fleet.md`).
 */

/** What the fleet borrows from the app: the lane store, the record of work, and the feed's note. */
export type FirstmateFleetHost = {
  inbox: InboxStore;
  tasks: Pick<TaskService, "get" | "list" | "projects">;
  broadcastEvent: (event: FmEvent) => void;
};

/** What a branch asks its lead for, and the seat it opened or why it opened none. */
export type FleetOpenOutcome =
  | { seat: string; owns: string[] }
  | {
      refused: string;
    };

export class FirstmateFleet {
  private readonly agents = new Map<string, FirstmateAgent>();
  /** The seats the fleet could not open this run (a failed start), left to the next boot. */
  private readonly failed = new Map<string, string>();

  constructor(
    private readonly record: FleetSeats,
    private readonly host: FirstmateFleetHost,
    private readonly start: (seat: string) => FirstmateAgent,
  ) {}

  /**
   * Open every seat the record names. The lead is built by the caller and
   * handed in, since the app boots it as it always has; a branch is built
   * here from the same deps, so it is the same agent and tools over its own
   * lane and record.
   */
  boot(lead: FirstmateAgent): void {
    this.agents.set(LEAD_FIRSTMATE, lead);
    for (const seat of this.record.seats()) {
      if (seat === LEAD_FIRSTMATE) continue;
      this.openAgent(seat);
    }
    this.host.inbox.routeFirstmateLane((taskId) => this.laneForTask(taskId));
  }

  private openAgent(seat: string): void {
    try {
      const agent = this.start(seat);
      this.agents.set(seat, agent);
      // A seat's lane is a service lane: recovery must never consume it as a
      // crewmate's. The lead's already is.
      this.host.inbox.reserveServiceRecipient(firstmateLane(seat));
    } catch (caught) {
      this.failed.set(seat, String(caught));
      console.warn(`[firstmate] seat ${seat} did not open:`, caught);
    }
  }

  /** The lead: the seat that owns every project no branch does. */
  lead(): FirstmateAgent {
    const lead = this.agents.get(LEAD_FIRSTMATE);
    if (!lead) throw new Error("The fleet has no lead first mate.");
    return lead;
  }

  /** One open seat's agent, when it is open. */
  at(seat: string): FirstmateAgent | undefined {
    return this.agents.get(seat);
  }

  /** The seats open now, lead first. */
  seats(): string[] {
    return this.record.seats().filter((seat) => this.agents.has(seat));
  }

  /** The seat that owns a project, which is the lead whenever no branch does. */
  seatOfProject(projectId: string): string {
    const owner = this.record.ownerOf(projectId);
    return this.agents.has(owner) ? owner : LEAD_FIRSTMATE;
  }

  /** The seat a task's report belongs to: its project's owner, or the lead when it has no project. */
  seatOfTask(taskId: string): string {
    const projectId = this.host.tasks.get(taskId)?.projectId;
    return projectId ? this.seatOfProject(projectId) : LEAD_FIRSTMATE;
  }

  /** The durable lane a task's reports, answers and closes go to. */
  laneForTask(taskId: string): string {
    return firstmateLane(this.seatOfTask(taskId));
  }

  /**
   * The seat the captain's words go to: the owner of the project the message
   * filters on, and the lead for everything else - the words about all work,
   * a project no branch owns, and a message with no filter at all.
   */
  seatForFilter(filter: ProjectFilter | undefined): string {
    if (!filter || filter === "all" || filter === "phone") return LEAD_FIRSTMATE;
    return this.seatOfProject(filter.project);
  }

  /**
   * Open a branch and hand it these projects, as the lead's own tool asks.
   * The seat gets the projects it took, a welcome naming them, and the same
   * agent, prompt and tool surface as the lead.
   */
  open(projects: readonly string[]): FleetOpenOutcome {
    const known = new Set(this.host.tasks.projects.list().map((project) => project.id));
    const handed = [...new Set(projects)].filter((project) => known.has(project));
    if (handed.length === 0) {
      return {
        // i18n-exempt: read by the first mate's model, never shown to a person
        refused:
          "A branch hands over the projects it takes, and none of those named is a project. Nothing changed.",
      };
    }
    const opened = this.record.open(handed);
    if ("refused" in opened) return opened;
    const took = opened.took;
    this.openAgent(opened.seat);
    const agent = this.agents.get(opened.seat);
    if (!agent) {
      this.record.retire(opened.seat, LEAD_FIRSTMATE);
      return {
        // i18n-exempt: read by the first mate's model, never shown to a person
        refused: `The ${opened.seat} first mate could not open: ${this.failed.get(opened.seat) ?? "an unknown error"}. Nothing changed.`,
      };
    }
    const keys = this.keysOf(took);
    // The welcome is about no task and no card, so its row names neither.
    this.host.inbox.enqueue(
      firstmateLane(opened.seat),
      `[fm-op] You are the fleet's ${opened.seat} first mate. You own the projects ${keys.join(", ")}: their crew's reports, their cards and the captain's words about them come to you. The lead first mate owns every other project.`,
      undefined,
      "agent",
    );
    this.host.broadcastEvent({
      type: "firstmate_note",
      text: m.crewmateFirstmateBranched({ projects: keys.join(", ") }),
    });
    agent.pokeInbox();
    this.lead().pokeInbox();
    return { seat: opened.seat, owns: keys };
  }

  /**
   * The seat a message about this task belongs to, so the app's own op wakes
   * follow their project: the supervisor's hooks belong to whichever seat
   * started last, and a card's answer must reach the seat that raised it.
   * Answers `undefined` when the message already left from the owning seat.
   */
  route(message: FirstmateMessage): number | null | undefined {
    const seat = message.ref ? this.seatOfTask(message.ref) : LEAD_FIRSTMATE;
    const lane = firstmateLane(seat);
    if (lane === message.from) return undefined;
    const owner = this.agents.get(seat) ?? this.lead();
    if (message.captain) {
      owner.notifyCaptainChoice(message.wake, message.ref);
      return null;
    }
    return owner.notifyOp(message.wake, message.origin, message.ref);
  }

  /**
   * Retire every branch whose projects have all closed (archived or gone),
   * handing its projects and its waiting rows to a live seat. The lead never
   * retires, and a seat that still owns one open project stays. Its rolling
   * record stays on disk: nothing prunes a session (`docs/task-retention.md`).
   */
  settle(): void {
    const listed = this.host.tasks.projects.list();
    // A list read before the projects load is empty, and an empty list is not
    // every project having closed: no seat retires on it.
    if (listed.length === 0) return;
    const open = new Set(
      listed.filter((project) => !project.archivedAt).map((project) => project.id),
    );
    for (const seat of this.record.seats()) {
      if (seat === LEAD_FIRSTMATE) continue;
      const owned = this.record.projectsOf(seat);
      if (owned.some((project) => open.has(project))) continue;
      const lane = firstmateLane(seat);
      const agent = this.agents.get(seat);
      // Its projects and its rows both go to the seat that takes them, so no
      // queued report waits on a lane whose seat does not own its project.
      const to = LEAD_FIRSTMATE;
      this.agents.delete(seat);
      this.record.retire(seat, to);
      this.host.inbox.moveLane(lane, firstmateLane(to));
      void agent?.dispose();
      this.host.broadcastEvent({ type: "firstmate_note", text: m.crewmateFirstmateRetired() });
    }
    this.lead().pokeInbox();
  }

  /** The projects' keys, as a person and the first mate read them. */
  private keysOf(projects: readonly string[]): string[] {
    const byId = new Map(
      this.host.tasks.projects.list().map((project) => [project.id, project.key]),
    );
    return projects.flatMap((project) => {
      const key = byId.get(project);
      return key === undefined ? [] : [key];
    });
  }

  /**
   * A captain's reply typed under a card, served by the seat that owns it:
   * the project the reply's filter names, or the card's task's project when it
   * names none. Answers false when that seat is `from`, the one whose hooks
   * the app holds, which serves the reply itself.
   */
  answerOnCardReply(
    from: string,
    turn: Extract<TurnPayload, object>,
    kept: AttachmentRef[] | undefined,
    projectId: string | undefined,
  ): boolean {
    const filter = turn.projectFilter;
    const named =
      filter && filter !== "all" && filter !== "phone"
        ? this.seatOfProject(filter.project)
        : projectId
          ? this.seatOfProject(projectId)
          : LEAD_FIRSTMATE;
    const seat = this.agents.has(named) ? named : LEAD_FIRSTMATE;
    if (seat === firstmateSeatOfLane(from)) return false;
    void (this.agents.get(seat) ?? this.lead()).converse(turn, kept);
    return true;
  }

  /** The agent the captain's words reach: their project's owner, else the lead. */
  converseFor(filter: ProjectFilter | undefined): FirstmateAgent {
    return this.at(this.seatForFilter(filter)) ?? this.lead();
  }

  /** Whether any seat is in a turn, which the composer's busy state reads. */
  busy(): boolean {
    return this.seats().some((seat) => this.agents.get(seat)?.isBusy());
  }
}
