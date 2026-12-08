import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { openDatabase } from "../../src/core/storage/db";
import { seedTask } from "../../src/core/tasks/seedTask";
import { TaskService } from "../../src/core/tasks/taskService";
import { scratchDir } from "../helpers/scratchDirs";
import { launchApp } from "./launch";
import { seedProject } from "./projectSeed";
import { promptInput } from "./prompt";
import {
  BRANCH_PROJECT_KEY,
  BRANCH_REPO_ID,
  FLEET_CEILING_MARKER,
  FLEET_OPEN_MARKER,
  FLEET_ROUTE_MARKER,
  FLEET_UNMATCHED_MARKER,
  firstmateFleetSeats,
  LEAD_PROJECT_KEY,
  SEAT_ANSWER,
} from "./scenarios/firstmateFleetSeats";

/**
 * The first-mate fleet's live proof (INA2-86, docs/first-mate-fleet.md): the
 * lead opens a second seat over one project through the real branch tool,
 * each seat keeps its own lane and rolling record, the captain's words about a
 * project run on its owner while others run on the lead, an empty branch is
 * refused and the ceiling holds at four, and a seat whose projects all close
 * retires. The real core, inbox, agents and window run; the stand-in supplies
 * only the model's words.
 */

/** Every text file under a folder, joined, for "which seat recorded this". */
function recorded(dir: string): string {
  if (!existsSync(dir)) return "";
  return readdirSync(dir, { withFileTypes: true })
    .flatMap((entry) => {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) return [recorded(path)];
      return /\.(json|jsonl|txt|md)$/.test(entry.name) ? [readFileSync(path, "utf8")] : [];
    })
    .join("\n");
}

test("a second first mate takes its project's words, keeps its own record, and retires", async () => {
  test.setTimeout(420_000);
  const userDataDir = scratchDir("infinitary-fleet-seats-");
  const db = openDatabase(userDataDir);
  for (const [id, name, key] of [
    ["repo-leadlab", "Leadlab", LEAD_PROJECT_KEY],
    [BRANCH_REPO_ID, "Branchlab", BRANCH_PROJECT_KEY],
    ["repo-extra1", "Extra one", "EX1"],
    ["repo-extra2", "Extra two", "EX2"],
    ["repo-extra3", "Extra three", "EX3"],
    ["repo-extra4", "Extra four", "EX4"],
  ] as const)
    seedProject(db, {
      id,
      name,
      path: scratchDir(`fleet-${id}-`),
      setupKind: "init",
      origin: null,
      runsOn: null,
      delivery: "local-only",
      autonomy: false,
      rigor: "quick",
      key,
    });
  const tasks = new TaskService({ db, strict: true });
  seedTask(tasks, {
    id: "task-lead",
    title: "Lead work",
    repoId: "repo-leadlab",
    status: "queued",
    startPolicy: "on-request",
  });
  db.close();

  const launched = await launchApp({
    scenarios: [firstmateFleetSeats],
    withMockProvider: true,
    userDataDir,
  });
  const { page, mockProvider } = launched;
  const say = async (text: string) => {
    await promptInput(page).fill(text);
    await promptInput(page).press("Enter");
  };
  const fleetFile = join(userDataDir, "firstmates", "fleet.json");
  const fleetRecord = () => {
    if (!existsSync(fleetFile)) return { seats: [] as { id: string }[], owner: {} };
    return JSON.parse(readFileSync(fleetFile, "utf8")) as {
      seats: { id: string }[];
      owner: Record<string, string>;
    };
  };
  const seatIds = () => fleetRecord().seats.map((seat) => seat.id);
  const branchProject = `proj-${BRANCH_REPO_ID}`;
  const seatTwo = join(userDataDir, "firstmates", "2");
  const leadSessions = join(userDataDir, "firstmate", "sessions");
  const seatTwoSessions = join(seatTwo, "sessions");
  const pill = page.locator("[data-project-focus-pill]");
  const focus = async (key: string) => {
    await pill.click();
    await page.locator(`[data-project-focus-option="${key}"]`).click();
    await expect(pill).toHaveAttribute("data-pf-focused", "");
  };
  const allProjectWords = () => (mockProvider?.requestBodies() ?? []).join("\n");
  try {
    await focus(BRANCH_PROJECT_KEY);
    await say(FLEET_OPEN_MARKER);
    await expect.poll(seatIds, { timeout: 120_000 }).toEqual(["1", "2"]);

    await test.step("the second seat owns its project, with its own folder and the fleet fact", async () => {
      expect(fleetRecord().owner[branchProject]).toBe("2");
      await expect.poll(() => existsSync(seatTwoSessions), { timeout: 120_000 }).toBe(true);
      // The fleet fact is served as a whole section, rendered as text; the
      // branched seat reads it on its first request, a moment after its record.
      await expect
        .poll(
          () => {
            const bodies = allProjectWords();
            return [
              bodies.includes("max_first_mates: 4"),
              bodies.includes(`owns[1]: ${BRANCH_PROJECT_KEY}`),
              bodies.includes('- id: \\"2\\"'),
              /you: \\"2\\"/.test(bodies),
              /you: \\"1\\"/.test(bodies),
            ];
          },
          { timeout: 120_000 },
        )
        .toEqual([true, true, true, true, true]);
    });

    await test.step("words about the project run on its owner, and the rest on the lead", async () => {
      await focus(BRANCH_PROJECT_KEY);
      await say(FLEET_ROUTE_MARKER);
      await expect
        .poll(() => recorded(seatTwoSessions).includes(`${SEAT_ANSWER} 2 took it.`), {
          timeout: 120_000,
        })
        .toBe(true);
      expect(recorded(leadSessions)).not.toContain(`${SEAT_ANSWER} 2 took it.`);

      // All projects: the pill opened with no project focused sends no filter.
      await pill.click();
      await page.locator("[data-project-focus-option]").first().click();
      await say(FLEET_ROUTE_MARKER);
      await expect
        .poll(() => recorded(leadSessions).includes(`${SEAT_ANSWER} 1 took it.`), {
          timeout: 120_000,
        })
        .toBe(true);
      expect(recorded(seatTwoSessions)).not.toContain(`${SEAT_ANSWER} 1 took it.`);

      await focus(BRANCH_PROJECT_KEY);
      await say(FLEET_UNMATCHED_MARKER);
      await expect
        .poll(
          () => recorded(seatTwoSessions).includes(`${SEAT_ANSWER} 2 took the unowned words.`),
          { timeout: 120_000 },
        )
        .toBe(true);
    });

    await test.step("an empty branch is refused and the ceiling holds at four", async () => {
      await say(FLEET_CEILING_MARKER);
      await expect.poll(seatIds, { timeout: 180_000 }).toEqual(["1", "2", "3", "4"]);
      await expect
        .poll(() => allProjectWords().includes("the most the captain allows"), {
          timeout: 120_000,
        })
        .toBe(true);
    });

    await test.step("a seat whose last project closes retires and keeps its record", async () => {
      const before = recorded(seatTwoSessions);
      await page.evaluate((repoId) => window.infinitary.repos.remove(repoId), BRANCH_REPO_ID);
      await expect.poll(seatIds, { timeout: 180_000 }).toEqual(["1", "3", "4"]);
      expect(fleetRecord().owner[branchProject]).toBe("1");
      expect(existsSync(seatTwo)).toBe(true);
      expect(recorded(seatTwoSessions)).toBe(before);
    });
  } finally {
    await launched.close();
  }
  const after = openDatabase(userDataDir);
  try {
    const rows = after
      .prepare("SELECT recipient, COUNT(*) AS n FROM inbox GROUP BY recipient")
      .all() as { recipient: string; n: number }[];
    // A retired seat keeps no lane: its rows moved to the lead, which served them.
    expect(rows.find((row) => row.recipient === "firstmate:2")).toBeUndefined();
  } finally {
    after.close();
  }
});
