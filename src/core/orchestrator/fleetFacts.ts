import {
  FLEET_BOUNDS,
  type FleetFactView,
  type FleetSeat,
  fleetSeats,
  LEAD_FIRSTMATE,
} from "@shared/fleet";
import type { TaskRecord } from "../storage/taskRecords";
import type { TaskService } from "../tasks/taskService";

/**
 * Who owns which projects, as the fleet reads it: the record itself in the
 * app, and the lead alone where no fleet is wired (tests).
 */
export type FleetOwner = { fleet(projects: readonly { id: string }[]): FleetSeat[] };

/**
 * A fleet with no branches: what a core built without the fleet reads (the
 * replay harness, a test), where the lead owns every project.
 */
export const LEAD_ONLY_FLEET: FleetOwner = {
  fleet: (projects) => fleetSeats(projects, { seats: [LEAD_FIRSTMATE], ownerOf: () => undefined }),
};

/**
 * The fleet fact's note, served once with the fact and then only when it
 * changes.
 */
// i18n-exempt: read by the first mate's model, never shown to a person
export const FLEET_FACT_NOTE =
  "The fleet's typed bounds and who owns what. live_crew counts the fleet's started crewmates; branch_band is the live crew one first mate weighs a branch in; crew_cap is the most crew the fleet runs; max_first_mates is the most first mates it opens; first_mates are the seats open now, each with the projects it owns, and you names the seat reading this.";

/**
 * What the first mate reads about its fleet: the captain's typed bounds, the
 * live crew each first mate manages, and the projects it owns. The count is
 * started crew work, the same `kind` and `status` rule the window's crew
 * counts use (`crewTally`, src/core/tasks/workPresentation.ts), and the
 * ownership is whole projects, so nothing is counted twice. The started work
 * is the caller's one read, shared with the crew rows of the same input.
 */
export function fleetFact(
  tasks: Pick<TaskService, "projects">,
  started: readonly TaskRecord[],
  fleet: FleetOwner,
  you: string,
): FleetFactView {
  const projects = tasks.projects.list().filter((project) => !project.archivedAt);
  const seats = fleet.fleet(projects);
  const seatOfProject = new Map<string, string>();
  for (const seat of seats) {
    for (const projectId of seat.projectIds) seatOfProject.set(projectId, seat.id);
  }
  // A project no seat lists still needs an owner to carry its reports and
  // cards: the lead takes it, as it takes any unmatched message.
  const lead = seats[0]?.id ?? "";
  const live = new Map<string, number>();
  for (const record of started) {
    if (record.kind !== "work" || record.status !== "active") continue;
    const owner = seatOfProject.get(record.projectId) ?? lead;
    live.set(owner, (live.get(owner) ?? 0) + 1);
  }
  const keyOf = new Map(projects.map((project) => [project.id, project.key] as const));
  const firstMates = seats.map((seat) => ({
    id: seat.id,
    live_crew: live.get(seat.id) ?? 0,
    owns: seat.projectIds.flatMap((projectId) => {
      const key = keyOf.get(projectId);
      return key === undefined ? [] : [key];
    }),
  }));
  return {
    live_crew: firstMates.reduce((total, seat) => total + seat.live_crew, 0),
    branch_band: [FLEET_BOUNDS.branchCrewMin, FLEET_BOUNDS.branchCrewMax],
    crew_cap: FLEET_BOUNDS.crewCap,
    max_first_mates: FLEET_BOUNDS.maxFirstmates,
    you,
    first_mates: firstMates,
  };
}
