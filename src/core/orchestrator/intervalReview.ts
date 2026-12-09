import type { TaskRecord } from "../storage/taskRecords";
import type { TaskService } from "../tasks/taskService";

/** How many parts a plan chain must hold before its Careful parts earn interval reviews. */
export const INTERVAL_REVIEW_PART_MINIMUM = 3;

/**
 * Whether a reporting task is a filed part of a plan chain that holds
 * three or more parts (INA2-76's approved plan, part 1): the interval
 * review trigger's one typed fact. The plan is the part's basis; its filed
 * chain maps part ids to the tasks they became, so membership and count
 * read off the record alone - never a model's verdict, and steps the chain
 * filed beside its parts count neither toward the count nor as parts. A
 * chain of one or two parts, and a task whose basis is no plan, answer
 * false, so Default and Careful work outside such plans is untouched.
 */
export function intervalReviewPart(
  tasks: Pick<TaskService, "resolve">,
  record: Pick<TaskRecord, "shape"> & Pick<TaskRecord, "id">,
): boolean {
  const basis = record.shape?.basis;
  if (!basis) return false;
  const filed = tasks.resolve(basis)?.delivery?.requiredActionOffer?.chain?.filed;
  const parts = filed?.parts ?? [];
  if (parts.length < INTERVAL_REVIEW_PART_MINIMUM) return false;
  return parts.some((part) => filed?.tasks[part.id] === record.id);
}
