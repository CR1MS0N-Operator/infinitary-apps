import type { CardAnswer } from "@shared/cards";
import {
  type PlanChain,
  type PlanChange,
  type PlanEvent,
  type PlanNeed,
  type PlanPart,
  planChangesSchema,
  planPartsSchema,
} from "@shared/planParts";
import type { RepoView } from "@shared/repos";
import type { RequiredAction } from "@shared/requiredActions";
import { zodRefusal } from "@shared/zodRefusal";
import type { SpawnIntent } from "../orchestrator/intentBrief";
import type { TaskGate, TaskRecord } from "../storage/taskRecords";
import { TaskGraphRefusal } from "./taskGraph";
import type { TaskService } from "./taskService";

/**
 * An approved plan's chain (docs/task-graph.md, "An approved plan's
 * chain"): the parts a plan card declares beside its steps for the captain,
 * each with what it needs, checked when the card goes up and filed by the
 * first mate's one start_plan call in one write. The planner judges each
 * need and the first mate reads the approval and any words sent with it;
 * the host only checks references, applies the typed changes and files.
 */

type Repos = { get(id: string): RepoView | undefined; list(): RepoView[] };
type Deps = {
  tasks: Pick<TaskService, "get" | "resolve" | "graph">;
  repos: Repos;
  /**
   * Why Automation cannot watch for an outside event a part waits for, or
   * undefined (`HoldRules.eventRefusal`); absent where Automation does not run.
   */
  events?: (event: PlanEvent) => string | undefined;
};

export function parsePlanParts(raw: unknown): PlanPart[] | { refused: string } {
  const parsed = planPartsSchema.safeParse(raw);
  // i18n-exempt: served only to the model that declared or files the chain
  return parsed.success
    ? parsed.data
    : { refused: zodRefusal(parsed.error, { input: raw, prefix: "parts" }) };
}

export function parsePlanChanges(raw: unknown): PlanChange[] | { refused: string } {
  const parsed = planChangesSchema.safeParse(raw);
  // i18n-exempt: served only to the model that declared or files the chain
  return parsed.success
    ? parsed.data
    : { refused: zodRefusal(parsed.error, { input: raw, prefix: "changes" }) };
}

/** A project by its id or its name, as a planner reads it on its record. */
export function resolveRepo(repos: Repos, ref: string): RepoView | undefined {
  const named = ref.trim();
  return (
    repos.get(named) ?? repos.list().find((repo) => repo.name.toLowerCase() === named.toLowerCase())
  );
}

/** The project a part is filed in: the one it names, or the plan's own. */
export function partRepoId(
  repos: Repos,
  part: Pick<PlanPart, "repo">,
  planRepo: string | undefined,
): string | undefined {
  return part.repo ? resolveRepo(repos, part.repo)?.id : planRepo;
}

/**
 * Whether a part's need on a part or task waits for that work's merge: a
 * merged need, or an approved one in another project, since the part's
 * working copy cannot build on that project's unmerged branch. A need on a
 * step never does. start_plan files by it and the plan card's strip says it.
 */
export function needWaitsForMerge(
  need: PlanNeed,
  neededRepo: string | undefined,
  partRepo: string | undefined,
): boolean {
  return need.moment === "merged" || neededRepo !== partRepo;
}

/**
 * Why a new declaration's merged need cannot stand, or undefined: each one
 * says in `why` what outside the part's working copy must see the merge. The
 * host judges no reason, only that one is given, and a chain saved before
 * it was asked for files as it was, so emit_card and start_plan's changes
 * check it, never the saved chain.
 */
export function mergedNeedRefusal(
  parts: readonly { id: string; needs?: readonly PlanNeed[] | undefined }[],
): string | undefined {
  for (const part of parts)
    for (const need of part.needs ?? [])
      if (need.moment === "merged" && !need.why)
        // i18n-exempt: served only to the model that declared or files the chain
        return `part ${part.id} needs ${need.on} merged without a why. Approved, the default, covers a need on that work's code, files or generated output: its approved version holds them, and on batched pull requests the part starts on that version and merges behind it. Give merged only when something outside the part's working copy must see that work merged or released, such as a release, a deploy or a workflow that runs only from the default branch, and say what in why; otherwise give approved.`;
  return undefined;
}

/**
 * Why a declaration cannot stand, or undefined: every id once, every need
 * on a part, a step or another existing task (never the plan or its
 * ancestors), every step's part prerequisite a part, every project known,
 * every outside event one Automation can watch, and no cycle through parts
 * and steps.
 */
export function planChainRefusal(
  deps: Deps,
  planId: string,
  parts: readonly PlanPart[],
  steps: readonly string[],
  stepNeeds: Readonly<Record<string, readonly string[]>>,
): string | undefined {
  const partIds = new Set(parts.map((part) => part.id));
  const stepIds = new Set(steps);
  const seen = new Set<string>();
  for (const id of [...parts.map((part) => part.id), ...steps]) {
    // i18n-exempt: served only to the model that declared or files the chain
    if (seen.has(id)) return `${id} is declared twice; give each part and step its own id.`;
    seen.add(id);
  }
  const plan = deps.tasks.get(planId);
  const own = new Set([planId, ...deps.tasks.graph.ancestors(planId).map((row) => row.id)]);
  for (const part of parts) {
    if (part.repo !== undefined && !resolveRepo(deps.repos, part.repo))
      // i18n-exempt: served only to the model that declared or files the chain
      return `part ${part.id} names project ${part.repo}, which is not a project here; name one by its name or id, or leave repo out for the plan's own.`;
    if (part.waits_for) {
      const unwatched = deps.events
        ? deps.events(part.waits_for)
        : // i18n-exempt: served only to the model that declared or files the chain
          "Automation is not running, so nothing could watch for it";
      if (unwatched)
        // i18n-exempt: served only to the model that declared or files the chain
        return `part ${part.id} waits for ${part.waits_for.event} from ${part.waits_for.integration}, which cannot be watched: ${unwatched} Name an event the integrations roster lists, with its required filters, or leave waits_for out.`;
    }
    for (const need of part.needs) {
      // i18n-exempt: served only to the model that declared or files the chain
      if (need.on === part.id) return `part ${part.id} needs itself.`;
      if (partIds.has(need.on) || stepIds.has(need.on)) continue;
      const task = deps.tasks.resolve(need.on);
      if (!task)
        // i18n-exempt: served only to the model that declared or files the chain
        return `part ${part.id} needs ${need.on}, which is no part, step or task; name a part or step id from this card, or an existing task key.`;
      if (own.has(task.id))
        // i18n-exempt: served only to the model that declared or files the chain
        return `part ${part.id} needs ${need.on}, which is ${task.id === planId ? "this plan" : `an ancestor of ${plan?.key ?? "this plan"}`}; a part never waits on its own plan.`;
    }
  }
  for (const [step, needs] of Object.entries(stepNeeds))
    for (const on of needs)
      if (!partIds.has(on))
        // i18n-exempt: served only to the model that declared or files the chain
        return `step ${step} needs ${on}, which is no part on this card; a step's prerequisites name parts or existing tasks.`;
  // A cycle through parts and steps: depth-first, each node's needs in turn.
  const needsOf = (id: string): string[] =>
    partIds.has(id)
      ? (parts.find((part) => part.id === id)?.needs ?? [])
          .map((need) => need.on)
          .filter((on) => partIds.has(on) || stepIds.has(on))
      : [...(stepNeeds[id] ?? [])];
  const state = new Map<string, "open" | "done">();
  const visit = (id: string, path: string[]): string | undefined => {
    if (state.get(id) === "done") return undefined;
    if (state.get(id) === "open") return [...path.slice(path.indexOf(id)), id].join(" -> ");
    state.set(id, "open");
    for (const on of needsOf(id)) {
      const cycle = visit(on, [...path, id]);
      if (cycle) return cycle;
    }
    state.set(id, "done");
    return undefined;
  };
  for (const id of [...partIds, ...stepIds]) {
    const cycle = visit(id, []);
    if (cycle)
      return `the needs form a cycle: ${cycle}; each part may need only work that does not wait on it.`;
  }
  return undefined;
}

/**
 * A plan card's declaration split for keeping: each step keeps only the
 * prerequisites that name existing tasks, which the step's own validation
 * reads, and its part prerequisites wait in the chain for start_plan.
 */
export function splitPlanDeclaration(
  parts: readonly PlanPart[],
  actions: readonly RequiredAction[],
): { actions: RequiredAction[]; chain: PlanChain } {
  const partIds = new Set(parts.map((part) => part.id));
  const stepNeeds: Record<string, string[]> = {};
  const kept = actions.map((action) => {
    const onParts = action.prerequisites.filter((ref) => partIds.has(ref));
    if (onParts.length) stepNeeds[action.id] = onParts;
    return { ...action, prerequisites: action.prerequisites.filter((ref) => !partIds.has(ref)) };
  });
  const chain: PlanChain = { parts: [...parts], stepNeeds };
  if (drawsCarefulTicks(parts)) chain.rowTicks = true;
  return { actions: kept, chain };
}

/**
 * Whether a plan card's strip draws a careful review tick on each part's
 * row: on every card that declares parts, one included, since a plan of one
 * part is the captain's only place to ask for a careful build of it
 * (INF-9056, the captain: "one part still needs to offer that option").
 */
export function drawsCarefulTicks(parts: readonly PlanPart[]): boolean {
  return parts.length > 0;
}

/** The plan's parts a step waits on; the tasks it names stay on the action's prerequisites. */
function stepPartIds(chain: PlanChain, step: string): string[] {
  return chain.stepNeeds[step] ?? [];
}

export type ResolvedPlan = {
  parts: PlanPart[];
  steps: RequiredAction[];
  stepNeeds: Record<string, string[]>;
  /** What was not filed and why, for the answer. */
  left: { id: string; why: string }[];
};

/**
 * The declaration as approved: the captain's answers decide each part with
 * a `when`, then the first mate's changes apply. A dropped part or step
 * hands its own needs to whatever needed it, so the chain keeps its order
 * and no wait on it is left behind. A dropped part's outside event is not
 * handed on, since a part waits for one event at most and the event was the
 * dropped part's own; the answer says so, and a change can give it to
 * another part.
 */
export function resolvePlan(
  chain: PlanChain,
  actions: readonly RequiredAction[],
  changes: readonly PlanChange[],
  answers: readonly CardAnswer[],
): ResolvedPlan | { refused: string } {
  // Needs a change gives are new words, so they say why as a new card's do.
  const unsaid = mergedNeedRefusal(changes);
  if (unsaid) return { refused: unsaid };
  const parts = new Map(chain.parts.map((part) => [part.id, { ...part }]));
  const steps = new Map(actions.map((action) => [action.id, action]));
  const dropped = new Map<string, string>();
  const included = new Set<string>();
  for (const change of changes) {
    const part = parts.get(change.id);
    if (!part && !steps.has(change.id))
      return {
        // i18n-exempt: served only to the model that declared or files the chain
        refused: `changes names ${change.id}, which the plan card did not declare; it declared ${[...parts.keys(), ...steps.keys()].join(", ")}. A new part needs the captain's word on a card first.`,
      };
    if (
      !part &&
      (change.title ||
        change.goal ||
        change.repo ||
        change.needs ||
        change.include ||
        change.waits_for !== undefined)
    )
      // i18n-exempt: served only to the model that declared or files the chain
      return { refused: `changes may only drop step ${change.id}.` };
    // i18n-exempt: served only to the model that declared or files the chain
    if (change.drop) dropped.set(change.id, "dropped by the approval's words");
    if (change.include) included.add(change.id);
    if (part) {
      const changed: PlanPart = {
        ...part,
        ...(change.title ? { title: change.title } : {}),
        ...(change.goal ? { goal: change.goal } : {}),
        ...(change.repo ? { repo: change.repo } : {}),
        ...(change.needs ? { needs: change.needs } : {}),
        ...(change.waits_for ? { waits_for: change.waits_for } : {}),
      };
      if (change.waits_for === null) delete changed.waits_for;
      parts.set(change.id, changed);
    }
  }
  for (const part of parts.values()) {
    if (!part.when || included.has(part.id) || dropped.has(part.id)) continue;
    const answer = answers.find((entry) => entry.name === part.when?.question);
    if (!answer?.values.some((value) => part.when?.values.includes(value)))
      dropped.set(
        part.id,
        // i18n-exempt: served only to the model that declared or files the chain
        `only when ${part.when.question} is ${part.when.values.join(" or ")}; the captain answered ${answer?.values.join(", ") || "nothing"}`,
      );
  }
  const needsOf = (id: string): PlanNeed[] =>
    parts.get(id)?.needs ??
    stepPartIds(chain, id).map((on) => ({ on, moment: "approved" as const }));
  /** Needs with each dropped node replaced by its own needs, the later moment kept. */
  const carried = (needs: readonly PlanNeed[], seen = new Set<string>()): PlanNeed[] => {
    const out = new Map<string, PlanNeed>();
    for (const need of needs) {
      // A need on merged work stays merged through what it hands on.
      const through = dropped.has(need.on)
        ? seen.has(need.on)
          ? []
          : carried(needsOf(need.on), new Set([...seen, need.on])).map((kept) =>
              need.moment === "merged"
                ? {
                    ...kept,
                    moment: "merged" as const,
                    ...(kept.why || !need.why ? {} : { why: need.why }),
                  }
                : kept,
            )
        : [need];
      for (const kept of through) {
        const was = out.get(kept.on);
        out.set(kept.on, was?.moment === "merged" ? was : kept);
      }
    }
    return [...out.values()];
  };
  const keptParts = [...parts.values()]
    .filter((part) => !dropped.has(part.id))
    .map((part) => ({ ...part, needs: carried(part.needs) }));
  const keptSteps = [...steps.values()].filter((step) => !dropped.has(step.id));
  const stepNeeds: Record<string, string[]> = {};
  for (const step of keptSteps) {
    const onParts = carried(stepPartIds(chain, step.id).map((on) => ({ on, moment: "approved" })))
      .map((need) => need.on)
      .filter((on) => parts.has(on));
    if (onParts.length) stepNeeds[step.id] = onParts;
  }
  return {
    parts: keptParts,
    steps: keptSteps,
    stepNeeds,
    left: [...dropped].map(([id, why]) => {
      const event = parts.get(id)?.waits_for;
      return {
        id,
        // i18n-exempt: served only to the model that declared or files the chain
        why: event ? `${why}; its wait for ${event.why} is not handed on` : why,
      };
    }),
  };
}

/** The parts in an order where each part's part needs come first; planChainRefusal keeps cycles out. */
export function partsInOrder(parts: readonly PlanPart[]): PlanPart[] {
  const byId = new Map(parts.map((part) => [part.id, part]));
  const ordered: PlanPart[] = [];
  const placed = new Set<string>();
  const place = (part: PlanPart) => {
    if (placed.has(part.id)) return;
    placed.add(part.id);
    for (const need of part.needs) {
      const before = byId.get(need.on);
      if (before) place(before);
    }
    ordered.push(part);
  };
  for (const part of parts) place(part);
  return ordered;
}

/** The answer name of the careful review ticks the app draws on a plan card's part rows. */
export const CAREFUL_TICKS_NAME = "careful";

/**
 * The careful-review answer: on a chain whose card drew the app's ticks on
 * its part rows (`rowTicks`) it is their answer alone, empty when the
 * captain cleared every tick, so no technical answer is ever read as careful
 * review (INF-7994). A chain without ticks, such as one of one part kept
 * before such a card drew its tick (INF-9056), has none: chains saved before
 * the ticks took the tick reading once (`stampPlanChainTicks`).
 */
export function carefulFromAnswers(
  { rowTicks }: Pick<PlanChain, "rowTicks">,
  answers: readonly CardAnswer[],
): string[] {
  if (!rowTicks) return [];
  return [...new Set(answers.find((answer) => answer.name === CAREFUL_TICKS_NAME)?.values ?? [])];
}

/** One part as plan() files it, by the ids its needs already resolved to. */
export type PlanPartFiling = {
  title: string;
  intent: SpawnIntent;
  repoId?: string;
  parent?: string;
  blockedBy: string[];
  /** A part that waits for an outside event is filed gated until the event's rule names it. */
  gate?: TaskGate;
  startPolicy: "when-ready";
  shape: {
    basis: string;
    kind: "implement" | "plan";
    needs_merge?: string[];
  };
};

export type StartedPlan = {
  /** Each part's and step's task, in the plan's order, with what it waits on as filed. */
  filed: {
    id: string;
    task: TaskRecord;
    kind: "part" | "step";
    waits: string[];
    /** The outside event a part's start waits for, as filed. */
    event?: PlanEvent;
  }[];
  left: { id: string; why: string }[];
  careful: string[];
  /** Each unstarted task whose wait on the plan moved to the filed parts, in the same write. */
  carried: { waiter: TaskRecord; to: TaskRecord[] }[];
  /** True when an earlier call filed them and this one filed nothing. */
  again: boolean;
};

export type StartPlanDeps = {
  tasks: TaskService;
  repos: Repos;
  events?: Deps["events"];
  /** Files one part inside start_plan's write, with no feed line or sweep of its own. */
  file(input: PlanPartFiling): TaskRecord;
};

/**
 * Files an approved plan's steps and parts and every link between them in
 * one write. Each part waits on exactly what it needs: its part and task
 * needs as blocked_by (merged ones, and an approved one in another
 * project, in needs_merge), and each step it needs as a link
 * from the step's task. A refusal rolls the whole write back. The plan
 * keeps what it filed, so a second call answers the same tasks.
 */
export function startPlan(
  deps: StartPlanDeps,
  planId: string,
  input: {
    changes: readonly PlanChange[];
    careful?: readonly string[];
    answers: readonly CardAnswer[];
  },
): StartedPlan | { refused: string } {
  const { tasks } = deps;
  const plan = tasks.get(planId);
  const offer = plan?.delivery?.requiredActionOffer;
  if (
    plan?.shape?.deliverable !== "answer" ||
    !offer ||
    (!offer.actions.length && !offer.chain?.parts.length)
  )
    return { refused: "no-chain" };
  const chain: PlanChain = offer.chain ?? { parts: [], stepNeeds: {} };
  // The write that filed the chain recorded every part and step, so a second call answers them.
  if (chain.filed) return { ...summary(tasks, chain, chain.filed, [], [], true), carried: [] };
  const resolved = resolvePlan(chain, offer.actions, input.changes, input.answers);
  if ("refused" in resolved) return resolved;
  const refusal = planChainRefusal(
    deps,
    planId,
    resolved.parts,
    resolved.steps.map((step) => step.id),
    resolved.stepNeeds,
  );
  if (refusal) return { refused: refusal };
  const partIds = new Set(resolved.parts.map((part) => part.id));
  const careful = input.careful ? [...input.careful] : carefulFromAnswers(chain, input.answers);
  const unknownCareful = careful.find((id) => !chain.parts.some((part) => part.id === id));
  if (unknownCareful)
    // i18n-exempt: served only to the model that declared or files the chain
    return { refused: `careful names ${unknownCareful}, which is no part on the plan card.` };
  const stepIds = new Set(resolved.steps.map((step) => step.id));
  try {
    return tasks.atomic(
      () => {
        const filed = new Map<string, TaskRecord>();
        const planRepo = plan.repoId ?? undefined;
        const repoOf = (part: PlanPart) => partRepoId(deps.repos, part, planRepo);
        for (const part of partsInOrder(resolved.parts)) {
          const own = part.needs.filter((need) => !stepIds.has(need.on));
          const ids = own.map((need) =>
            partIds.has(need.on)
              ? (filed.get(need.on)?.id as string)
              : (tasks.resolve(need.on)?.id as string),
          );
          const keyOf = (need: PlanNeed) =>
            partIds.has(need.on)
              ? (filed.get(need.on)?.key as string)
              : (tasks.resolve(need.on)?.key as string);
          const repoId = repoOf(part);
          const waitsForMerge = (need: PlanNeed) =>
            needWaitsForMerge(
              need,
              partIds.has(need.on)
                ? repoOf(resolved.parts.find((other) => other.id === need.on) as PlanPart)
                : (tasks.resolve(need.on)?.repoId ?? undefined),
              repoId,
            );
          const merged = own.filter(waitsForMerge).map(keyOf);
          const named = [
            ...part.needs.map((need) =>
              // i18n-exempt: served only to the model that declared or files the chain
              stepIds.has(need.on)
                ? `the captain's step ${need.on}`
                : `${partIds.has(need.on) ? `part ${need.on}` : need.on} ${waitsForMerge(need) ? "merged" : "approved"}${need.moment === "merged" && need.why ? ` (${need.why})` : ""}`,
            ),
            // i18n-exempt: served only to the model that declared or files the chain
            ...(part.waits_for ? [`the outside event: ${part.waits_for.why}`] : []),
          ];
          const record = deps.file({
            title: part.title,
            intent: {
              goal: part.goal,
              userWords: plan.intent?.userWords ?? "",
              constraints: [
                ...(part.kind === "plan" ? [{ kind: "read-only" as const }] : []),
                {
                  kind: "free",
                  // i18n-exempt: served only to the model that declared or files the chain
                  text: `Part ${part.id} of ${plan.key}'s approved plan, filed as approved. It needs: ${named.length ? named.join(", ") : "nothing, so it starts at approval"}.`,
                },
              ],
            },
            ...(repoId ? { repoId } : {}),
            ...(plan.parentId ? { parent: plan.parentId } : {}),
            blockedBy: ids,
            // The event's rule is made once the write commits, and names itself in the gate's ref then.
            ...(part.waits_for
              ? { gate: { kind: "at-time" as const, reason: part.waits_for.why } }
              : {}),
            startPolicy: "when-ready",
            shape: {
              basis: planId,
              kind: part.kind ?? "implement",
              ...(merged.length ? { needs_merge: merged } : {}),
            },
          });
          filed.set(part.id, record);
        }
        const steps = resolved.steps.map((step) => ({
          ...step,
          prerequisites: [
            ...step.prerequisites,
            ...(resolved.stepNeeds[step.id] ?? []).map((on) => filed.get(on)?.id as string),
          ],
        }));
        const record: PlanChain["filed"] = {
          at: Date.now(),
          tasks: {},
          changes: [...input.changes],
          parts: resolved.parts,
        };
        tasks.delivery.declareRequiredActions(
          planId,
          { ...offer, actions: steps, chain: { ...chain, filed: record } },
          true,
        );
        const stepTasks = stepTasksOf(tasks, planId, offer.offerId);
        for (const part of resolved.parts)
          for (const need of part.needs) {
            const step = stepTasks.get(need.on);
            const waiting = filed.get(part.id);
            if (step && waiting) tasks.graph.link(step.id, waiting.id, "blocks", "host");
          }
        for (const id of careful) {
          const part = filed.get(id);
          if (part) tasks.updateFields(part.id, { policies: { rigor: "reviewed" } }, "firstmate");
        }
        for (const [id, task] of filed) record.tasks[id] = task.id;
        for (const [id, task] of stepTasks) record.tasks[id] = task.id;
        tasks.delivery.recordPermissionRecords(planId, {
          requiredActionOffer: {
            ...(tasks.get(planId)?.delivery?.requiredActionOffer ?? offer),
            chain: { ...chain, filed: record },
          },
        });
        // Work waiting on the plan needs it built, so its wait moves to the parts now on record.
        const carried = tasks.graph.carryPlanWaits(planId, "host");
        return { ...summary(tasks, chain, record, resolved.left, careful, false), carried };
      },
      () => {},
    );
  } catch (caught) {
    if (caught instanceof TaskGraphRefusal) return { refused: caught.message };
    throw caught;
  }
}

/** The step tasks the plan's offer filed, by step id. */
function stepTasksOf(
  tasks: Pick<TaskService, "listWithRequirementFrom">,
  planId: string,
  offerId: string,
): Map<string, TaskRecord> {
  const out = new Map<string, TaskRecord>();
  for (const row of tasks.listWithRequirementFrom(planId, []))
    for (const requirement of row.delivery?.captainAction?.requirements ?? [])
      if (requirement.source === planId && requirement.offer === offerId)
        out.set(requirement.action.id, row);
  return out;
}

function summary(
  tasks: Pick<TaskService, "get" | "graph">,
  chain: PlanChain,
  record: NonNullable<PlanChain["filed"]>,
  left: { id: string; why: string }[],
  careful: string[],
  again: boolean,
): Omit<StartedPlan, "carried"> {
  const parts = new Map(record.parts.map((part) => [part.id, part]));
  const filed = Object.entries(record.tasks).flatMap(([id, taskId]) => {
    const task = tasks.get(taskId);
    if (!task) return [];
    const waits = tasks.graph.waitingOn(task.id).map((row) => row.key || row.id);
    const event = parts.get(id)?.waits_for;
    return [
      {
        id,
        task,
        kind: parts.has(id) ? ("part" as const) : ("step" as const),
        waits,
        ...(event ? { event } : {}),
      },
    ];
  });
  return { filed, left, careful, again };
}
