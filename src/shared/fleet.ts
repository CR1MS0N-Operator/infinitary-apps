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
 * The seat every fleet opens first, which owns what no branch has taken yet.
 * Seat numbers are `1` to `FLEET_BOUNDS.maxFirstmates`, and `1` never retires,
 * so a report or a message always has a seat to reach (`docs/first-mate-fleet.md`).
 */
export const LEAD_FIRSTMATE = "1";

/** Every seat number a fleet can open, in the order it opens them. */
export const FIRSTMATE_SEATS = ["1", "2", "3", "4"] as const;

/** The recipient shared by the first mate's lanes: `firstmate`, then `firstmate:2`. */
export const FIRSTMATE_LANE = "firstmate";

/**
 * The lead's durable lane. It keeps its old name, so the rows a fleet saved
 * before it could branch belong to the seat that still owns them.
 */
export const LEAD_FIRSTMATE_LANE = FIRSTMATE_LANE;

/** The durable inbox lane of one seat: the lead keeps `firstmate`, a branch adds its number. */
export function firstmateLane(seat: string): string {
  return seat === LEAD_FIRSTMATE ? LEAD_FIRSTMATE_LANE : `${FIRSTMATE_LANE}:${seat}`;
}

/** The seat a lane belongs to, or undefined for a lane no seat drains. */
export function firstmateSeatOfLane(lane: string): string | undefined {
  if (lane === LEAD_FIRSTMATE_LANE) return LEAD_FIRSTMATE;
  const branch = lane.startsWith(`${FIRSTMATE_LANE}:`) ? lane.slice(FIRSTMATE_LANE.length + 1) : "";
  return (FIRSTMATE_SEATS as readonly string[]).includes(branch) ? branch : undefined;
}

/** Whether a lane belongs to a first mate, the lead's or a branch's. */
export function isFirstmateLane(lane: string): boolean {
  return firstmateSeatOfLane(lane) !== undefined;
}

/** Whether a seat number is one a fleet can open. */
export function isFleetSeat(seat: string): boolean {
  return (FIRSTMATE_SEATS as readonly string[]).includes(seat);
}

/**
 * The seats a board's projects name, lead first: the lead always, and each
 * branch seat one of its projects names. A project naming no seat is the
 * lead's (an older home, or the lead's own).
 */
export function fleetSeatIdsOfProjects(projects: readonly { firstmateSeat?: string }[]): string[] {
  const named = new Set<string>();
  for (const project of projects)
    if (project.firstmateSeat && isFleetSeat(project.firstmateSeat))
      named.add(project.firstmateSeat);
  return [LEAD_FIRSTMATE, ...[...named].filter((seat) => seat !== LEAD_FIRSTMATE).sort()];
}

/**
 * The seat owning one project among a board's projects: the seat the project
 * names, else the lead, so ownerless work always has a first mate to name.
 */
export function seatOfProjectIn(
  projects: readonly { id: string; firstmateSeat?: string }[],
  projectId: string | undefined,
): string {
  const named = projects.find((project) => project.id === projectId)?.firstmateSeat;
  return named && isFleetSeat(named) ? named : LEAD_FIRSTMATE;
}

/**
 * One first mate and the projects whose work it owns. Ownership is whole
 * projects, so a crewmate's report or a card about a project routes to the
 * one first mate that owns it, and its lane never reads another's work.
 */
export type FleetSeat = { id: string; projectIds: string[] };

/**
 * Who owns what, as the host records it: the seats open now, lead first, and
 * the seat a project belongs to. A project the record names nothing for, or
 * names a seat that has retired, belongs to the lead, since no message may be
 * left with no owner to reach.
 */
export type FleetOwnership = {
  seats: readonly string[];
  ownerOf: (projectId: string) => string | undefined;
};

/**
 * The fleet's seats, each with the projects it owns. Every live project is
 * listed once: by the seat the record names for it when that seat is open, and
 * by the lead otherwise.
 */
export function fleetSeats(
  projects: readonly { id: string }[],
  ownership: FleetOwnership,
): FleetSeat[] {
  const live = ownership.seats.filter(isFleetSeat);
  const order = [LEAD_FIRSTMATE, ...live.filter((seat) => seat !== LEAD_FIRSTMATE)];
  const seats = order.map((id) => ({ id, projectIds: [] as string[] }));
  const byId = new Map(seats.map((seat) => [seat.id, seat] as const));
  for (const project of projects) {
    const named = ownership.ownerOf(project.id);
    const owner = (named !== undefined && byId.get(named)) || byId.get(LEAD_FIRSTMATE);
    owner?.projectIds.push(project.id);
  }
  return seats;
}

/** The fleet a first mate reads: the host's bounds, and who owns what. */
export type FleetFactView = {
  live_crew: number;
  branch_band: [number, number];
  crew_cap: number;
  max_first_mates: number;
  you: string;
  first_mates: Array<{ id: string; live_crew: number; owns: string[] }>;
};
