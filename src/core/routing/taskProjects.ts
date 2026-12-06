import type { TaskRecord } from "../storage/taskRecordTypes";

/** The slice of the task record Use on reads: each task's project. */
export type ProjectTasks = {
  get(id: string): Pick<TaskRecord, "projectId"> | undefined;
  onChange(listener: () => void): () => void;
};

/**
 * Projects of tasks routed before their row is filed, such as a review,
 * which routes on its builder's computer first: per task record, so every
 * reader of that record sees them. A row, once filed, wins.
 */
const expected = new WeakMap<ProjectTasks, Map<string, string | null>>();

/** Route `taskId` as a task of `project` until its row is filed. */
export function expectTaskProject(
  tasks: ProjectTasks,
  taskId: string,
  project: string | null,
): void {
  const pending = expected.get(tasks) ?? new Map<string, string | null>();
  pending.set(taskId, project);
  expected.set(tasks, pending);
}

/** Ends `expectTaskProject` for `taskId`: its row is filed, or it was refused and never will be. */
export function forgetTaskProject(tasks: ProjectTasks, taskId: string): void {
  expected.get(tasks)?.delete(taskId);
}

/**
 * `AccountSelectorOptions.projectOf` read from the task record: the project
 * a task is in, or null for an id that names no task. Routing asks once per
 * model of every evaluation, so each answer is kept until a task changes.
 */
export function taskProjects(tasks: ProjectTasks): (taskId: string) => string | null {
  const kept = new Map<string, string | null>();
  tasks.onChange(() => kept.clear());
  return (taskId) => {
    if (kept.has(taskId)) return kept.get(taskId) ?? null;
    const row = tasks.get(taskId);
    const pending = expected.get(tasks);
    if (!row && pending?.has(taskId)) return pending.get(taskId) ?? null;
    pending?.delete(taskId);
    const project = row?.projectId ?? null;
    kept.set(taskId, project);
    return project;
  };
}
