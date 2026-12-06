import { formatList } from "@shared/i18n/format";
import { type Said, said } from "@shared/i18n/said";
import type { UpdateLetGo, UpdateStatus, UpdateWork } from "@shared/update";
import { UPDATE_SAVE_LIMIT_MS } from "@shared/workUpdate";

/** How a save for an update ended: `let-go` once it passed its limit (`UPDATE_SAVE_LIMIT_MS`). */
export type UpdateSaveEnd = "saved" | "withdrawn" | "let-go";

/**
 * What an update of this computer's own copy asks of the crew's work here
 * (docs/alpha.md, "Saving work before an update"); the core's crew answers
 * it (`CrewUpdates.saveForUpdate`). An app with no crew of its own, such
 * as one controlling another computer, has none and saves nothing.
 */
export type CrewWorkForUpdate = {
  /**
   * Stops every turn running here where nothing is lost, telling `waiting`
   * which tasks' running work it waits for; `withdrawn` once `signal`
   * aborts first, `let-go` once the save passed its limit. With `now`
   * (Update now) each running turn is cut rather than waited for.
   */
  save: (options: {
    signal: AbortSignal;
    waiting: (tasks: string[], until?: number) => void;
    now?: boolean;
  }) => Promise<UpdateSaveEnd>;
  /**
   * The save's limit is counted where the work is, which says when it
   * passes through `waiting`: until then, no deadline is shown.
   */
  limitThere?: boolean;
  /** The copy was not replaced: the work it stopped carries on. */
  release: () => void;
  /** The tasks whose turn an update stopped that have not started again, by title. */
  resuming: () => string[];
};

export type UpdateSaving = {
  status: () => UpdateWork | undefined;
  /**
   * The last save's limit let the update go, until the next save starts;
   * only while `target`, the version on offer, is the one that save was for.
   */
  letGo: (target: string | null | undefined) => UpdateLetGo | undefined;
  /**
   * Saves the crew's work for the update to `target`, or with `now` cuts it
   * (Update now) once the last save let that same update go; false when
   * Update later, or the save's limit, let the update go first.
   */
  save: (options?: { now?: boolean; target?: string | null }) => Promise<boolean>;
  /** Update later: lets the update go while work is being saved; false when none is. */
  later: () => boolean;
  /** The update did not replace the copy after its work was saved: the work carries on. */
  release: () => void;
};

export function createUpdateSaving(
  work: CrewWorkForUpdate | undefined,
  now: () => number = Date.now,
): UpdateSaving {
  let saving:
    | { controller: AbortController; tasks: string[]; until: number | undefined }
    | undefined;
  // Saved and not let go: the copy is being replaced, and nothing resumes yet.
  let saved = false;
  let letGo: (UpdateLetGo & { target: string | null | undefined }) | undefined;
  return {
    status: () => {
      if (saving)
        return {
          state: "saving",
          tasks: saving.tasks,
          ...(saving.until !== undefined ? { until: saving.until } : {}),
        };
      if (saved || !work) return undefined;
      const tasks = work.resuming();
      return tasks.length > 0 ? { state: "resuming", tasks } : undefined;
    },
    letGo: (target) => (letGo && letGo.target === target ? { tasks: letGo.tasks } : undefined),
    save: async (options = {}) => {
      if (!work) return true;
      if (saving) return false;
      // Update now is offered only after a save let this same update go.
      const cut = options.now === true && letGo !== undefined && letGo.target === options.target;
      // The crew counts the same limit from this same moment (`CrewUpdates.saveForUpdate`).
      // A cut names none: it ends within a quit's settle time, never at that limit.
      const own = {
        controller: new AbortController(),
        tasks: [] as string[],
        until: work.limitThere || cut ? undefined : now() + UPDATE_SAVE_LIMIT_MS,
      };
      saving = own;
      letGo = undefined;
      try {
        const outcome = await work.save({
          signal: own.controller.signal,
          waiting: (tasks, until) => {
            own.tasks = tasks;
            if (work.limitThere && !cut) own.until = until;
          },
          ...(cut ? { now: true } : {}),
        });
        if (outcome === "let-go") letGo = { tasks: own.tasks, target: options.target };
        saved = outcome === "saved";
        return saved;
      } finally {
        if (saving === own) saving = undefined;
      }
    },
    later: () => {
      if (!saving) return false;
      saving.controller.abort();
      // Let go now: the status that answers Update later no longer saves.
      saving = undefined;
      return true;
    },
    release: () => {
      saved = false;
      work?.release();
    },
  };
}

export function withUpdateWork(status: UpdateStatus, saving: UpdateSaving): UpdateStatus {
  const work = saving.status();
  const letGo = saving.letGo(status.updateAvailable ? status.latestVersion : null);
  return { ...status, ...(work ? { work } : {}), ...(letGo ? { letGo } : {}) };
}

/**
 * The crew's save, saying in the feed (`note`) when its limit let the
 * update go, naming the tasks it still waited for then.
 */
export function sayingLetGo(
  work: CrewWorkForUpdate,
  note: (fact: Said) => void,
): CrewWorkForUpdate {
  return {
    ...work,
    save: async (options) => {
      let tasks: string[] = [];
      const outcome = await work.save({
        ...options,
        waiting: (waiting, until) => {
          tasks = waiting;
          options.waiting(waiting, until);
        },
      });
      if (outcome === "let-go") {
        const minutes = String(UPDATE_SAVE_LIMIT_MS / 60_000);
        note(
          tasks.length > 0
            ? said("updateLetGoFeed", { tasks: formatList(tasks), minutes })
            : said("updateLetGoFeedUnnamed", { minutes }),
        );
      }
      return outcome;
    },
  };
}

/** The core's crew (`CrewUpdates`) as this computer's work for an update, saying a let-go through `note`. */
export function crewWorkFor(
  updates: {
    saveForUpdate: CrewWorkForUpdate["save"];
    releaseUpdate: () => void;
    resumingAfterUpdate: () => string[];
  },
  note: (fact: Said) => void,
): CrewWorkForUpdate {
  return sayingLetGo(
    {
      save: (options) => updates.saveForUpdate(options),
      release: () => updates.releaseUpdate(),
      resuming: () => updates.resumingAfterUpdate(),
    },
    note,
  );
}
