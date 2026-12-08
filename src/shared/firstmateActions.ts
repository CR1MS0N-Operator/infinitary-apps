import { z } from "zod";
import type { ActionLine } from "./actions";

/**
 * The first mate's own controls, as the catalog serves them to a model.
 * Each is the same request the window's command search sends, so the two
 * never drift apart (docs/keyboard.md).
 */
export const firstmateLines = {
  // The manual Start a new conversation control: one clean rotation at the
  // next idle boundary, the same one the idle check makes, keeping the old
  // transcripts. It has no value; there is nothing to choose.
  "firstmate-new-conversation": {
    area: "general",
    tier: "asked",
    change: "inf:firstmate:new-conversation",
    current: null,
    value: z.strictObject({}),
    line: "Start a fresh first-mate conversation at its next idle boundary, keeping the old transcripts and handing over the bounded digest, when the captain asks for one. The window's command search has the same item.",
    toRequest: () => [],
    readValue: () => ({}),
    done: () => "a new first-mate conversation starts at the next idle boundary",
  },
} as const satisfies Record<string, ActionLine>;
