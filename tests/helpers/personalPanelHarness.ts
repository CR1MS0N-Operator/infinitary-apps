import { execFileSync } from "node:child_process";
import { mkdirSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { PersonalSnapshot } from "@shared/personal/manifest";
import { mountVersionOf, type PanelMountState, type RailsAway } from "@shared/personal/mounts";
import { afterEach } from "vitest";
import type { CoreEventSink } from "../../src/core/events";
import { PanelRuntimes } from "../../src/core/panels/panelRuntimes";
import { PanelStops } from "../../src/core/panels/panelStops";
import { PanelMountsHolder } from "../../src/core/personal/panelMounts";
import { PersonalStore } from "../../src/core/personal/personalStore";
import { forkChildProcess } from "../../src/core/sql/forkChildProcess";
import { type AppDatabase, openInMemoryDatabase } from "../../src/core/storage/db";
import { TaskService } from "../../src/core/tasks/taskService";
import { BUNDLED_NAMING } from "./namingRunbook";
import { scratchDir } from "./scratchDirs";

/**
 * The test rig personalExtensions.test.ts and its sibling suites share: a
 * real service over a temp workspace, every server module in the real panel
 * process, and a stand-in window that answers each pushed snapshot the way
 * the real one does (src/renderer/src/plugins/panelMounts.ts). Split out of
 * personalExtensions.test.ts so that file stays under the size warning
 * line; importing this file registers the runtime cleanup hook.
 */

const PANEL_PROCESS = fileURLToPath(
  new URL("../../src/core/panels/panelProcess.ts", import.meta.url),
);
const runtimesOpen: PanelRuntimes[] = [];
afterEach(() => {
  for (const runtimes of runtimesOpen.splice(0)) runtimes.disposeAll();
});

/** Resolves once `check` holds, polled on the event loop; the test's budget bounds it. */
export async function until(check: () => boolean): Promise<void> {
  while (!check()) await new Promise((resolve) => setTimeout(resolve, 20));
}

export type PersonalHarness = {
  workspaceDir: string;
  cacheRoot: string;
  store: PersonalStore;
  tasks: TaskService;
  pushes: { channel: string; payload: unknown }[];
  emit: CoreEventSink;
  write: (path: string, content: string) => void;
  runtimes: PanelRuntimes;
  db: AppDatabase;
  namingRule: () => typeof BUNDLED_NAMING;
};

export async function harness(watch: { silenceMs?: number } = {}): Promise<PersonalHarness> {
  const root = realpathSync(scratchDir("infinitary-personal-svc-"));
  const workspaceDir = join(root, "personal");
  const cacheRoot = join(root, "cache");
  const db: AppDatabase = openInMemoryDatabase();
  const store = new PersonalStore(db);
  // Every server module runs in the real panel process, as in the app (INF-2205 piece B).
  const runtimes = spawnRuntimes(db, watch);
  const tasks = new TaskService({ db, strict: true });
  const pushes: { channel: string; payload: unknown }[] = [];
  const emit: CoreEventSink = (channel, payload) => {
    pushes.push({ channel, payload });
  };
  const write = (path: string, content: string) => {
    mkdirSync(join(workspaceDir, path, ".."), { recursive: true });
    writeFileSync(join(workspaceDir, path), content);
  };
  // The app names its workspace commits by its active naming runbook; this is the bundled one, on by default.
  const namingRule = () => BUNDLED_NAMING;
  return { workspaceDir, cacheRoot, store, tasks, pushes, emit, write, runtimes, db, namingRule };
}

/** Spawns a panel-runtime process as the app does; registering it here shares the disposal hook. */
export function spawnRuntimes(
  db: AppDatabase,
  beat: { beatMs?: number; silenceMs?: number } = {},
): PanelRuntimes {
  const runtimes = new PanelRuntimes({
    spawner: forkChildProcess(PANEL_PROCESS),
    stops: new PanelStops(db),
    beatMs: beat.beatMs ?? 100,
    ...(beat.silenceMs ? { silenceMs: beat.silenceMs } : {}),
  });
  runtimesOpen.push(runtimes);
  return runtimes;
}

export const PANEL =
  'import type { PanelProps } from "@firstmate/contracts";\nexport default (props: PanelProps) => props.id;'; // i18n-exempt: a fixture's panel source; the older module name stays on purpose - the compile still resolves what the captain's first panels were written against (docs/infinitary-rename.md)

/** Commits the whole workspace the way a turn's report does, under a test identity. */
export function commitAll(dir: string, message = "chore: build"): void {
  execFileSync("git", ["-C", dir, "add", "-A"]);
  execFileSync("git", [
    "-C",
    dir,
    "-c",
    "user.name=Test",
    "-c",
    "user.email=test@localhost",
    "commit",
    "-q",
    "-m",
    message,
  ]);
}

export type WindowWord = { state: PanelMountState; why: string | null; away?: RailsAway };

const APP_ACTIVITY = {
  id: "activity",
  kind: "app",
  version: null,
  state: "drawn",
  rail: "left",
  why: null,
} as const;

export function windowFor(word: (id: string) => WindowWord | null) {
  const mounts = new PanelMountsHolder();
  const answer = (snapshot: PersonalSnapshot) =>
    queueMicrotask(() =>
      mounts.note({
        panels: [
          APP_ACTIVITY,
          ...snapshot.extensions.flatMap((view) => {
            const said = word(view.id);
            return said
              ? [
                  {
                    id: view.id,
                    kind: "personal" as const,
                    version: mountVersionOf(view.frame, view.reads, view.sql),
                    rail: view.placement.x,
                    ...said,
                  },
                ]
              : [];
          }),
        ],
      }),
    );
  return { mounts, answer };
}
