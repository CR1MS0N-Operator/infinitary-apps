/**
 * The fleet's typed bounds: the captain's numbers, held by the host as facts
 * and read by the first mate. How much work is enough inside the band, and
 * whether its projects split cleanly, is the served instructions' judgment,
 * never a code path (docs/principles.md, "Build the agent's reach, never its
 * verdicts"; docs/orchestrator-contract.md, "The fleet's typed bounds and ownership").
 */
export const FLEET_BOUNDS = {
  /** Live crewmates one first mate manages inside the band a branch is weighed in. */
  branchCrewMin: 10,
  branchCrewMax: 25,
  /** The hard maximum a fleet never passes, however the work grows. */
  maxFirstmates: 4,
  /** Live crewmates the whole fleet stops at. */
  crewCap: 100,
} as const;

/**
 * How many first mates this app opens. One until a second seat can run beside
 * the first; `FLEET_BOUNDS.maxFirstmates` is the captain's ceiling for it.
 */
export const OPENS_FIRSTMATE_SEATS = 1;

/** The seat this app opens, and the owner of every project while it opens one. */
export const LEAD_FIRSTMATE = "1";

/**
 * One first mate and the projects whose work it owns. Ownership is whole
 * projects, so a crewmate's report or a card about a project routes to the
 * one first mate that owns it.
 */
export type FleetSeat = { id: string; projectIds: string[] };

/**
 * The fleet's seats. The app opens one, and it owns every project; a project
 * the fleet does not list belongs to the lead too, since no message may be
 * left with no owner to reach.
 */
export function fleetSeats(projects: readonly { id: string }[]): FleetSeat[] {
  return [{ id: LEAD_FIRSTMATE, projectIds: projects.map((project) => project.id) }];
}

/** The fleet a first mate reads: the host's bounds, and who owns what. */
export type FleetFactView = {
  live_crew: number;
  branch_band: [number, number];
  crew_cap: number;
  max_first_mates: number;
  opens_first_mates: number;
  you: string;
  first_mates: Array<{ id: string; live_crew: number; owns: string[] }>;
};
