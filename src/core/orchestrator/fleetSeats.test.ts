import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FLEET_BOUNDS, LEAD_FIRSTMATE } from "@shared/fleet";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { AppPaths } from "../paths";
import { FleetSeats, seatDirs } from "./fleetSeats";

/**
 * The fleet's own record (`docs/first-mate-fleet.md`): the seats open, and
 * whose each project is. These cases hold the file's one promise - a seat the
 * fleet does not open owns nothing, and every project has an owner the fleet
 * can reach - since a project left with no owner is a crew's report with no
 * reader.
 */

describe("FleetSeats", () => {
  let dir = "";

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "fleet-seats-"));
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  const writeFile = (body: unknown) =>
    writeFileSync(join(dir, "fleet.json"), JSON.stringify(body), "utf8");

  it("loads a file naming seats a fleet cannot have as the fleet it can mean", () => {
    writeFile({
      version: 1,
      seats: [
        { id: "2", openedAt: 5 },
        { id: "9", openedAt: 6 },
        { id: "2", openedAt: 7 },
        { id: "nope", openedAt: 8 },
      ],
      owner: { "p-branch": "2", "p-unknown": "9", "p-closed": "9" },
    });

    const record = new FleetSeats(dir);

    expect(record.seats()).toEqual([LEAD_FIRSTMATE, "2"]);
    expect(record.ownerOf("p-branch")).toBe("2");
    // Seat 9 is not open, so nothing it was written as owning has an owner but the lead.
    expect(record.ownerOf("p-unknown")).toBe(LEAD_FIRSTMATE);
    expect(record.ownerOf("p-closed")).toBe(LEAD_FIRSTMATE);
    expect(record.projectsOf("2")).toEqual(["p-branch"]);
    expect(record.ownership().ownerOf("p-unknown")).toBeUndefined();
  });

  it("hands whole projects to the next seat, and refuses past the captain's ceiling", () => {
    const record = new FleetSeats(dir, () => 100);

    const opened = record.open(["p-one", "p-two"]);

    expect(opened).toEqual({ seat: "2", took: ["p-one", "p-two"] });
    expect(record.projectsOf("2")).toEqual(["p-one", "p-two"]);
    expect(record.ownerOf("p-one")).toBe("2");
    expect(record.openedAt("2")).toBe(100);

    // Fill the fleet to the captain's most first mates, then ask for one more.
    record.open(["p-three"]);
    record.open(["p-four"]);
    expect(record.seats()).toHaveLength(FLEET_BOUNDS.maxFirstmates);

    const refused = record.open(["p-five"]);

    expect("refused" in refused).toBe(true);
    expect(record.seats()).toHaveLength(FLEET_BOUNDS.maxFirstmates);
    expect(record.ownerOf("p-five")).toBe(LEAD_FIRSTMATE);
  });

  it("gives a retired branch's projects back to the lead and frees its number", () => {
    const record = new FleetSeats(dir);
    record.open(["p-one", "p-two"]);
    record.open(["p-three"]);

    expect(record.retire("2")).toBe(true);

    expect(record.seats()).toEqual([LEAD_FIRSTMATE, "3"]);
    expect(record.ownerOf("p-one")).toBe(LEAD_FIRSTMATE);
    expect(record.projectsOf("3")).toEqual(["p-three"]);
    // The lead never retires: every fleet keeps the seat it falls back to.
    expect(record.retire(LEAD_FIRSTMATE)).toBe(false);

    expect(record.open(["p-four"])).toEqual({ seat: "2", took: ["p-four"] });
  });

  it("hands over only the projects no other seat owns, so no branch's rows lose their owner", () => {
    const record = new FleetSeats(dir);
    record.open(["p-one"]);

    // A branch cannot take another branch's project: its queued rows would
    // stay on a lane whose seat no longer owns their project.
    expect(record.open(["p-one", "p-two"])).toEqual({ seat: "3", took: ["p-two"] });
    expect(record.ownerOf("p-one")).toBe("2");
    expect(record.projectsOf("2")).toEqual(["p-one"]);

    const refused = record.open(["p-one"]);

    expect("refused" in refused).toBe(true);
    expect(record.seats()).toEqual([LEAD_FIRSTMATE, "2", "3"]);
    expect(record.ownerOf("p-one")).toBe("2");
  });

  it("writes the fleet whole, so a save cut short leaves the fleet as it was", () => {
    const record = new FleetSeats(dir);
    record.open(["p-one"]);

    const saved = JSON.parse(readFileSync(join(dir, "fleet.json"), "utf8")) as {
      seats: { id: string }[];
      owner: Record<string, string>;
    };

    expect(saved.seats.map((seat) => seat.id)).toEqual([LEAD_FIRSTMATE, "2"]);
    expect(saved.owner).toEqual({ "p-one": "2" });
    // A fresh read of the file is the fleet the write meant.
    expect(new FleetSeats(dir).seats()).toEqual([LEAD_FIRSTMATE, "2"]);
  });
});

describe("seatDirs", () => {
  const paths = {
    firstmateHomeDir: "/data/firstmate",
    firstmateSessionsDir: "/data/firstmate/sessions",
    firstmateClaudeDir: "/data/firstmate/claude",
    firstmateAntigravityDir: "/data/firstmate/antigravity",
    supervisionHomeDir: "/data/supervision",
    supervisionSessionsDir: "/data/supervision/sessions",
    firstmatesDir: "/data/firstmates",
  } as unknown as AppPaths;

  it("keeps the lead's own folders, so a fleet that never branches reads what it wrote", () => {
    expect(seatDirs(paths, LEAD_FIRSTMATE)).toEqual({
      home: "/data/firstmate",
      sessions: "/data/firstmate/sessions",
      claude: "/data/firstmate/claude",
      antigravity: "/data/firstmate/antigravity",
      supervisionHome: "/data/supervision",
      supervisionSessions: "/data/supervision/sessions",
    });
  });

  it("gives a branch a rolling record of its own under the fleet's folder", () => {
    expect(seatDirs(paths, "2")).toEqual({
      home: "/data/firstmates/2/home",
      sessions: "/data/firstmates/2/sessions",
      claude: "/data/firstmates/2/claude",
      antigravity: "/data/firstmates/2/antigravity",
      supervisionHome: "/data/firstmates/2/supervision/home",
      supervisionSessions: "/data/firstmates/2/supervision/sessions",
    });
  });
});
