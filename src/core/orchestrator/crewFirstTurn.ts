import type { TurnImage } from "@shared/cards";
import { LOCAL_MACHINE_ID } from "../session/session";
import { installText } from "../workspace/installText";
import type { DependencyInstall } from "../workspace/workspaceService";
import type { CrewCore } from "./crewCore";
import type { TaskRuntime } from "./crewRuntime";
import type { BriefPart } from "./intentBrief";
import { briefText } from "./intentBrief";

/**
 * A commissioned worktree can build before the crewmate's first turn
 * (interaction P0, WI-7): dependencies install from the shared pnpm store,
 * recorded on the task's timeline. It runs behind commission's return so
 * spawn_crewmate still answers at once; a steer that arrives meanwhile is
 * recorded on the lane like any mid-start steer. A failed install is a
 * timeline fact, never a failed task - the crewmate can still run it.
 */
export async function prepareFirstTurn(
  core: CrewCore,
  task: TaskRuntime,
  brief: readonly BriefPart[],
  inboxIds: number[],
  after: {
    /** What an ended turn hands off: what waits on its lane, then its own wake. */
    afterTurn: (task: TaskRuntime, move: ReturnType<TaskRuntime["turn"]["rest"]>) => void;
    runTurn: (
      task: TaskRuntime,
      text: string,
      inboxIds: number[],
      images?: TurnImage[],
    ) => Promise<void>;
  },
  images?: TurnImage[],
): Promise<void> {
  task.turn.prepare(inboxIds);
  const cwd = task.workspace?.cwd;
  const machine = core.facts.machineOf(task.id);
  const installing =
    machine !== LOCAL_MACHINE_ID
      ? core.options.machines?.install(machine, task.id)
      : cwd
        ? core.options.workspace.installDependencies(cwd)
        : undefined;
  if (installing) {
    const install = await installing.catch(
      (caught): DependencyInstall => ({
        outcome: "failed",
        ms: 0,
        error: caught instanceof Error ? caught.message : String(caught),
      }),
    );
    if (install.outcome !== "skipped" && core.options.tasks.get(task.id)) {
      // A failed install is news: the crewmate's first turn runs without it.
      core.options.tasks.note(task.id, installText(install), {
        news: install.outcome === "failed",
        data: {
          install: install.outcome,
          ms: install.ms,
          ...(install.outcome === "failed" ? { error: install.error } : {}),
        },
      });
    }
  }
  // Settled while installing: the close already retired the runtime and
  // the brief row. Cancelled while installing: no turn is running to end,
  // so the cancel finishes here.
  if (core.tasks.get(task.id) !== task) return;
  if (task.turn.closing) {
    core.sessions.finish(task, "cancelled");
    return;
  }
  core.options.tasks.recordBrief(task.id, brief, inboxIds[0]);
  if (task.turn.takeStop()) {
    core.options.inbox.reparkUndelivered(task.turn.takeRows());
    const move = task.turn.rest("stopped");
    core.options.tasks.turns.setActivity(task.id, "idle");
    core.turns.turnOver(task.id);
    core.facts.broadcastCrewCounts();
    after.afterTurn(task, move);
    return;
  }
  await after.runTurn(task, briefText(brief), inboxIds, images);
}
