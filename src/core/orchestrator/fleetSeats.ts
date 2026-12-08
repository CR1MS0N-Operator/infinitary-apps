import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  FIRSTMATE_SEATS,
  FLEET_BOUNDS,
  type FleetOwnership,
  type FleetSeat,
  fleetSeats,
  isFleetSeat,
  LEAD_FIRSTMATE,
} from "@shared/fleet";
import { z } from "zod";
import type { AppPaths } from "../paths";

/**
 * The fleet's seats and who owns what, in `userData/firstmates/fleet.json`,
 * which this class alone writes.
 *
 * A fleet opens its lead first, and every project it does not hand to a
 * branch belongs to the lead, so the file a fleet with one seat keeps names
 * nothing a seat does not own. A branch takes whole projects: the seat that
 * owns a project takes its crew's reports and the captain's messages about
 * it, so no report is read twice and none is left with no owner.
 *
 * The captain's ceiling is the host's to hold (`FLEET_BOUNDS.maxFirstmates`):
 * `open` refuses a fifth seat, and the lead never retires, so a fleet always
 * has a seat to fall back to. A retired seat's number is free again, and its
 * rolling record stays on disk - nothing prunes a session
 * (`docs/task-retention.md`) - so a later branch of the same number never
 * resumes it.
 *
 * The file is written whole in one rename, so a save cut short leaves the
 * fleet as it was before or as it is after.
 */

const FLEET_FILE = "fleet.json";

const recordSchema = z.strictObject({
  version: z.literal(1),
  /** The seats open now; the lead is always one, and the order is the fleet's. */
  seats: z.array(z.strictObject({ id: z.string(), openedAt: z.number().int().nonnegative() })),
  /** The seat that owns a project, by project id. */
  owner: z.record(z.string(), z.string()),
});
export type FleetSeatsFile = z.infer<typeof recordSchema>;

/** One seat as the app records and reads it. */
export type FleetSeatRecord = { id: string; openedAt: number };

/** What a branch asks for: the seat it opened with the projects it took, or why it opened none. */
export type FleetOpenResult = { seat: string; took: string[] } | { refused: string };

const emptyRecord = (since = 0): FleetSeatsFile => ({
  version: 1,
  seats: [{ id: LEAD_FIRSTMATE, openedAt: since }],
  owner: {},
});

/**
 * Keep only what a fleet can be: the lead is always open, a seat is a number a
 * fleet opens, the lead comes first, and no owner names a seat that is not
 * open. A file that says anything else loads as the fleet it can mean.
 */
function sane(raw: FleetSeatsFile): FleetSeatsFile {
  const seen = new Set<string>();
  const seats: FleetSeatRecord[] = [];
  for (const seat of raw.seats) {
    if (!isFleetSeat(seat.id) || seen.has(seat.id)) continue;
    seen.add(seat.id);
    seats.push({ id: seat.id, openedAt: seat.openedAt });
  }
  if (!seen.has(LEAD_FIRSTMATE)) seats.unshift({ id: LEAD_FIRSTMATE, openedAt: 0 });
  const order = (seat: string) => FIRSTMATE_SEATS.indexOf(seat as (typeof FIRSTMATE_SEATS)[number]);
  seats.sort((a, b) => order(a.id) - order(b.id));
  const kept = seats.slice(0, FLEET_BOUNDS.maxFirstmates);
  // A project whose owner the ceiling drops belongs to nobody: the lead reads it.
  const open = new Set(kept.map((seat) => seat.id));
  const owner: Record<string, string> = {};
  for (const [project, seat] of Object.entries(raw.owner)) {
    if (open.has(seat)) owner[project] = seat;
  }
  return { version: 1, seats: kept, owner };
}

export class FleetSeats {
  private readonly file: string;
  private state: FleetSeatsFile;

  constructor(
    private readonly dir: string,
    private readonly now: () => number = Date.now,
  ) {
    this.file = join(dir, FLEET_FILE);
    this.state = this.load();
  }

  private load(): FleetSeatsFile {
    if (!existsSync(this.file)) return emptyRecord();
    try {
      const parsed = recordSchema.safeParse(JSON.parse(readFileSync(this.file, "utf8")));
      return parsed.success ? sane(parsed.data) : emptyRecord();
    } catch {
      return emptyRecord();
    }
  }

  private write(state: FleetSeatsFile): FleetSeatsFile {
    this.state = sane(state);
    mkdirSync(this.dir, { recursive: true, mode: 0o700 });
    const tmp = `${this.file}.${process.pid}.tmp`;
    writeFileSync(tmp, `${JSON.stringify(this.state, null, 2)}\n`, { mode: 0o600 });
    renameSync(tmp, this.file);
    return this.state;
  }

  /** The seats open now, lead first. */
  seats(): string[] {
    return this.state.seats.map((seat) => seat.id);
  }

  isOpen(seat: string): boolean {
    return this.state.seats.some((entry) => entry.id === seat);
  }

  openedAt(seat: string): number {
    return this.state.seats.find((entry) => entry.id === seat)?.openedAt ?? 0;
  }

  /**
   * The seat that owns a project: the branch the fleet handed it to, or the
   * lead, which owns every project no branch does.
   */
  ownerOf(projectId: string): string {
    const named = this.state.owner[projectId];
    return named !== undefined && this.isOpen(named) ? named : LEAD_FIRSTMATE;
  }

  /** Every project a seat owns, in the owner map's order. */
  projectsOf(seat: string): string[] {
    return Object.entries(this.state.owner)
      .filter(([, owner]) => owner === seat && this.isOpen(seat))
      .map(([project]) => project);
  }

  /** What the fleet fact and the ownership read: the seats open, and whose each project is. */
  ownership(): FleetOwnership {
    return {
      seats: this.seats(),
      ownerOf: (projectId) => this.state.owner[projectId],
    };
  }

  /** The seats with the projects each owns, lead first, for the fleet fact and the window. */
  fleet(projects: readonly { id: string }[]): FleetSeat[] {
    return fleetSeats(projects, this.ownership());
  }

  /**
   * Open the next seat and hand it these projects. Refused when the fleet
   * already opens the captain's maximum, or when there is no project to hand
   * over: a branch with no work would be a second conversation with nothing
   * to do.
   *
   * Only the projects no other seat owns are handed over. Taking one that a
   * branch already owns would leave that branch's queued rows on a lane whose
   * seat no longer owns their project, where the wrong first mate reads them.
   */
  open(projects: readonly string[]): FleetOpenResult {
    const seats = this.seats();
    if (seats.length >= FLEET_BOUNDS.maxFirstmates) {
      return {
        // i18n-exempt: read by the first mate's model, never shown to a person
        refused: `This fleet already opens ${FLEET_BOUNDS.maxFirstmates} first mates, the most the captain allows. Nothing changed.`,
      };
    }
    if (projects.length === 0) {
      return {
        // i18n-exempt: read by the first mate's model, never shown to a person
        refused:
          "A branch hands over the projects it takes, and no project was named. Nothing changed.",
      };
    }
    const taken = [...new Set(projects)].filter(
      (project) => this.ownerOf(project) === LEAD_FIRSTMATE,
    );
    if (taken.length === 0) {
      return {
        // i18n-exempt: read by the first mate's model, never shown to a person
        refused:
          "Every project named already belongs to another first mate. Name projects the lead first mate owns. Nothing changed.",
      };
    }
    const seat = FIRSTMATE_SEATS.find((id) => !seats.includes(id));
    if (!seat) {
      return {
        // i18n-exempt: read by the first mate's model, never shown to a person
        refused: `This fleet already opens ${FLEET_BOUNDS.maxFirstmates} first mates, the most the captain allows. Nothing changed.`,
      };
    }
    const owner = { ...this.state.owner };
    for (const project of taken) owner[project] = seat;
    this.write({
      version: 1,
      seats: [...this.state.seats, { id: seat, openedAt: this.now() }],
      owner,
    });
    return { seat, took: taken };
  }

  /** Hand projects to a seat that is open. The lead takes any project back. */
  assign(projects: readonly string[], seat: string): void {
    if (!this.isOpen(seat)) return;
    const owner = { ...this.state.owner };
    for (const project of projects) {
      if (seat === LEAD_FIRSTMATE) delete owner[project];
      else owner[project] = seat;
    }
    this.write({ ...this.state, owner });
  }

  /**
   * Retire a branch, handing every project it owns to another open seat. The
   * lead never retires: it is the seat every fleet falls back to.
   */
  retire(seat: string, to: string = LEAD_FIRSTMATE): boolean {
    if (seat === LEAD_FIRSTMATE || !this.isOpen(seat) || !this.isOpen(to) || to === seat)
      return false;
    const owner = { ...this.state.owner };
    for (const project of this.projectsOf(seat)) owner[project] = to;
    this.write({
      version: 1,
      seats: this.state.seats.filter((entry) => entry.id !== seat),
      owner,
    });
    return true;
  }
}

/**
 * Where one seat keeps its rolling record: its neutral cwd, its backend
 * session folders and the supervision session's leftovers. The lead keeps
 * today's paths, so an app that never branches reads exactly what it wrote
 * before; a branch gets a folder of its own under `userData/firstmates/<seat>/`.
 */
export type SeatDirs = {
  home: string;
  sessions: string;
  claude: string;
  antigravity: string;
  supervisionHome: string;
  supervisionSessions: string;
};

export function seatDirs(paths: AppPaths, seat: string): SeatDirs {
  if (seat === LEAD_FIRSTMATE)
    return {
      home: paths.firstmateHomeDir,
      sessions: paths.firstmateSessionsDir,
      claude: paths.firstmateClaudeDir,
      antigravity: paths.firstmateAntigravityDir,
      supervisionHome: paths.supervisionHomeDir,
      supervisionSessions: paths.supervisionSessionsDir,
    };
  const root = join(paths.firstmatesDir, seat);
  return {
    home: join(root, "home"),
    sessions: join(root, "sessions"),
    claude: join(root, "claude"),
    antigravity: join(root, "antigravity"),
    supervisionHome: join(root, "supervision", "home"),
    supervisionSessions: join(root, "supervision", "sessions"),
  };
}
