import { z } from "zod";
import type { ActionLine } from "./actions";
import {
  BATCH_CONTROLS,
  type BatchAnswer,
  type BatchControl,
  batchAnswerSchema,
  nextBatchAt,
} from "./batches";
import type { RepoView } from "./repos";

/**
 * The catalog lines for a batched project's batches (docs/forge.md, "Batch
 * controls"): the held batch's answer, and the controls the Batches panel and
 * the first mate share.
 */
export const batchLines = {
  "project-batch-answer": {
    area: "projects",
    tier: "judgment",
    change: "inf:repos:batch-answer",
    current: "inf:repos:list",
    value: z.strictObject({ repoId: z.string().min(1), answer: batchAnswerSchema }),
    // i18n-exempt: served to the first mate, a model, never shown
    line: "Try a project's held batch of the captain's approved changes again on your own judgment, with its approved fix and nothing else from the line; or send changes back from it, each by its taskId with the captain's reason, only on their own words. head is the held version.",
    toRequest: (v) => [v.repoId, v.answer],
    readValue: (c) => ({
      held: (c as RepoView[])
        .filter((repo) => repo.batch?.open?.hold)
        .map(({ id, name, batch }) => ({ id, name, batch: batch?.open })),
    }),
    // i18n-exempt: an operation's saved title, written in English like every catalog line's done
    done: (v) =>
      (v.answer as BatchAnswer).action === "try-again"
        ? "asked for the held batch to be tried again"
        : `sent ${(v.answer as Extract<BatchAnswer, { action: "send-back" }>).changes.length} of the held batch's changes back`,
  },
  "project-batch-control": {
    area: "projects",
    tier: "asked",
    change: "inf:repos:batch-control",
    current: "inf:repos:list",
    value: z
      .strictObject({
        repoId: z.string().min(1),
        control: z.enum(BATCH_CONTROLS),
        head: z.string().min(1).optional(),
      })
      .refine((v) => (v.control === "stop") === (v.head !== undefined), {
        // i18n-exempt: served to the first mate, a model, never shown
        message: "stop names the open batch's head; the other controls name none",
      }),
    // i18n-exempt: served to the first mate, a model, never shown
    line: "Control a batched project's batches when asked: start-now forms the next batch at once from the whole line; pause holds new batches past the gap until resume or start-now; resume lets the next one form once the gap passed; stop closes the open batch's pull request at head, its changes go back in line with their approvals, and new batches pause. A held batch takes project-batch-answer instead.",
    toRequest: (v) => [
      v.repoId,
      v.control === "stop" ? { control: "stop", head: v.head } : { control: v.control },
    ],
    readValue: (c) => ({
      batched: (c as RepoView[])
        .filter((repo) => repo.kind === "project" && repo.delivery === "queue-pr")
        .map(({ id, name, batchGap, batch }) => {
          const open = batch?.open;
          return {
            id,
            name,
            waiting: batch?.line.length ?? 0,
            gap: batchGap ?? null,
            nextBatchAt: (batch && nextBatchAt(batch, batchGap ?? undefined)) ?? null,
            paused: batch?.paused?.at ?? null,
            open: open
              ? {
                  number: open.number ?? null,
                  state: open.hold
                    ? "held"
                    : open.queued === open.head || open.unconfirmed
                      ? "merging"
                      : "checking",
                  head: open.head,
                }
              : null,
          };
        }),
    }),
    // The feed names the project and the batch as they stood, which the read after no longer shows.
    trailOf: (args, _result, before) => {
      const [repoId, control] = args as [string, BatchControl];
      const repo = (before as RepoView[] | undefined)?.find((entry) => entry.id === repoId);
      return {
        name: repo?.name ?? repoId,
        control: control.control,
        ...(control.control === "stop" && repo?.batch?.open?.number !== undefined
          ? { number: repo.batch.open.number }
          : {}),
      };
    },
    done: (v) => {
      const name = v.name as string;
      const batch = v.number !== undefined ? `batch #${v.number}` : "the open batch"; // i18n-exempt: an operation's saved title
      // i18n-exempt: an operation's saved title, written in English like every catalog line's done
      const done: Record<BatchControl["control"], string> = {
        "start-now": `started the next batch of ${name} now`,
        pause: `paused new batches of ${name}`,
        resume: `resumed new batches of ${name}`,
        stop: `stopped ${batch} of ${name}; its changes wait in line, paused`,
      };
      return done[v.control as BatchControl["control"]];
    },
  },
} as const satisfies Record<string, ActionLine>;
