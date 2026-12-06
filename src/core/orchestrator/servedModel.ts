/**
 * The model a crewmate's turn really ran on, kept on its task's record
 * (FI3-967): moved out of `CrewTurns` so its own owner holds the two
 * methods and the words they file, since the class had reached the size
 * check's warning line.
 *
 * The record, and so the fact strip and the crew's labels, name the model
 * doing the work; the timeline and the feed say what moved it, and the first
 * mate hears once when a task answers on a model its routing did not choose.
 */
import { offeringKey } from "@shared/modelSlots";
import type { SessionEvent } from "../session/session";
import type { TaskRecord } from "../storage/taskRecords";
import { modelMoveWords } from "../tasks/recordActivity";
import { TaskService } from "../tasks/taskService";
import type { CrewCore } from "./crewCore";
import type { TaskRuntime } from "./crewRuntime";

/** What the served-model methods read: the core and the model's Settings name. */
export type ServedModelHost = {
  core: Pick<CrewCore, "options" | "hooks">;
  modelName(model: { provider: string; id: string }): string;
};

type Served = Extract<SessionEvent, { type: "model_served" }>;

/**
 * The model answering for a crewmate, kept on its task's record whenever
 * the record names another (FI3-967): the record, and so the fact strip
 * and the crew's labels, name the model doing the work, and the timeline
 * and the feed say what moved it - the backend's own fallback, or a
 * reattach that asked for the routed model again. The routing ledger keeps
 * the router's decision as it was made. A record that named no model
 * learns it without a line: nothing moved.
 */
export function recordServedModel(host: ServedModelHost, task: TaskRuntime, event: Served): void {
  const record = host.core.options.tasks.get(task.id);
  if (!record || TaskService.isClosed(record)) return;
  const served = `${event.model.provider}/${event.model.id}`;
  if (record.model === served) return;
  noticeUnaskedModel(host, task, record, event);
  if (!record.model) {
    host.core.options.tasks.starts.recordServedModel(task.id, event.model);
    return;
  }
  const name = (ref: { provider: string; id: string }) =>
    host.core.options.router?.modelLabel(ref) ?? ref.id;
  const slash = record.model.indexOf("/");
  const was =
    slash > 0
      ? { provider: record.model.slice(0, slash), id: record.model.slice(slash + 1) }
      : undefined;
  const fallback = event.fallback;
  const from = fallback?.from ?? was;
  host.core.options.tasks.starts.recordServedModel(task.id, event.model, {
    text: modelMoveWords({
      from: from ? name(from) : record.model,
      to: name(event.model),
      fallback: fallback !== undefined,
    }),
    data: {
      servedModel: served,
      from: record.model,
      ...(fallback
        ? {
            fallback: {
              from: `${fallback.from.provider}/${fallback.from.id}`,
              ...(fallback.category ? { category: fallback.category } : {}),
            },
          }
        : {}),
    },
  });
}

/**
 * The first mate is told once when a task answers on a model its routing
 * did not choose (INF-1272): both models, why, and whether the captain
 * named the one asked for, so it can tell them. An answer back on the
 * asked model, or on a task that never routed, says nothing.
 */
function noticeUnaskedModel(
  host: ServedModelHost,
  task: TaskRuntime,
  record: TaskRecord,
  event: Served,
): void {
  const choice = host.core.options.router?.servedChoice(task.id);
  const asked = choice?.model;
  if (!asked || offeringKey(asked) === offeringKey(event.model)) return;
  const named = record.shape?.override_model_id;
  const category = event.fallback?.category;
  host.core.hooks().notifyOp(
    {
      facts: {
        kind: "model-unasked",
        task: { id: record.id, key: record.key || record.id, title: record.title },
        asked: host.modelName(asked),
        served: host.modelName(event.model),
        cause: event.fallback ? "fallback" : "client",
        ...(category ? { category } : {}),
        named: named !== undefined && choice?.named === true,
      },
      once: `model-unasked:${offeringKey(asked)}:${offeringKey(event.model)}`,
    },
    "agent",
    record.id,
  );
}
