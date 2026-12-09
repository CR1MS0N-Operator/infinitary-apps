import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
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
  crewmateReport,
  FLEET_BRANCH_REPORT_MARKER,
  FLEET_CEILING_MARKER,
  FLEET_LANE_MARKER,
  FLEET_LEAD_REPORT_MARKER,
  FLEET_OPEN_MARKER,
  FLEET_ROUTE_MARKER,
  FLEET_UNMATCHED_MARKER,
  FLEET_UNOWNED_MARKER,
  firstmateFleetSeats,
  LEAD_PROJECT_KEY,
  LEAD_REPO_ID,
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
  /** A project folder a crewmate can work in: a git repository with one commit. */
  const gitProject = (id: string) => {
    const dir = scratchDir(`fleet-${id}-`);
    const git = (...args: string[]) =>
      execFileSync("git", args, { cwd: dir, env: { ...process.env, GIT_AUTHOR_NAME: "Test" } });
    git("init", "-q", "--initial-branch=main");
    git("config", "user.name", "Test");
    git("config", "user.email", "test@localhost");
    git("commit", "-q", "--allow-empty", "-m", "chore: seed the project");
    return dir;
  };
  for (const [id, name, key] of [
    ["repo-leadlab", "Leadlab", LEAD_PROJECT_KEY],
    [BRANCH_REPO_ID, "Branchlab", BRANCH_PROJECT_KEY],
    ["repo-extra1", "Extra one", "EX1"],
    ["repo-extra2", "Extra two", "EX2"],
    ["repo-extra3", "Extra three", "EX3"],
    ["repo-extra4", "Extra four", "EX4"],
    ["repo-extra5", "Extra five", "EX5"],
  ] as const)
    seedProject(db, {
      id,
      name,
      path:
        id === BRANCH_REPO_ID || id === LEAD_REPO_ID ? gitProject(id) : scratchDir(`fleet-${id}-`),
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
  // A project reaches the focus control with a task on the board: this one is
  // never started, it only makes the unowned project focusable.
  seedTask(tasks, {
    id: "task-extra5",
    title: "Extra work",
    repoId: "repo-extra5",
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
  /**
   * What the model was sent, without keeping every request body: each body
   * carries the whole context, so joining them all grows past any heap. Only
   * the lines the proof asserts on are kept, plus the last few bodies.
   */
  const kept = new Set<string>();
  let scanned = 0;
  const allProjectWords = () => {
    const bodies = mockProvider?.requestBodies() ?? [];
    for (; scanned < bodies.length; scanned += 1) {
      for (const pattern of [
        /max_first_mates: \d+/g,
        /owns\[\d+\]: [A-Z0-9,]*/g,
        /you: \\"\d+\\"/g,
        /- id: \\"\d+\\"/g,
        /none of those named is a project/g,
        /the most the captain allows/g,
      ]) {
        for (const match of (bodies[scanned] ?? "").matchAll(pattern)) kept.add(match[0]);
      }
    }
    return [...kept, ...bodies.slice(-5)].join("\n");
  };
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

    await test.step("each seat's lane keeps its own turn", async () => {
      // Both seats are woken without waiting for the first answer: each lane
      // must take its own words, and only its own.
      await focus(BRANCH_PROJECT_KEY);
      await say(FLEET_LANE_MARKER);
      await focus(LEAD_PROJECT_KEY);
      await say(FLEET_LANE_MARKER);
      await expect
        .poll(() => recorded(seatTwoSessions).includes(`${SEAT_ANSWER} 2 kept its lane.`), {
          timeout: 120_000,
        })
        .toBe(true);
      await expect
        .poll(() => recorded(leadSessions).includes(`${SEAT_ANSWER} 1 kept its lane.`), {
          timeout: 120_000,
        })
        .toBe(true);
      expect(recorded(seatTwoSessions)).not.toContain(`${SEAT_ANSWER} 1 kept its lane.`);
      expect(recorded(leadSessions)).not.toContain(`${SEAT_ANSWER} 2 kept its lane.`);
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

    await test.step("a crewmate's report reaches the seat that owns its project", async () => {
      await focus(BRANCH_PROJECT_KEY);
      await say(FLEET_BRANCH_REPORT_MARKER);
      try {
        await expect
          .poll(() => recorded(seatTwoSessions).includes(crewmateReport(BRANCH_REPO_ID)), {
            timeout: 180_000,
          })
          .toBe(true);
      } catch (error) {
        const board = await page.evaluate(() => window.infinitary.tasks.board());
        console.log(
          "BOARD",
          JSON.stringify(board.tasks.filter((row) => row.title.startsWith("Fleet proof"))),
        );
        console.log("WORDS", allProjectWords().slice(-15000));
        console.log("LEAD", recorded(leadSessions).slice(-8000));
        console.log("SEAT2", recorded(seatTwoSessions).slice(-8000));
        throw error;
      }
      expect(recorded(leadSessions)).not.toContain(crewmateReport(BRANCH_REPO_ID));

      await focus(LEAD_PROJECT_KEY);
      await say(FLEET_LEAD_REPORT_MARKER);
      await expect
        .poll(() => recorded(leadSessions).includes(crewmateReport(LEAD_REPO_ID)), {
          timeout: 180_000,
        })
        .toBe(true);
      expect(recorded(seatTwoSessions)).not.toContain(crewmateReport(LEAD_REPO_ID));
    });

    await test.step("the ceiling holds at four", async () => {
      await say(FLEET_CEILING_MARKER);
      await expect.poll(seatIds, { timeout: 180_000 }).toEqual(["1", "2", "3", "4"]);
      await expect
        .poll(() => allProjectWords().includes("the most the captain allows"), {
          timeout: 120_000,
        })
        .toBe(true);

      // A project no seat owns: the lead takes its words. Which projects the
      // focus control lists depends on the board, so pick a free one there.
      const optionEls = page.locator("[data-project-focus-option]");
      // The row may already be open from an earlier pick; pressing the pill
      // would close it.
      if ((await optionEls.count()) === 0) await pill.click();
      await expect(optionEls.first()).toBeVisible();
      const options = await optionEls.evaluateAll((els) =>
        els.map((el) => ({
          key: el.getAttribute("data-project-focus-option") ?? "",
          id: el.getAttribute("data-pf-id") ?? "",
        })),
      );
      const owned = new Set(Object.keys(fleetRecord().owner));
      const free = options.find((option) => option.key !== "all" && !owned.has(option.id));
      if (!free) throw new Error(`No unowned project among ${JSON.stringify(options)}`);
      await page.locator(`[data-project-focus-option="${free.key}"]`).click();
      await expect(pill).toHaveAttribute("data-pf-focused", "");
      await say(FLEET_UNOWNED_MARKER);
      await expect
        .poll(() => recorded(leadSessions).includes("Seat 1 took the unowned project."), {
          timeout: 120_000,
        })
        .toBe(true);
      expect(recorded(seatTwoSessions)).not.toContain("Seat 1 took the unowned project.");
    });

    await test.step("a seat whose last project closes retires and keeps its record", async () => {
      // The seat opened for one extra project, not the one the crewmate works
      // in: a project with no running task can close.
      const [project] = Object.entries(fleetRecord().owner).find(([, seat]) => seat === "3") as [
        string,
        string,
      ];
      const repoId = project.replace(/^proj-/, "");
      const folder = join(userDataDir, "firstmates", "3");
      const before = readdirSync(join(folder, "sessions"));
      await page.evaluate((id) => window.infinitary.repos.remove(id), repoId);
      await expect.poll(seatIds, { timeout: 180_000 }).toEqual(["1", "2", "4"]);
      expect(fleetRecord().owner[project]).toBe("1");
      expect(existsSync(folder)).toBe(true);
      // Its record stays, though the seat may append its last words to it.
      expect(before.length).toBeGreaterThan(0);
      for (const file of before)
        expect(statSync(join(folder, "sessions", file)).size).toBeGreaterThan(0);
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
    expect(rows.find((row) => row.recipient === "firstmate:3")).toBeUndefined();
  } finally {
    after.close();
  }
});
