import { z } from "zod";

/**
 * The Rex mirror (docs/rex-mirror.md): one Rex session per open task, drawn
 * from the crewmate's own session file and watched from the Rex app over the
 * captain's tailnet. The mirror is watch-only; the typed line a person writes
 * in a pane is forwarded into the app's own steer lane, never sent to the
 * agent as keystrokes.
 */

/**
 * The status a mirror carries, in the vocabulary the terminal status protocol
 * (OSC 7501) already has: `idle` before a task's first turn, `working` while a
 * turn runs, `blocked` while a card waits on the person, `done` once the task
 * closed, `error` when its last turn failed.
 */
export const REX_MIRROR_STATES = ["idle", "working", "blocked", "done", "error"] as const;
export type RexMirrorState = (typeof REX_MIRROR_STATES)[number];

/** What a blocked mirror says it waits for: the OSC 7501 `kind` field. */
export const REX_MIRROR_BLOCKED_KINDS = ["question", "permission", "auth"] as const;
export type RexMirrorBlockedKind = (typeof REX_MIRROR_BLOCKED_KINDS)[number];

/** Why a mirror draws nothing, in the catalog's own names. */
export const REX_MIRROR_WHY = ["missing", "silent"] as const;
export type RexMirrorWhy = (typeof REX_MIRROR_WHY)[number];

/** One line typed into a mirror pane, forwarded into the app's steer lane. */
export const REX_MIRROR_STOPS = ["stop", "interrupt"] as const;

/**
 * The word a person types into a pane to end the running turn instead of
 * steering it. A line that is only this word, in any case, interrupts; any
 * other line steers. The words are the app's own (`/stop` is not a command a
 * crewmate has), so a sentence that merely mentions stopping still steers.
 */
export function rexMirrorLineAction(text: string): "steer" | "interrupt" | "empty" {
  const trimmed = text.trim();
  if (!trimmed) return "empty";
  const bare = trimmed.replace(/^\//, "").toLowerCase();
  return (REX_MIRROR_STOPS as readonly string[]).includes(bare) ? "interrupt" : "steer";
}

/**
 * A mirror's own status as the app reports it: what the pane carries now, and
 * why, for the computer's status line and the feed.
 */
export const rexMirrorStatusSchema = z.strictObject({
  /** Whether the person turned the mirror on (Settings → General). */
  on: z.boolean(),
  /** `running` once a session answers, `off` when it does not, `starting` before the first answer. */
  state: z.enum(["starting", "running", "off"]),
  /** The rex build the mirror read at runtime, and its API revision; absent before the first answer. */
  rexVersion: z.string().optional(),
  rexRevision: z.number().optional(),
  /** What each open task's mirror is doing, by task id. */
  mirrors: z.array(
    z.strictObject({
      taskId: z.string(),
      state: z.enum(REX_MIRROR_STATES),
      /** The Rex session's own label, so the person can find it in the Rex app. */
      label: z.string(),
    }),
  ),
  /** Why the mirror draws nothing, for a row that says it in the person's words; absent when it runs. */
  why: z.enum(REX_MIRROR_WHY).optional(),
});
export type RexMirrorStatus = z.infer<typeof rexMirrorStatusSchema>;

/**
 * What the core hands a mirror pane's own program: where to read the pane's
 * render stream and where to write the lines a person typed. The program runs
 * inside the Rex session, so these are the only two things it knows.
 */
export type RexMirrorPanePaths = {
  render: string;
  typed: string;
};
